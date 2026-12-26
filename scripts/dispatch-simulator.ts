import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { setMaxListeners } from 'node:events';

declare const process: {
  env: Record<string, string | undefined>;
  exitCode?: number;
};

type Actor = { id: string; token: string; capacity?: number };
type Actors = { riders: Actor[]; restaurants: Actor[]; customers: Actor[] };
type Offer = { id: string; orderId: string; riderId: string };
type Config = {
  apiUrl: string; orders: number; riders: number; riderCapacity: number;
  concurrency: number; durationMs: number; pollMs: number; locationIntervalMs: number;
  reportPath?: string;
};

const defaults: Config = {
  apiUrl: process.env.API_URL ?? 'http://localhost:3000/api',
  orders: Number(process.env.ORDERS ?? 200),
  riders: Number(process.env.RIDERS ?? 100),
  riderCapacity: Number(process.env.RIDER_CAPACITY ?? 3),
  concurrency: Number(process.env.CONCURRENCY ?? 50),
  durationMs: Number(process.env.DURATION_MS ?? 120_000),
  pollMs: Number(process.env.POLL_MS ?? 2_000),
  locationIntervalMs: Number(process.env.LOCATION_INTERVAL_MS ?? 30_000),
  reportPath: process.env.REPORT_PATH,
};

