import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth-user.interface';
import { RiderLocationStore } from '../riders/rider-location.store';

export const orderRoom = (id: string) => `order:${id}`;
const radians = (value: number) => value * Math.PI / 180;
type TrackingOrder = {
  id: string;
  status: OrderStatus;
  deliveryLatitude: number | null;
  deliveryLongitude: number | null;
  assignments: Array<{ riderId: string }>;
  restaurant: { id: string; name: string; address: string };
};
export function estimateEtaMinutes(latitude: number, longitude: number, destinationLatitude: number, destinationLongitude: number): number {
  const dLat = radians(destinationLatitude - latitude), dLon = radians(destinationLongitude - longitude);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(latitude)) * Math.cos(radians(destinationLatitude)) * Math.sin(dLon / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(1, Math.ceil((distanceKm / 25) * 60 + 5));
}

@Injectable()
export class TrackingService {
  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore) {}

  async ownedOrder(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { customer: true, restaurant: true, assignments: { where: { isActive: true }, include: { rider: true } } } });
    if (!order) throw new NotFoundException('Order not found');
    if (user.role !== UserRole.CUSTOMER || order.customer.userId !== user.sub) throw new ForbiddenException('Only this order\'s customer can track it');
    return order;
  }

  async snapshot(user: AuthUser, orderId: string) {
    const order = await this.ownedOrder(user, orderId);
    return this.snapshotForOrder(order);
  }

  async operationalSnapshot(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true, assignments: { where: { isActive: true }, select: { riderId: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    return this.snapshotForOrder(order);
  }

  private async snapshotForOrder(order: TrackingOrder) {
    const riderId = order.assignments[0]?.riderId ?? null;
    const location = riderId ? await this.locations.get(riderId) : null;
    const etaMinutes = location && order.status === OrderStatus.PICKED_UP && order.deliveryLatitude !== null && order.deliveryLatitude !== undefined && order.deliveryLongitude !== null && order.deliveryLongitude !== undefined
      ? estimateEtaMinutes(location.latitude, location.longitude, order.deliveryLatitude, order.deliveryLongitude)
      : null;
    return {
      orderId: order.id,
      status: order.status,
      riderId,
      location,
      etaMinutes,
      deliveryDestination: order.deliveryLatitude === null || order.deliveryLatitude === undefined
        ? null
        : { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude },
      restaurant: { id: order.restaurant.id, name: order.restaurant.name, address: order.restaurant.address },
    };
  }

  supportSnapshot(user: AuthUser, orderId: string) { return this.snapshot(user, orderId); }

  async riderLocationUpdated(riderId: string, latitude: number, longitude: number, emit: (orderId: string, event: string, payload: unknown) => void) {
    const assignments = await this.prisma.riderAssignment.findMany({ where: { riderId, isActive: true }, include: { order: true } });
    for (const assignment of assignments) {
      const etaMinutes = assignment.order.status === OrderStatus.PICKED_UP && assignment.order.deliveryLatitude !== null && assignment.order.deliveryLongitude !== null
        ? estimateEtaMinutes(latitude, longitude, assignment.order.deliveryLatitude, assignment.order.deliveryLongitude)
        : null;
      emit(assignment.orderId, 'tracking:location', { orderId: assignment.orderId, riderId, latitude, longitude, etaMinutes, updatedAt: new Date().toISOString() });
    }
  }
}
