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
        findUniqueOrThrow: jest.fn(async () => ({ carryingCapacity: 1 })),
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

  it('does not dispatch orders that are no longer ready', async () => {
    const prisma: any = { order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.DELIVERED }) } };
    const service = new DispatchService(prisma, {} as any, {} as any);
    await service.dispatch('order-1');
    expect(prisma.riderAssignment).toBeUndefined();
  });
});
