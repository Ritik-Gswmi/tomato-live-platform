import { createHmac, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderStatus, PaymentStatus, WebhookProcessingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const DEFAULT_TOLERANCE_SECONDS = 300;
const PROVIDER = 'webhook';

interface PaymentEvent {
  id: string;
  type: string;
  data: { order_id: string; amount: number };
}

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async handleWebhook(signature: string | undefined, rawBody: Buffer) {
    this.verifySignature(signature, rawBody);
    let event: PaymentEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as PaymentEvent;
    } catch {
      throw new BadRequestException('Invalid webhook JSON');
    }
    if (!event || typeof event.id !== 'string' || !event.id || event.id.length > 255 ||
        typeof event.type !== 'string' || !event.data || typeof event.data.order_id !== 'string' ||
        !event.data.order_id || !Number.isSafeInteger(event.data.amount) || event.data.amount <= 0) {
      throw new BadRequestException('Invalid payment event');
    }
    if (event.type !== 'payment.succeeded') throw new BadRequestException('Unsupported payment event type');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const webhook = await tx.paymentWebhookEvent.create({ data: {
          provider: PROVIDER,
          providerEventId: event.id,
          processingStatus: WebhookProcessingStatus.PENDING,
          payload: event as object,
        } });
        const order = await tx.order.findUnique({ where: { id: event.data.order_id } });
        if (!order) throw new BadRequestException('Order not found');
        if (order.totalPaise !== event.data.amount) throw new ConflictException('Payment amount does not match order total');
        if (order.status !== OrderStatus.PLACED) throw new ConflictException('Order is not awaiting payment');
        const paymentResult = await tx.payment.updateMany({
          where: { orderId: order.id, status: PaymentStatus.PENDING, amountPaise: event.data.amount },
          data: { status: PaymentStatus.SUCCEEDED, providerPaymentId: event.id },
        });
        if (paymentResult.count !== 1) throw new ConflictException('Order has no pending payment');
        const changed = await tx.order.updateMany({ where: { id: order.id, status: OrderStatus.PLACED }, data: { status: OrderStatus.ACCEPTED } });
        if (changed.count !== 1) throw new ConflictException('Order status changed; retry webhook');
        const payment = await tx.payment.findFirstOrThrow({ where: { orderId: order.id, providerPaymentId: event.id, status: PaymentStatus.SUCCEEDED } });
        await tx.paymentWebhookEvent.update({ where: { id: webhook.id }, data: {
          paymentId: payment.id,
          processingStatus: WebhookProcessingStatus.PROCESSED,
          processedAt: new Date(),
        } });
        return { received: true, processed: true, eventId: event.id };
      });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        return { received: true, processed: false, duplicate: true, eventId: event.id };
      }
      throw error;
    }
  }

  private verifySignature(header: string | undefined, rawBody: Buffer): void {
    const match = header?.match(/^t=(\d+),v1=([a-fA-F0-9]{64})$/);
    if (!match) throw new UnauthorizedException('Invalid webhook signature');
    const timestamp = Number(match[1]);
    const tolerance = Number(this.config.get('PAYMENT_WEBHOOK_TOLERANCE_SECONDS') ?? DEFAULT_TOLERANCE_SECONDS);
    if (!Number.isSafeInteger(timestamp) || !Number.isFinite(tolerance) || tolerance <= 0 || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > tolerance) {
      throw new UnauthorizedException('Webhook timestamp is outside the allowed 300-second tolerance');
    }
    const secret = this.config.get<string>('PAYMENT_WEBHOOK_SECRET');
    if (!secret) throw new UnauthorizedException('Payment webhook signing secret is not configured');
    const expected = createHmac('sha256', secret).update(`${match[1]}.`).update(rawBody).digest();
    const actual = Buffer.from(match[2], 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new UnauthorizedException('Invalid webhook signature');
  }
}
