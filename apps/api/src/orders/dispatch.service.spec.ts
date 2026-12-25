import { ConflictException } from '@nestjs/common';
import { OrderStatus, RiderAvailability, RiderOfferStatus } from '@prisma/client';
import { DispatchService } from './dispatch.service';

describe('DispatchService acceptance races', () => {
  it('serializes two riders accepting offers for the same order and assigns it once', async () => {
    let transactionTail = Promise.resolve();
    const offerRows = [
      { id: 'offer-a', orderId: 'order-1', riderId: 'rider-a', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() + 30_000) },
      { id: 'offer-b', orderId: 'order-1', riderId: 'rider-b', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() + 30_000) },
    ];
    const assignments: string[] = [];
    const tx: any = {
      $queryRaw: jest.fn(async () => []),
      riderOffer: {
        findUnique: jest.fn(async ({ where }: any) => offerRows.find((row) => row.id === where.id)),
        findUniqueOrThrow: jest.fn(async ({ where }: any) => offerRows.find((row) => row.id === where.id)),
        update: jest.fn(async ({ where, data }: any) => { const row = offerRows.find((item) => item.id === where.id)!; Object.assign(row, data); return row; }),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      riderAssignment: {
        findFirst: jest.fn(async () => assignments.length ? { id: assignments[0] } : null),
        create: jest.fn(async ({ data }: any) => { assignments.push(data.riderId); return data; }),
      },
      rider: {
        findUniqueOrThrow: jest.fn(async () => ({ carryingCapacity: 1, activeAssignmentCount: 0, availability: RiderAvailability.AVAILABLE })),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      order: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const prisma: any = { $transaction: async (callback: any) => { const previous = transactionTail; let release!: () => void; transactionTail = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await callback(tx); } finally { release(); } } };
    const service = new DispatchService(prisma, {} as any, {} as any);
    const first = service.accept('rider-a', 'offer-a');
    const second = service.accept('rider-b', 'offer-b');
    const results = await Promise.allSettled([first, second]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected' && result.reason instanceof ConflictException)).toHaveLength(1);
    expect(assignments).toHaveLength(1);
  });

  it('rejects an expired offer before attempting an assignment', async () => {
    const offer = { id: 'offer-expired', orderId: 'order-1', riderId: 'rider-a', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() - 1) };
    const tx: any = {
      riderOffer: { findUnique: jest.fn().mockResolvedValue(offer), findUniqueOrThrow: jest.fn().mockResolvedValue(offer), update: jest.fn() },
      $queryRaw: jest.fn(),
    };
    const service = new DispatchService({ $transaction: (callback: any) => callback(tx) } as any, {} as any, {} as any);
    await expect(service.accept('rider-a', offer.id)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.riderAssignment).toBeUndefined();
  });

  it('allows only one of two simultaneous orders to consume a rider capacity slot', async () => {
    let tail = Promise.resolve();
    let active = 0;
    const offers = ['offer-1', 'offer-2'].map((id, index) => ({ id, orderId: `order-${index + 1}`, riderId: 'rider-a', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() + 30_000) }));
    const tx: any = {
      $queryRaw: jest.fn(async () => []),
      riderOffer: {
        findUnique: jest.fn(async ({ where }: any) => offers.find((o) => o.id === where.id)),
        findUniqueOrThrow: jest.fn(async ({ where }: any) => offers.find((o) => o.id === where.id)),
        update: jest.fn(async ({ where, data }: any) => { const o = offers.find((x) => x.id === where.id)!; Object.assign(o, data); return o; }),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      riderAssignment: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => { active += 1; return data; }),
      },
      rider: { findUniqueOrThrow: jest.fn(async () => ({ carryingCapacity: 1, activeAssignmentCount: active, availability: RiderAvailability.AVAILABLE })) },
      order: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const prisma: any = { $transaction: async (callback: any) => { const previous = tail; let release!: () => void; tail = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await callback(tx); } finally { release(); } } };
    const service = new DispatchService(prisma, {} as any, {} as any);
    const results = await Promise.allSettled([service.accept('rider-a', 'offer-1'), service.accept('rider-a', 'offer-2')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(active).toBe(1);
  });

  it('does not dispatch orders that are no longer ready', async () => {
    const prisma: any = { order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.DELIVERED }) } };
    const service = new DispatchService(prisma, {} as any, {} as any);
    await service.dispatch('order-1');
    expect(prisma.riderAssignment).toBeUndefined();
  });

  it('skips riders whose capacity is already occupied by pending offers', async () => {
    const enqueue = jest.fn().mockResolvedValue(undefined);
    const tx: any = {
      $queryRaw: jest.fn()
        .mockResolvedValueOnce([{ status: OrderStatus.READY, hasActiveAssignment: false }])
        .mockResolvedValueOnce([{ id: 'rider-a', carryingCapacity: 1, activeAssignmentCount: 0 }])
        .mockResolvedValueOnce([{ id: 'rider-b', carryingCapacity: 1, activeAssignmentCount: 0 }]),
      riderOffer: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
        create: jest.fn().mockResolvedValue({ id: 'offer-b', expiresAt: new Date(Date.now() + 30_000) }),
      },
    };
    const prisma: any = {
      order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.READY, restaurant: { latitude: 1, longitude: 2 } }) },
      $transaction: (callback: any) => callback(tx),
    };
    const locations: any = { nearby: jest.fn().mockResolvedValue([
      { id: 'rider-a', distanceKm: 0.1 },
      { id: 'rider-b', distanceKm: 0.2 },
    ]) };
    const service = new DispatchService(prisma, locations, { enqueue } as any);

    await service.dispatch('order-1');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.riderOffer.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ riderId: 'rider-b' }),
    }));
    expect(enqueue).toHaveBeenCalledWith('order-1', expect.any(Number));
  });

  it('does not create or requeue an offer when an order is cancelled during dispatch', async () => {
    const enqueue = jest.fn();
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ status: OrderStatus.CANCELLED, hasActiveAssignment: false }]),
    };
    const prisma: any = {
      order: {
        findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.READY, restaurant: { latitude: 1, longitude: 2 } }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: (callback: any) => callback(tx),
    };
    const locations: any = { nearby: jest.fn().mockResolvedValue([{ id: 'rider-a', distanceKm: 0 }]) };
    const service = new DispatchService(prisma, locations, { enqueue } as any);

    await service.dispatch('order-1');

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('re-enqueues an existing pending offer after a duplicate worker retry', async () => {
    const expiresAt = new Date(Date.now() + 12_000);
    const activeOffer = { id: 'offer-existing', orderId: 'order-1', riderId: 'rider-a', status: RiderOfferStatus.PENDING, expiresAt };
    const enqueue = jest.fn().mockResolvedValue(undefined);
    const prisma: any = {
      order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.READY, restaurant: { latitude: 1, longitude: 2 } }) },
      riderAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      riderOffer: {
        findMany: jest.fn().mockResolvedValue([{ riderId: 'rider-a' }]),
        findFirst: jest.fn().mockResolvedValue(activeOffer),
      },
      rider: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (callback: any) => callback({
        $queryRaw: jest.fn().mockResolvedValue([{ status: OrderStatus.READY, hasActiveAssignment: false }]),
        riderOffer: { findFirst: jest.fn().mockResolvedValue(activeOffer), updateMany: jest.fn() },
      })),
    };
    const locations: any = { nearby: jest.fn().mockResolvedValue([]) };
    const service = new DispatchService(prisma, locations, { enqueue } as any);
    await service.dispatch('order-1');
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0]).toBe('order-1');
    expect(enqueue.mock.calls[0][1]).toBeGreaterThan(0);
    expect(enqueue.mock.calls[0][1]).toBeLessThanOrEqual(12_000);
  });
});
