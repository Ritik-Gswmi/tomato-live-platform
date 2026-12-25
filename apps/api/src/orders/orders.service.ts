import { ConflictException, ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth-user.interface';
import { CreateOrderDto } from './dto/create-order.dto';
import { DispatchQueueService } from './dispatch-queue.service';
import { TrackingGateway } from './tracking.gateway';
import { TrackingService } from './tracking.service';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService, private readonly dispatch: DispatchQueueService, private readonly tracking: TrackingService, private readonly gateway: TrackingGateway) {}

  async get(user: AuthUser, orderId: string) {
    const order = await this.tracking.ownedOrder(user, orderId);
    const { customer: _customer, assignments: _assignments, ...result } = order;
    void _customer;
    void _assignments;
    return result;
  }

  getTrackingSnapshot(user: AuthUser, orderId: string) { return this.tracking.snapshot(user, orderId); }

  async create(user: AuthUser, key: string | undefined, dto: CreateOrderDto) {
    if (user.role !== UserRole.CUSTOMER) throw new ForbiddenException('Only customers can create orders');
    if (!key?.trim() || key.length > 255) throw new BadRequestException('A valid Idempotency-Key header is required');
    const customer = await this.prisma.customer.findUnique({ where: { userId: user.sub } });
    if (!customer) throw new ForbiddenException('Customer profile is required');
    const existing = await this.prisma.order.findUnique({ where: { customerId_idempotencyKey: { customerId: customer.id, idempotencyKey: key } }, include: { items: true } });
    if (existing) return existing;
    const restaurant = await this.prisma.restaurant.findUnique({ where: { id: dto.restaurantId }, select: { id: true } });
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    const totalPaise = dto.items.reduce((sum, item) => sum + item.quantity * item.unitPricePaise, 0);
    if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) throw new BadRequestException('Order total is invalid');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.create({ data: {
          customerId: customer.id, restaurantId: restaurant.id, idempotencyKey: key, status: OrderStatus.PLACED, totalPaise,
          deliveryLatitude: dto.deliveryLatitude ?? null,
          deliveryLongitude: dto.deliveryLongitude ?? null,
          items: { create: dto.items.map((item) => ({ itemName: item.itemName.trim(), quantity: item.quantity, unitPricePaise: item.unitPricePaise })) },
        }, include: { items: true } });
        await tx.payment.create({ data: { orderId: order.id, provider: 'webhook', idempotencyKey: `order:${order.id}`, amountPaise: totalPaise, status: PaymentStatus.PENDING } });
        return order;
      });
    } catch (error) {
      const raced = await this.prisma.order.findUnique({ where: { customerId_idempotencyKey: { customerId: customer.id, idempotencyKey: key } }, include: { items: true } });
      if (raced) return raced;
      throw error;
    }
  }

  async updateStatus(user: AuthUser, orderId: string, next: string) {
    if (!Object.values(OrderStatus).includes(next as OrderStatus)) throw new BadRequestException('Invalid order status');
    const target = next as OrderStatus;
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
    if (!order) throw new NotFoundException('Order not found');
    const transitions: Partial<Record<OrderStatus, OrderStatus>> = {
      [OrderStatus.ACCEPTED]: OrderStatus.READY,
      [OrderStatus.READY]: OrderStatus.PICKED_UP,
      [OrderStatus.PICKED_UP]: OrderStatus.DELIVERED,
    };
    const restaurantStep = order.status === OrderStatus.ACCEPTED;
    if (restaurantStep) {
      if (user.role !== UserRole.RESTAURANT || order.restaurant.userId !== user.sub) throw new ForbiddenException('Only this order’s restaurant can update its preparation status');
    } else {
      if (user.role !== UserRole.RIDER) throw new ForbiddenException('Only an assigned rider can update delivery status');
      const rider = await this.prisma.rider.findUnique({ where: { userId: user.sub }, select: { id: true } });
      if (!rider || !(await this.prisma.riderAssignment.findFirst({ where: { orderId, riderId: rider.id, isActive: true } }))) throw new ForbiddenException('Only an assigned rider can update delivery status');
    }
    if (transitions[order.status] !== target) throw new ConflictException(`Illegal order transition: ${order.status} to ${target}`);
    let updated;
    try {
      updated = await this.prisma.order.update({
        where: { id: orderId, status: order.status },
        data: { status: target },
        include: { items: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('Order status changed; reload and retry');
      }
      throw error;
    }
    if (target === OrderStatus.READY) await this.dispatch.enqueue(orderId);
    this.gateway.emitOrderEvent(orderId, 'order:status', { orderId, status: target, updatedAt: updated.updatedAt });
    return updated;
  }
}