const prisma = new PrismaClient();
const dispatchQueueUrl = new URL(
  process.env.REDIS_QUEUE_URL
    ?? process.env.REDIS_URL
    ?? `redis://${process.env.REDIS_HOST ?? 'localhost'}:${process.env.REDIS_PORT ?? '6379'}`,
);
const dispatchQueue = new Queue('order-dispatch', {
  connection: {
    host: dispatchQueueUrl.hostname,
    port: Number(dispatchQueueUrl.port || 6379),
    ...(dispatchQueueUrl.password ? { password: decodeURIComponent(dispatchQueueUrl.password) } : {}),
    ...(dispatchQueueUrl.username ? { username: decodeURIComponent(dispatchQueueUrl.username) } : {}),
    ...(dispatchQueueUrl.protocol === 'rediss:' ? { tls: {} } : {}),
  },
});
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) return resolve();
  const timer = setTimeout(done, ms);
  function done() {
    signal?.removeEventListener('abort', onAbort);
    resolve();
  }
  function onAbort() {
    clearTimeout(timer);
    done();
  }
  signal?.addEventListener('abort', onAbort, { once: true });
});

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError';
}

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${defaults.apiUrl.replace(/\/$/, '')}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 500)}`);
  return (body ? JSON.parse(body) : undefined) as T;
}

async function pool<T>(items: T[], concurrency: number, task: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      await task(items[index], index);
    }
  }));
}

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function cancelSimulatorOrders(orderIds: string[]) {
  if (!orderIds.length) return { cancelledOrders: 0, removedQueueJobs: 0 };
  const result = await prisma.$transaction(async (tx) => {
    const cancelled = await tx.order.updateMany({
      where: {
        id: { in: orderIds },
        status: 'READY',
        assignments: { none: { isActive: true } },
      },
      data: { status: 'CANCELLED' },
    });
    const cancelledOrders = await tx.order.findMany({
      where: { id: { in: orderIds }, status: 'CANCELLED' },
      select: { id: true },
    });
    const cancelledIds = cancelledOrders.map(({ id }) => id);
    if (cancelledIds.length) {
      await tx.riderOffer.updateMany({
        where: { orderId: { in: cancelledIds }, status: 'PENDING' },
        data: { status: 'REJECTED', respondedAt: new Date() },
      });
    }
    return { cancelledOrders: cancelled.count, cancelledIds };
  }, { maxWait: 10_000, timeout: 30_000 });

  if (!result.cancelledIds.length) return { cancelledOrders: result.cancelledOrders, removedQueueJobs: 0 };
  const ids = new Set(result.cancelledIds);
  const queuedJobs = await dispatchQueue.getJobs(['waiting', 'delayed'], 0, -1);
  const staleJobs = queuedJobs.filter((job) => ids.has(String(job.data.orderId)));
  const removedJobs = await Promise.all(staleJobs.map(async (job) => {
    try {
      await job.remove();
      return true;
    } catch (error) {
      if (error instanceof Error && error.message === `Job ${job.id} could not be removed because it is locked by another worker`) {
        return false;
      }
      throw error;
    }
  }));
  return { cancelledOrders: result.cancelledOrders, removedQueueJobs: removedJobs.filter(Boolean).length };
}

async function main() {
  let stopping = false;
  let movingRiders: Promise<void>[] = [];
  const locationController = new AbortController();
  setMaxListeners(0, locationController.signal);
  let deadlineController: AbortController | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  try {
  if (![defaults.orders, defaults.riders, defaults.riderCapacity, defaults.concurrency, defaults.durationMs].every(Number.isFinite)
    || defaults.orders < 1 || defaults.riders < 1 || defaults.riders > 100 || defaults.riderCapacity < 1 || defaults.riderCapacity > 20 || defaults.concurrency < 1) {
    throw new Error('Invalid settings. Riders must be 1–100, capacity 1–20, and counts/concurrency positive.');
  }
  const staleSimulatorOrders = await prisma.order.findMany({
    where: {
      idempotencyKey: { startsWith: 'dispatch-simulator-' },
      status: { in: ['READY', 'CANCELLED'] },
      assignments: { none: { isActive: true } },
    },
    select: { id: true },
  });
  const staleCleanup = await cancelSimulatorOrders(staleSimulatorOrders.map(({ id }) => id));
  const actors = await request<Actors>('/eval/actors', {
    method: 'POST',
    body: JSON.stringify({ riders: defaults.riders, restaurants: 1, customers: Math.min(defaults.orders, 100), near: { lat: 22.7196, lng: 75.8577 }, rider_capacity: defaults.riderCapacity }),
  });
  const restaurant = actors.restaurants[0];
  if (!restaurant || actors.riders.length !== defaults.riders || actors.customers.length !== Math.min(defaults.orders, 100)) throw new Error('Evaluation actor endpoint returned an unexpected actor count.');
  const nearbyRiders = await request<Array<{ id: string }>>(
    '/riders/nearby?latitude=22.7196&longitude=75.8577',
    {},
    actors.riders[0].token,
  );

  let locationUpdates = 0;
  const locationErrors: string[] = [];
  movingRiders = actors.riders.map((rider, index) => (async () => {
    let tick = 0;
    // Evaluation actor creation already records a fresh initial location. Spread
    // subsequent refreshes over the TTL window instead of bursting all riders.
    await sleep(Math.floor(index * defaults.locationIntervalMs / actors.riders.length), locationController.signal);
    while (!stopping) {
      const angle = (index + tick) * 0.37;
      const latitude = 22.7196 + Math.sin(angle) * 0.002;
      const longitude = 75.8577 + Math.cos(angle) * 0.002;
      try {
        await request(`/riders/${rider.id}/location`, { method: 'POST', body: JSON.stringify({ latitude, longitude }), signal: locationController.signal }, rider.token);
        locationUpdates++;
      } catch (error) {
        if (!isAbortError(error)) locationErrors.push(String(error));
      }
      tick++;
      await sleep(defaults.locationIntervalMs, locationController.signal);
    }
  })());

  const orderResults: Array<{ id?: string; error?: string }> = Array(defaults.orders);
  const orderIndexes = Array.from({ length: defaults.orders }, (_, index) => index);
  await pool(orderIndexes, defaults.concurrency, async (index) => {
    const customer = actors.customers[index % actors.customers.length];
    try {
      const order = await request<{ id: string }>('/orders', {
        method: 'POST', headers: { 'Idempotency-Key': `dispatch-simulator-${globalThis.crypto.randomUUID()}` },
        body: JSON.stringify({ restaurantId: restaurant.id, items: [{ itemName: 'Simulator order', quantity: 1, unitPricePaise: 100 }] }),
      }, customer.token);
      orderResults[index] = { id: order.id };
    } catch (error) { orderResults[index] = { error: String(error) }; }
  });
  const created = orderResults.filter((result) => result.id).map((result) => result.id!);

  // The API exposes READY dispatch but has no PLACED -> ACCEPTED endpoint. Set the
  // restaurant preparation state through Prisma, then trigger dispatch over HTTP.
  await pool(created, defaults.concurrency, async (orderId) => {
    await prisma.order.update({ where: { id: orderId }, data: { status: 'ACCEPTED' } });
  });
  const startedAt = new Date();
  const wallStart = Date.now();
  const dispatchStarted = new Map<string, number>();
  const dispatchErrors: string[] = [];
  const dispatchRequestLatencies: number[] = [];
  let dispatchRequestsAttempted = 0;
  let dispatchRequestsCompleted = 0;
  let dispatchRequestSuccesses = 0;
  let dispatchRequestTimeouts = 0;
  deadlineController = new AbortController();
  setMaxListeners(0, deadlineController.signal);
  deadlineTimer = setTimeout(() => deadlineController?.abort(), defaults.durationMs);
  let dispatchRequestsComplete = false;
  const dispatchRequests = pool(created, defaults.concurrency, async (orderId) => {
    if (deadlineController!.signal.aborted) return;
    const requestStartedAt = Date.now();
    dispatchStarted.set(orderId, requestStartedAt);
    dispatchRequestsAttempted++;
    try {
      await request(`/orders/${orderId}/status`, { method: 'POST', body: JSON.stringify({ status: 'READY' }), signal: deadlineController!.signal }, restaurant.token);
      dispatchRequestSuccesses++;
    } catch (error) {
      if (isAbortError(error)) dispatchRequestTimeouts++;
      else dispatchErrors.push(`${orderId}: ${String(error)}`);
    } finally {
      dispatchRequestsCompleted++;
      dispatchRequestLatencies.push(Date.now() - requestStartedAt);
    }
  }).finally(() => { dispatchRequestsComplete = true; });

  const accepted = new Map<string, { riderId: string; latencyMs: number }>();
  const acceptErrors: string[] = [];
  const riderAssignments = new Map<string, number>();
  const accepting = new Set<string>();
  const attemptedOffers = new Set<string>();
  const riderById = new Map(actors.riders.map((rider) => [rider.id, rider]));
  const deadline = wallStart + defaults.durationMs;
  while ((accepted.size < created.length || !dispatchRequestsComplete) && Date.now() < deadline) {
    // Read all simulator offers in one query; keep acceptance on the authenticated API.
    const offers = await prisma.riderOffer.findMany({
      where: {
        orderId: { in: created },
        riderId: { in: actors.riders.map((rider) => rider.id) },
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
      select: { id: true, orderId: true, riderId: true },
    });
    await pool(offers, defaults.concurrency, async (offer) => {
      if (accepted.has(offer.orderId) || accepting.has(offer.orderId) || attemptedOffers.has(offer.id)) return;
      const rider = riderById.get(offer.riderId);
      if (!rider) return;
      attemptedOffers.add(offer.id);
      accepting.add(offer.orderId);
      try {
        if (deadlineController!.signal.aborted) return;
        await request(`/riders/${rider.id}/offers/${offer.id}/accept`, { method: 'POST', signal: deadlineController!.signal }, rider.token);
        const began = dispatchStarted.get(offer.orderId);
        accepted.set(offer.orderId, { riderId: rider.id, latencyMs: began === undefined ? NaN : Date.now() - began });
        riderAssignments.set(rider.id, (riderAssignments.get(rider.id) ?? 0) + 1);
      } catch (error) {
        if (!isAbortError(error)) acceptErrors.push(`${offer.orderId}/${rider.id}: ${String(error)}`);
      } finally {
        accepting.delete(offer.orderId);
      }
    });
    if (accepted.size < created.length || !dispatchRequestsComplete) await sleep(defaults.pollMs, deadlineController!.signal);
  }
  await dispatchRequests;
  if (deadlineTimer) clearTimeout(deadlineTimer);
  stopping = true;
  locationController.abort();
  await Promise.all(movingRiders);
  const elapsedMs = Date.now() - wallStart;
  const latencies = [...accepted.values()].map((entry) => entry.latencyMs).filter(Number.isFinite);
  const persistedAssignments = await prisma.riderAssignment.findMany({ where: { orderId: { in: created }, isActive: true }, select: { orderId: true, riderId: true } });
  const offersByStatus = await prisma.riderOffer.groupBy({
    by: ['status'],
    where: { orderId: { in: created } },
    _count: { _all: true },
  });
  const ordersByStatus = await prisma.order.groupBy({
    by: ['status'],
    where: { id: { in: created } },
    _count: { _all: true },
  });
  const timedOutOrders = created.filter((id) => !accepted.has(id));
  const timedOutCleanup = await cancelSimulatorOrders(timedOutOrders);
  const assignmentCountByOrder = new Map<string, number>();
  const assignmentCountByRider = new Map<string, number>();
  for (const assignment of persistedAssignments) {
    assignmentCountByOrder.set(assignment.orderId, (assignmentCountByOrder.get(assignment.orderId) ?? 0) + 1);
    assignmentCountByRider.set(assignment.riderId, (assignmentCountByRider.get(assignment.riderId) ?? 0) + 1);
  }
  const duplicateOrderAssignments = [...assignmentCountByOrder.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
  const capacityViolations = [...assignmentCountByRider.entries()].filter(([, count]) => count > defaults.riderCapacity).map(([riderId, count]) => ({ riderId, count, capacity: defaults.riderCapacity }));
  const report = {
    startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), config: defaults,
    elapsedMs, withinDurationTarget: elapsedMs <= defaults.durationMs,
    requestedOrders: defaults.orders, createdOrders: created.length,
    assignmentSuccesses: accepted.size, assignmentFailures: created.length - accepted.size,
    assignmentSuccessRate: created.length ? accepted.size / created.length : 0,
    initiallyEligibleNearbyRiders: nearbyRiders.length,
    ordersByStatus: Object.fromEntries(ordersByStatus.map(({ status, _count }) => [status, _count._all])),
    offersByStatus: Object.fromEntries(offersByStatus.map(({ status, _count }) => [status, _count._all])),
    staleSimulatorOrdersCancelledAtStart: staleCleanup.cancelledOrders,
    staleDispatchJobsRemovedAtStart: staleCleanup.removedQueueJobs,
    unassignedSimulatorOrdersCancelledAtEnd: timedOutCleanup.cancelledOrders,
    staleDispatchJobsRemovedAtEnd: timedOutCleanup.removedQueueJobs,
    duplicateOrderAssignments, activePersistedAssignments: persistedAssignments.length,
    capacityViolationCount: capacityViolations.length, capacityViolations,
    riderLocationUpdates: locationUpdates, riderLocationErrors: locationErrors.length,
    dispatchLatencyMs: { count: latencies.length, min: latencies.length ? Math.min(...latencies) : null, p50: percentile(latencies, 50), p95: percentile(latencies, 95), p99: percentile(latencies, 99), max: latencies.length ? Math.max(...latencies) : null },
    dispatchRequestMetrics: {
      attempted: dispatchRequestsAttempted,
      completed: dispatchRequestsCompleted,
      succeeded: dispatchRequestSuccesses,
      timedOut: dispatchRequestTimeouts,
      latencyMs: {
        count: dispatchRequestLatencies.length,
        min: dispatchRequestLatencies.length ? Math.min(...dispatchRequestLatencies) : null,
        p50: percentile(dispatchRequestLatencies, 50),
        p95: percentile(dispatchRequestLatencies, 95),
        p99: percentile(dispatchRequestLatencies, 99),
        max: dispatchRequestLatencies.length ? Math.max(...dispatchRequestLatencies) : null,
      },
    },
    dispatchRequestErrors: dispatchErrors, offerAcceptanceErrors: acceptErrors,
    orderCreationFailures: orderResults.filter((result) => result.error).map((result) => result.error),
    timedOutOrders,
  };
  const output = JSON.stringify(report, null, 2);
  console.log(output);
  if (defaults.reportPath) {
    const fsModule = 'node:fs/promises';
    const fs = await import(fsModule);
    await fs.writeFile(defaults.reportPath, `${output}\n`, 'utf8');
    console.log(`Report written to ${defaults.reportPath}`);
  }
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    deadlineController?.abort();
    stopping = true;
    locationController.abort();
    await Promise.all(movingRiders);
    await dispatchQueue.close();
    await prisma.$disconnect();
  }
}

main().catch(async (error: unknown) => {
  console.error('Simulator failed:', error);
  process.exitCode = 1;
});
