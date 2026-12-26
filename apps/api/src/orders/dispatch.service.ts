import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { OrderStatus, Prisma, RiderAvailability, RiderOfferStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from '../riders/rider-location.store';
import { DispatchQueueService } from './dispatch-queue.service';

const OFFER_MS = Number(process.env.RIDER_OFFER_TTL_MS ?? 30_000);

if (!Number.isFinite(OFFER_MS) || OFFER_MS < 1_000 || OFFER_MS > 600_000) {
  throw new Error('RIDER_OFFER_TTL_MS must be between 1000 and 600000');
}

@Injectable()
export class DispatchService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore, private readonly queue: DispatchQueueService) {}
  onModuleInit(): void { this.queue.setProcessor((id) => this.dispatch(id)); }

  async dispatch(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, restaurant: { select: { latitude: true, longitude: true } } },
    });
    if (!order || order.status !== OrderStatus.READY) return;
    const nearby = await this.locations.nearby(order.restaurant.latitude, order.restaurant.longitude, Number(process.env.RIDER_SEARCH_RADIUS_KM ?? 5));
    const nearbyRows = nearby.length
      ? Prisma.sql`VALUES ${Prisma.join(nearby.map(({ id }, rank) => Prisma.sql`(${id}::uuid, ${rank})`))}`
      : Prisma.sql`SELECT NULL::uuid, NULL::integer WHERE FALSE`;
    const proposedOfferId = randomUUID();
    const proposedExpiresAt = new Date(Date.now() + OFFER_MS);
    const [offer] = await this.prisma.$queryRaw<Array<{ id: string; expiresAt: Date }>>(Prisma.sql`
      WITH locked_order AS MATERIALIZED (
        SELECT o.id, o.status,
               EXISTS (
                 SELECT 1 FROM rider_assignments a
                 WHERE a.order_id = o.id AND a.is_active = true
               ) AS has_active_assignment
        FROM orders o
        WHERE o.id = ${orderId}::uuid
        FOR UPDATE OF o
      ),
      active_offer AS MATERIALIZED (
        SELECT ro.id, ro.expires_at
        FROM rider_offers ro
        JOIN locked_order lo ON lo.id = ro.order_id
        WHERE lo.status = ${OrderStatus.READY}::"OrderStatus"
          AND NOT lo.has_active_assignment
          AND ro.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
          AND ro.expires_at > NOW()
        ORDER BY ro.offered_at
        LIMIT 1
      ),
      expired_offers AS (
        UPDATE rider_offers ro
        SET status = ${RiderOfferStatus.EXPIRED}::"RiderOfferStatus",
            responded_at = NOW(),
            updated_at = NOW()
        FROM locked_order lo
        WHERE ro.order_id = lo.id
          AND ro.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
          AND ro.expires_at <= NOW()
        RETURNING ro.id
      ),
      nearby_candidates(id, rank) AS (${nearbyRows}),
      candidate AS MATERIALIZED (
        SELECT r.id
        FROM nearby_candidates n
        JOIN riders r ON r.id = n.id
        CROSS JOIN locked_order lo
        WHERE lo.status = ${OrderStatus.READY}::"OrderStatus"
          AND NOT lo.has_active_assignment
          AND NOT EXISTS (SELECT 1 FROM active_offer)
          AND r.availability = ${RiderAvailability.AVAILABLE}::"RiderAvailability"
          AND r.active_assignment_count + (
            SELECT COUNT(*)::integer
            FROM rider_offers pending
            WHERE pending.rider_id = r.id
              AND pending.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
              AND pending.expires_at > NOW()
          ) < r.carrying_capacity
          AND NOT EXISTS (
            SELECT 1 FROM rider_offers prior
            WHERE prior.order_id = lo.id AND prior.rider_id = r.id
          )
        ORDER BY n.rank
        LIMIT 1
        FOR UPDATE OF r SKIP LOCKED
      ),
      created_offer AS (
        INSERT INTO rider_offers (id, order_id, rider_id, expires_at, updated_at)
        SELECT ${proposedOfferId}::uuid, lo.id, candidate.id, ${proposedExpiresAt}, NOW()
        FROM candidate
        CROSS JOIN locked_order lo
        RETURNING id, expires_at
      )
      SELECT id::text AS id, expires_at AS "expiresAt" FROM active_offer
      UNION ALL
      SELECT id::text AS id, expires_at AS "expiresAt" FROM created_offer
      LIMIT 1
    `);
    if (offer) {
      await this.queue.enqueue(
        orderId,
        Math.max(0, offer.expiresAt.getTime() - Date.now()),
      );
      return;
    }
    // No candidate could take this order right now.
    const stillDispatchable = await this.prisma.order.findFirst({
      where: { id: orderId, status: OrderStatus.READY, assignments: { none: { isActive: true } } },
      select: { id: true },
    });
    if (!stillDispatchable) return;
    await this.queue.enqueue(orderId, 2_000);
  }

  async accept(riderId: string, offerId: string) {
    const [accepted] = await this.prisma.$queryRaw<Array<{ orderId: string }>>(Prisma.sql`
      WITH offer_row AS MATERIALIZED (
        SELECT id, order_id, rider_id, status, expires_at
        FROM rider_offers
        WHERE id = ${offerId}::uuid AND rider_id = ${riderId}::uuid
        FOR UPDATE
      ),
      locked_order AS MATERIALIZED (
        SELECT o.id, o.status
        FROM orders o
        JOIN offer_row ro ON ro.order_id = o.id
        FOR UPDATE OF o
      ),
      locked_rider AS MATERIALIZED (
        SELECT r.id, r.availability, r.active_assignment_count, r.carrying_capacity
        FROM riders r
        JOIN offer_row ro ON ro.rider_id = r.id
        FOR UPDATE OF r
      ),
      eligible AS MATERIALIZED (
        SELECT ro.id AS offer_id, lo.id AS order_id, lr.id AS rider_id
        FROM offer_row ro
        JOIN locked_order lo ON lo.id = ro.order_id
        JOIN locked_rider lr ON lr.id = ro.rider_id
        WHERE ro.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
          AND ro.expires_at > NOW()
          AND lo.status = ${OrderStatus.READY}::"OrderStatus"
          AND lr.availability = ${RiderAvailability.AVAILABLE}::"RiderAvailability"
          AND lr.active_assignment_count < lr.carrying_capacity
      ),
      created_assignment AS (
        INSERT INTO rider_assignments (id, order_id, rider_id, is_active, assigned_at, updated_at)
        SELECT ${randomUUID()}::uuid, order_id, rider_id, true, NOW(), NOW()
        FROM eligible
        ON CONFLICT (order_id) WHERE is_active DO NOTHING
        RETURNING order_id, rider_id
      ),
      accepted_offer AS (
        UPDATE rider_offers ro
        SET status = ${RiderOfferStatus.ACCEPTED}::"RiderOfferStatus",
            responded_at = NOW(),
            updated_at = NOW()
        FROM created_assignment a
        WHERE ro.id = ${offerId}::uuid AND ro.order_id = a.order_id AND ro.rider_id = a.rider_id
        RETURNING ro.order_id
      ),
      rejected_offers AS (
        UPDATE rider_offers ro
        SET status = ${RiderOfferStatus.REJECTED}::"RiderOfferStatus",
            responded_at = NOW(),
            updated_at = NOW()
        WHERE ro.order_id IN (SELECT order_id FROM accepted_offer)
          AND ro.id <> ${offerId}::uuid
          AND ro.status = ${RiderOfferStatus.PENDING}::"RiderOfferStatus"
        RETURNING ro.id
      )
      SELECT order_id AS "orderId" FROM accepted_offer
    `);

    if (accepted) return { offer_id: offerId, order_id: accepted.orderId, accepted: true };

    const current = await this.prisma.riderOffer.findUnique({ where: { id: offerId } });
    if (!current || current.riderId !== riderId) throw new NotFoundException('Offer not found');
    if (current.status !== RiderOfferStatus.PENDING || current.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException('Offer has expired or is no longer available');
    }
    const assigned = await this.prisma.riderAssignment.findFirst({ where: { orderId: current.orderId, isActive: true } });
    if (assigned) throw new ConflictException('Order has already been assigned');
    const [order, rider] = await Promise.all([
      this.prisma.order.findUnique({ where: { id: current.orderId }, select: { status: true } }),
      this.prisma.rider.findUnique({ where: { id: riderId }, select: { availability: true, activeAssignmentCount: true, carryingCapacity: true } }),
    ]);
    if (order?.status === OrderStatus.READY && rider
      && (rider.availability !== RiderAvailability.AVAILABLE || rider.activeAssignmentCount >= rider.carryingCapacity)) {
      const rejected = await this.prisma.riderOffer.updateMany({
        where: { id: offerId, riderId, status: RiderOfferStatus.PENDING, expiresAt: { gt: new Date() } },
        data: { status: RiderOfferStatus.REJECTED, respondedAt: new Date() },
      });
      if (rejected.count === 1) await this.queue.enqueue(current.orderId);
    }
    throw new ConflictException('Rider has no available capacity or the order is no longer ready');
  }
}
