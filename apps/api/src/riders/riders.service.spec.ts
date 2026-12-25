import { ForbiddenException } from '@nestjs/common';
import { RiderAvailability, UserRole } from '@prisma/client';
import { RidersService } from './riders.service';

describe('RidersService', () => {
  const user = { sub: 'user-1', role: UserRole.RIDER, email: 'rider@example.com' };
  it('lists pending rider offers and omits the empty-join row', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([
        { riderId: 'r-1', userId: user.sub, offerId: 'offer-1', orderId: 'order-1' },
        { riderId: 'r-1', userId: user.sub, offerId: null, orderId: null },
      ]),
    } as any;
    const service = new RidersService(prisma, {} as any, {} as any, {} as any, {} as any);

    await expect(service.listOffers(user, 'r-1')).resolves.toEqual({
      offers: [{ offer_id: 'offer-1', order_id: 'order-1' }],
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('authorizes the rider and stores a location without writing coordinates to PostgreSQL', async () => {
    const prisma = { rider: { findUnique: jest.fn().mockResolvedValue({ id: 'r-1', userId: user.sub }) } } as any;
    const locations = { update: jest.fn().mockResolvedValue(undefined) } as any;
    const service = new RidersService(prisma, locations, {} as any, { riderLocationUpdated: jest.fn() } as any, { emitOrderEvent: jest.fn() } as any);
    await expect(service.updateLocation(user, 'r-1', 12.9, 77.5)).resolves.toMatchObject({ riderId: 'r-1', latitude: 12.9, longitude: 77.5 });
    expect(locations.update).toHaveBeenCalledWith('r-1', 12.9, 77.5);
    expect(prisma.rider.update).toBeUndefined();
  });

  it('filters nearby riders by availability and remaining carrying capacity', async () => {
    const prisma = { rider: { findMany: jest.fn().mockResolvedValue([
      { id: 'ok', carryingCapacity: 3, activeAssignmentCount: 1 },
      { id: 'full', carryingCapacity: 2, activeAssignmentCount: 2 },
    ]) } } as any;
    const locations = { nearby: jest.fn().mockResolvedValue([{ id: 'ok', distanceKm: 0.2 }, { id: 'full', distanceKm: 0.3 }, { id: 'offline', distanceKm: 0.4 }]) } as any;
    const service = new RidersService(prisma, locations, {} as any, {} as any, {} as any);
    await expect(service.findNearby(12, 77, 5, 2)).resolves.toEqual([{ id: 'ok', distanceKm: 0.2, carryingCapacity: 3, activeAssignmentCount: 1 }]);
    expect(prisma.rider.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ availability: RiderAvailability.AVAILABLE }) }));
  });

  it('prevents another rider from posting coordinates', async () => {
    const service = new RidersService({ rider: { findUnique: jest.fn().mockResolvedValue({ id: 'r-1', userId: 'owner' }) } } as any, { update: jest.fn() } as any, {} as any, {} as any, {} as any);
    await expect(service.updateLocation({ ...user, sub: 'other' }, 'r-1', 0, 0)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
