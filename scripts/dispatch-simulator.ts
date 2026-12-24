import { PrismaClient } from '@prisma/client';

declare const process: {
  env: Record<string, string | undefined>;
  exitCode?: number;
};

type Actor = { id: string; token: string; capacity?: number };
type Actors = { riders: Actor[]; restaurants: Actor[]; customers: Actor[] };
type Offer = { offer_id: string; order_id: string };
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
  pollMs: Number(process.env.POLL_MS ?? 500),
  locationIntervalMs: Number(process.env.LOCATION_INTERVAL_MS ?? 2_000),
  reportPath: process.env.REPORT_PATH,
};

const prisma = new PrismaClient();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

async function main() {
  let stopping = false;
  let movingRiders: Promise<void>[] = [];
  try {
  if (![defaults.orders, defaults.riders, defaults.riderCapacity, defaults.concurrency, defaults.durationMs].every(Number.isFinite)
    || defaults.orders < 1 || defaults.riders < 1 || defaults.riders > 100 || defaults.riderCapacity < 1 || defaults.riderCapacity > 20 || defaults.concurrency < 1) {
    throw new Error('Invalid settings. Riders must be 1–100, capacity 1–20, and counts/concurrency positive.');
  }
  const actors = await request<Actors>('/eval/actors', {
    method: 'POST',
    body: JSON.stringify({ riders: defaults.riders, restaurants: 1, customers: Math.min(defaults.orders, 100), near: { lat: 22.7196, lng: 75.8577 }, rider_capacity: defaults.riderCapacity }),
  });
  const restaurant = actors.restaurants[0];
  if (!restaurant || actors.riders.length !== defaults.riders || actors.customers.length !== Math.min(defaults.orders, 100)) throw new Error('Evaluation actor endpoint returned an unexpected actor count.');

  let locationUpdates = 0;
  const locationErrors: string[] = [];
  movingRiders = actors.riders.map((rider, index) => (async () => {
    let tick = 0;
    while (!stopping) {
      const angle = (index + tick) * 0.37;
      const latitude = 22.7196 + Math.sin(angle) * 0.002;
      const longitude = 75.8577 + Math.cos(angle) * 0.002;
      try {
        await request(`/riders/${rider.id}/location`, { method: 'POST', body: JSON.stringify({ latitude, longitude }) }, rider.token);
        locationUpdates++;
      } catch (error) {
        locationErrors.push(String(error));
      }
      tick++;
      await sleep(defaults.locationIntervalMs);
    }
  })());
  await Promise.all(actors.riders.map(async (rider) => {
    const latitude = 22.7196 + (Math.random() - 0.5) * 0.003;
    const longitude = 75.8577 + (Math.random() - 0.5) * 0.003;
    await request(`/riders/${rider.id}/location`, { method: 'POST', body: JSON.stringify({ latitude, longitude }) }, rider.token);
    locationUpdates++;
  }));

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
  await pool(created, defaults.concurrency, async (orderId) => {
    dispatchStarted.set(orderId, Date.now());
    try { await request(`/orders/${orderId}/status`, { method: 'POST', body: JSON.stringify({ status: 'READY' }) }, restaurant.token); }
    catch (error) { dispatchErrors.push(`${orderId}: ${String(error)}`); }
  });

  const accepted = new Map<string, { riderId: string; latencyMs: number }>();
  const acceptErrors: string[] = [];
  const riderAssignments = new Map<string, number>();
  const deadline = wallStart + defaults.durationMs;
  while (accepted.size < created.length && Date.now() < deadline) {
    await pool(actors.riders, Math.min(defaults.concurrency, 5), async (rider) => {
      try {
        const result = await request<{ offers: Offer[] }>(`/riders/${rider.id}/offers`, {}, rider.token);
        for (const offer of result.offers) {
          if (!created.includes(offer.order_id)) continue;
          if (accepted.has(offer.order_id)) continue;
          try {
            await request(`/riders/${rider.id}/offers/${offer.offer_id}/accept`, { method: 'POST' }, rider.token);
            const began = dispatchStarted.get(offer.order_id);
            accepted.set(offer.order_id, { riderId: rider.id, latencyMs: began === undefined ? NaN : Date.now() - began });
            riderAssignments.set(rider.id, (riderAssignments.get(rider.id) ?? 0) + 1);
          } catch (error) { acceptErrors.push(`${offer.order_id}/${rider.id}: ${String(error)}`); }
        }
      } catch (error) { acceptErrors.push(`${rider.id}: ${String(error)}`); }
    });
    if (accepted.size < created.length) await sleep(defaults.pollMs);
  }
  stopping = true;
  await Promise.all(movingRiders);
  const elapsedMs = Date.now() - wallStart;
  const latencies = [...accepted.values()].map((entry) => entry.latencyMs).filter(Number.isFinite);
  const persistedAssignments = await prisma.riderAssignment.findMany({ where: { orderId: { in: created }, isActive: true }, select: { orderId: true, riderId: true } });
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
    duplicateOrderAssignments, activePersistedAssignments: persistedAssignments.length,
    capacityViolationCount: capacityViolations.length, capacityViolations,
    riderLocationUpdates: locationUpdates, riderLocationErrors: locationErrors.length,
    dispatchLatencyMs: { count: latencies.length, min: latencies.length ? Math.min(...latencies) : null, p50: percentile(latencies, 50), p95: percentile(latencies, 95), p99: percentile(latencies, 99), max: latencies.length ? Math.max(...latencies) : null },
    dispatchRequestErrors: dispatchErrors, offerAcceptanceErrors: acceptErrors,
    orderCreationFailures: orderResults.filter((result) => result.error).map((result) => result.error),
    timedOutOrders: created.filter((id) => !accepted.has(id)),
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
    stopping = true;
    await Promise.all(movingRiders);
    await prisma.$disconnect();
  }
}

main().catch(async (error: unknown) => {
  console.error('Simulator failed:', error);
  process.exitCode = 1;
});
