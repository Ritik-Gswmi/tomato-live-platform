import { ConflictException } from '@nestjs/common';
import { OrderStatus, RiderAvailability, RiderOfferStatus } from '@prisma/client';
import { DispatchService } from './dispatch.service';

describe('DispatchService', () => {
  it('accepts an offer when the database assignment succeeds', async () => {
    const prisma: any = { $queryRaw: jest.fn().mockResolvedValue([{ orderId: 'order-1' }]) };
    const service = new DispatchService(prisma, {} as any, {} as any);

    await expect(service.accept('rider-1', 'offer-1')).resolves.toEqual({
      offer_id: 'offer-1', order_id: 'order-1', accepted: true,
    });
  });

  it('rejects a capacity-blocked offer and immediately queues the next dispatch attempt', async () => {
    const enqueue = jest.fn().mockResolvedValue(undefined);
    const offer = { id: 'offer-1', orderId: 'order-1', riderId: 'rider-1', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() + 30_000) };
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      riderOffer: { findUnique: jest.fn().mockResolvedValue(offer), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      riderAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.READY }) },
      rider: { findUnique: jest.fn().mockResolvedValue({ availability: RiderAvailability.AVAILABLE, activeAssignmentCount: 2, carryingCapacity: 2 }) },
    };
    const service = new DispatchService(prisma, {} as any, { enqueue } as any);

    await expect(service.accept('rider-1', 'offer-1')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.riderOffer.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'offer-1', status: RiderOfferStatus.PENDING }),
      data: expect.objectContaining({ status: RiderOfferStatus.REJECTED }),
    }));
    expect(enqueue).toHaveBeenCalledWith('order-1');
  });

  it('does not retry an expired offer', async () => {
    const enqueue = jest.fn();
    const offer = { id: 'offer-expired', orderId: 'order-1', riderId: 'rider-1', status: RiderOfferStatus.PENDING, expiresAt: new Date(Date.now() - 1) };
    const prisma: any = { $queryRaw: jest.fn().mockResolvedValue([]), riderOffer: { findUnique: jest.fn().mockResolvedValue(offer) } };
    const service = new DispatchService(prisma, {} as any, { enqueue } as any);

    await expect(service.accept('rider-1', offer.id)).rejects.toBeInstanceOf(ConflictException);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('does not dispatch orders that are no longer ready', async () => {
    const prisma: any = { order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.DELIVERED }) } };
    const nearby = jest.fn();
    const enqueue = jest.fn();
    const service = new DispatchService(prisma, { nearby } as any, { enqueue } as any);

    await service.dispatch('order-1');

    expect(nearby).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('re-enqueues an existing pending offer after a duplicate worker retry', async () => {
    const expiresAt = new Date(Date.now() + 12_000);
    const enqueue = jest.fn().mockResolvedValue(undefined);
    const prisma: any = {
      order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.READY, restaurant: { latitude: 1, longitude: 2 } }) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'offer-existing', expiresAt }]),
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
