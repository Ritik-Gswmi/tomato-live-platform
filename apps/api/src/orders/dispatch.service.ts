import { ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { OrderStatus, RiderAvailability, RiderOfferStatus } from '@prisma/client';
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
    const eligible = nearby.map((location) => riders.find((rider) => rider.id === location.id)).find((rider) => rider && !excluded.has(rider.id) && rider.activeAssignmentCount < rider.carryingCapacity);
    const offer = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const assigned = await tx.riderAssignment.findFirst({ where: { orderId, isActive: true } });
      if (assigned) return null;
      const activeOffer = await tx.riderOffer.findFirst({ where: { orderId, status: RiderOfferStatus.PENDING, expiresAt: { gt: new Date() } } });
      // A retry after a worker crash may find the offer committed but its
      // delayed retry not enqueued. Re-enqueueing is safe and closes that gap.
      if (activeOffer) return activeOffer;
      await tx.riderOffer.updateMany({ where: { orderId, status: RiderOfferStatus.PENDING, expiresAt: { lte: new Date() } }, data: { status: RiderOfferStatus.EXPIRED } });
      if (!eligible) return null;
      const rider = await tx.rider.findUnique({ where: { id: eligible.id } });
      if (!rider || rider.availability !== RiderAvailability.AVAILABLE || rider.activeAssignmentCount >= rider.carryingCapacity) return null;
      return tx.riderOffer.create({ data: { orderId, riderId: eligible.id, expiresAt: new Date(Date.now() + OFFER_MS) } });
    });
    if (offer) await this.queue.enqueue(orderId, Math.max(0, offer.expiresAt.getTime() - Date.now()));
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
      if (error instanceof NotFoundException || error instanceof ConflictException) throw error;
      throw error;
    }
  }
}
