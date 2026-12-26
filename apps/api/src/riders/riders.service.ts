import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RiderAvailability, RiderOfferStatus, UserRole } from '@prisma/client';
import { AuthUser } from '../auth/auth-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from './rider-location.store';
import { DispatchService } from '../orders/dispatch.service';
import { TrackingGateway } from '../orders/tracking.gateway';
import { TrackingService } from '../orders/tracking.service';

@Injectable()
export class RidersService {
  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore, private readonly dispatch: DispatchService, private readonly tracking: TrackingService, private readonly gateway: TrackingGateway) {}

  async listOffers(user: AuthUser, riderId: string) {
    if (user.role !== UserRole.RIDER) throw new ForbiddenException('Only riders can access rider offers');
    const rows = await this.prisma.$queryRaw<Array<{
      riderId: string;
      userId: string;
      offerId: string | null;
      orderId: string | null;
    }>>`
      SELECT r.id::text AS "riderId", r.user_id::text AS "userId",
             o.id::text AS "offerId", o.order_id::text AS "orderId"
      FROM riders r
      LEFT JOIN rider_offers o
        ON o.rider_id = r.id
       AND o.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
       AND o.expires_at > ${new Date()}
      WHERE r.id = ${riderId}::uuid
      ORDER BY o.offered_at ASC NULLS LAST
    `;
    if (!rows.length) throw new NotFoundException('Rider not found');
    if (rows[0].userId !== user.sub) throw new ForbiddenException('Riders can only access their own offers');
    return {
      offers: rows.flatMap(({ offerId, orderId }) =>
        offerId && orderId ? [{ offer_id: offerId, order_id: orderId }] : [],
      ),
    };
  }

  async acceptOffer(user: AuthUser, riderId: string, offerId: string) {
    const rider = await this.ownedRider(user, riderId);
    return this.dispatch.accept(rider.id, offerId);
  }

  private async ownedRider(user: AuthUser, riderId: string) {
    if (user.role !== UserRole.RIDER) throw new ForbiddenException('Only riders can access rider offers');
    const rider = await this.prisma.rider.findUnique({ where: { id: riderId }, select: { id: true, userId: true } });
    if (!rider) throw new NotFoundException('Rider not found');
    if (rider.userId !== user.sub) throw new ForbiddenException('Riders can only access their own offers');
    return rider;
  }

  async updateLocation(user: AuthUser, riderId: string, latitude: number, longitude: number) {
    if (user.role !== UserRole.RIDER) throw new ForbiddenException('Only riders can update rider locations');
    const rider = await this.prisma.rider.findUnique({ where: { id: riderId }, select: { id: true, userId: true, availability: true } });
    if (!rider) throw new NotFoundException('Rider not found');
    if (rider.userId !== user.sub) throw new ForbiddenException('Riders can only update their own location');
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new BadRequestException('Invalid coordinates');
    await this.locations.update(riderId, latitude, longitude);
    if (rider.availability === RiderAvailability.OFFLINE) {
      await this.prisma.rider.updateMany({
        where: { id: riderId, userId: user.sub, availability: RiderAvailability.OFFLINE },
        data: { availability: RiderAvailability.AVAILABLE },
      });
    }
    await this.tracking.riderLocationUpdated(riderId, latitude, longitude, (orderId, event, payload) => this.gateway.emitOrderEvent(orderId, event, payload));
    return { riderId, latitude, longitude, lastSeen: new Date().toISOString() };
  }

  async findNearby(latitude: number, longitude: number, radiusKm = Number(process.env.RIDER_SEARCH_RADIUS_KM ?? 5), requiredCapacity = 1) {
    if (![latitude, longitude, radiusKm, requiredCapacity].every(Number.isFinite) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || radiusKm <= 0 || requiredCapacity <= 0) throw new BadRequestException('Invalid nearby rider search parameters');
    const nearby = await this.locations.nearby(latitude, longitude, radiusKm);
    if (!nearby.length) return [];
    const riders = await this.prisma.rider.findMany({ where: { id: { in: nearby.map(({ id }) => id) }, availability: RiderAvailability.AVAILABLE }, select: { id: true, carryingCapacity: true, activeAssignmentCount: true } });
    const byId = new Map(riders.filter((rider) => rider.carryingCapacity - rider.activeAssignmentCount >= requiredCapacity).map((rider) => [rider.id, rider]));
    return nearby.filter(({ id }) => byId.has(id)).map((location) => ({ ...location, ...byId.get(location.id) }));
  }
}
