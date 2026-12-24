import { ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { OrderStatus, Prisma, RiderAvailability, RiderOfferStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from '../riders/rider-location.store';
import { DispatchQueueService } from './dispatch-queue.service';

const OFFER_MS = 30_000;

@Injectable()
export class DispatchService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore, private readonly queue: DispatchQueueService) {}
  onModuleInit(): void { this.queue.setProcessor((id) => this.dispatch(id)); }

  async dispatch(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
    if (!order || order.status !== OrderStatus.READY) return;
    const existingAssignment = await this.prisma.riderAssignment.findFirst({ where: { orderId, isActive: true } });
    if (existingAssignment) return;
    const priorOffers = await this.prisma.riderOffer.findMany({ where: { orderId }, select: { riderId: true } });
    const excluded = new Set(priorOffers.map((offer) => offer.riderId));
    const nearby = await this.locations.nearby(order.restaurant.latitude, order.restaurant.longitude, Number(process.env.RIDER_SEARCH_RADIUS_KM ?? 5));
    const riders = await this.prisma.rider.findMany({ where: { id: { in: nearby.map((rider) => rider.id) }, availability: RiderAvailability.AVAILABLE }, select: { id: true, carryingCapacity: true, activeAssignmentCount: true } });
    const candidates = nearby
      .map((location) => riders.find((rider) => rider.id === location.id))
      .filter(
        (rider): rider is NonNullable<typeof rider> =>
          !!rider &&
          !excluded.has(rider.id) &&
          rider.activeAssignmentCount < rider.carryingCapacity,
      );
    for (const eligible of candidates) {
      const offer = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        const assigned = await tx.riderAssignment.findFirst({ where: { orderId, isActive: true } });
        if (assigned) return null;
        const activeOffer = await tx.riderOffer.findFirst({ where: { orderId, status: RiderOfferStatus.PENDING, expiresAt: { gt: new Date() } } });
        // A retry after a worker crash may find the offer committed but its
        // delayed retry not enqueued. Re-enqueueing is safe and closes that gap.
        if (activeOffer) return activeOffer;
        await tx.riderOffer.updateMany({ where: { orderId, status: RiderOfferStatus.PENDING, expiresAt: { lte: new Date() } }, data: { status: RiderOfferStatus.EXPIRED } });
        // Serialize offer creation and acceptance for this rider.
        await tx.$queryRaw`SELECT id FROM riders WHERE id = ${eligible.id}::uuid FOR UPDATE`;
        const rider = await tx.rider.findUnique({ where: { id: eligible.id } });
        if (!rider || rider.availability !== RiderAvailability.AVAILABLE) return null;
        const pendingOffers = await tx.riderOffer.count({
          where: {
            riderId: rider.id,
            status: RiderOfferStatus.PENDING,
            expiresAt: { gt: new Date() },
          },
        });
        if (rider.activeAssignmentCount + pendingOffers >= rider.carryingCapacity) return null;
        return tx.riderOffer.create({
          data: {
            orderId,
            riderId: rider.id,
            expiresAt: new Date(Date.now() + OFFER_MS),
          },
        });
      });
      if (offer) {
        await this.queue.enqueue(
          orderId,
          Math.max(0, offer.expiresAt.getTime() - Date.now()),
        );
        return;
      }
    }
    if (candidates.length === 0) {
      const activeOffer = await this.prisma.riderOffer.findFirst({
        where: {
          orderId,
          status: RiderOfferStatus.PENDING,
          expiresAt: { gt: new Date() },
        },
      });
      if (activeOffer) {
        await this.queue.enqueue(
          orderId,
          Math.max(0, activeOffer.expiresAt.getTime() - Date.now()),
        );
        return;
      }
    }
    // No candidate could take this order right now.
    await this.queue.enqueue(orderId, 2_000);
  }

  async listOffers(riderId: string) {
    await this.expireRiderOffers(riderId);
    const offers = await this.prisma.riderOffer.findMany({ where: { riderId, status: RiderOfferStatus.PENDING, expiresAt: { gt: new Date() } }, orderBy: { offeredAt: 'asc' } });
    return { offers: offers.map(({ id, orderId }) => ({ offer_id: id, order_id: orderId })) };
  }

  private async expireRiderOffers(riderId: string) {
    await this.prisma.riderOffer.updateMany({ where: { riderId, status: RiderOfferStatus.PENDING, expiresAt: { lte: new Date() } }, data: { status: RiderOfferStatus.EXPIRED, respondedAt: new Date() } });
  }

  async accept(riderId: string, offerId: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
        const offer = await tx.riderOffer.findUnique({ where: { id: offerId } });
        if (!offer || offer.riderId !== riderId) throw new NotFoundException('Offer not found');
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${offer.orderId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM riders WHERE id = ${riderId}::uuid FOR UPDATE`;
        const current = await tx.riderOffer.findUniqueOrThrow({ where: { id: offerId } });
        if (current.status !== RiderOfferStatus.PENDING || current.expiresAt.getTime() <= Date.now()) {
          if (current.status === RiderOfferStatus.PENDING) await tx.riderOffer.update({ where: { id: offerId }, data: { status: RiderOfferStatus.EXPIRED, respondedAt: new Date() } });
          throw new ConflictException('Offer has expired or is no longer available');
        }
        const assigned = await tx.riderAssignment.findFirst({ where: { orderId: offer.orderId, isActive: true } });
        if (assigned) throw new ConflictException('Order has already been assigned');
        const rider = await tx.rider.findUniqueOrThrow({ where: { id: riderId }, select: { carryingCapacity: true, activeAssignmentCount: true, availability: true } });
        if (rider.availability !== RiderAvailability.AVAILABLE || rider.activeAssignmentCount >= rider.carryingCapacity) throw new ConflictException('Rider has no available capacity');
        const orderClaim = await tx.order.updateMany({ where: { id: offer.orderId, status: OrderStatus.READY }, data: { status: OrderStatus.READY } });
        if (orderClaim.count !== 1) throw new ConflictException('Order is no longer ready for dispatch');
        await tx.riderAssignment.create({ data: { orderId: offer.orderId, riderId } });
        await tx.riderOffer.update({ where: { id: offerId }, data: { status: RiderOfferStatus.ACCEPTED, respondedAt: new Date() } });
        await tx.riderOffer.updateMany({ where: { orderId: offer.orderId, id: { not: offerId }, status: RiderOfferStatus.PENDING }, data: { status: RiderOfferStatus.REJECTED, respondedAt: new Date() } });
        return { offer_id: offerId, order_id: offer.orderId, accepted: true };
        }, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 25));
          continue;
        }
        throw error;
      }
    }
  }
}
