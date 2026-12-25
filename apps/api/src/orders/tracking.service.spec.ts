import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserRole, OrderStatus } from '@prisma/client';
import { TrackingService, estimateEtaMinutes } from './tracking.service';

describe('TrackingService', () => {
  const prisma = {
    order: { findUnique: jest.fn() },
    riderAssignment: { findMany: jest.fn() },
  } as any;
  const locations = { get: jest.fn().mockResolvedValue(null) } as any;
  const service = new TrackingService(prisma, locations);
  const order = { id: 'order-1', status: OrderStatus.PICKED_UP, deliveryLatitude: 12.95, deliveryLongitude: 77.65, customer: { userId: 'customer-1' }, restaurant: { latitude: 12.9, longitude: 77.6 }, assignments: [{ riderId: 'rider-1', rider: { id: 'rider-1' } }] };
  beforeEach(() => jest.clearAllMocks());

  it('allows the owning customer and rejects another user before a tracking snapshot is returned', async () => {
    prisma.order.findUnique.mockResolvedValue(order);
    await expect(service.snapshot({ sub: 'customer-1', role: UserRole.CUSTOMER, email: 'c@example.com' }, 'order-1')).resolves.toMatchObject({ orderId: 'order-1', status: OrderStatus.PICKED_UP, riderId: 'rider-1' });
    await expect(service.snapshot({ sub: 'someone-else', role: UserRole.CUSTOMER, email: 'x@example.com' }, 'order-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.snapshot({ sub: 'customer-1', role: UserRole.RIDER, email: 'r@example.com' }, 'order-1')).rejects.toBeInstanceOf(ForbiddenException);
    prisma.order.findUnique.mockResolvedValue(null);
    await expect(service.snapshot({ sub: 'customer-1', role: UserRole.CUSTOMER, email: 'c@example.com' }, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('recalculates and emits ETA with each active rider location update', async () => {
    prisma.riderAssignment.findMany.mockResolvedValue([{ orderId: 'order-1', order: { status: OrderStatus.PICKED_UP, deliveryLatitude: order.deliveryLatitude, deliveryLongitude: order.deliveryLongitude } }]);
    const emit = jest.fn();
    await service.riderLocationUpdated('rider-1', 12.91, 77.61, emit);
    const etaToCustomer = estimateEtaMinutes(12.91, 77.61, order.deliveryLatitude, order.deliveryLongitude);
    expect(emit).toHaveBeenCalledWith('order-1', 'tracking:location', expect.objectContaining({ riderId: 'rider-1', latitude: 12.91, longitude: 77.61, etaMinutes: etaToCustomer }));
    expect(etaToCustomer).not.toBe(estimateEtaMinutes(12.91, 77.61, order.restaurant.latitude, order.restaurant.longitude));
    expect(estimateEtaMinutes(12.9, 77.6, 12.9, 77.6)).toBe(5);
  });
});
