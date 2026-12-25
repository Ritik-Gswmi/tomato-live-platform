import { createHmac } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';

describe('PaymentsService webhook', () => {
  const event = { id: 'evt-1', type: 'payment.succeeded', data: { order_id: 'order-1', amount: 500 } };
  let orderStatus: OrderStatus;
  let paymentStatus: PaymentStatus;
  let eventIds: Set<string>;
  let prisma: any;
  let service: PaymentsService;

  beforeEach(() => {
    orderStatus = OrderStatus.PLACED;
    paymentStatus = PaymentStatus.PENDING;
    eventIds = new Set();
    prisma = {
      order: { findUnique: jest.fn(async () => ({ id: 'order-1', totalPaise: 500, status: orderStatus })),
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (orderStatus !== where.status) return { count: 0 };
          orderStatus = data.status;
          return { count: 1 };
        }) },
      payment: {
        updateMany: jest.fn(async () => {
          if (paymentStatus !== PaymentStatus.PENDING) return { count: 0 };
          paymentStatus = PaymentStatus.SUCCEEDED;
          return { count: 1 };
        }),
        findFirstOrThrow: jest.fn(async () => ({ id: 'payment-1' })),
      },
      paymentWebhookEvent: {
        create: jest.fn(async ({ data }: any) => {
          if (eventIds.has(data.providerEventId)) throw { code: 'P2002' };
          eventIds.add(data.providerEventId);
          return { id: 'webhook-1' };
        }),
        update: jest.fn(async () => ({})),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => {
        const priorOrderStatus = orderStatus;
        const priorPaymentStatus = paymentStatus;
        const priorEvents = new Set(eventIds);
        try { return await fn(prisma); }
        catch (error) {
          orderStatus = priorOrderStatus;
          paymentStatus = priorPaymentStatus;
          eventIds = priorEvents;
          throw error;
        }
      }),
    };
    service = new PaymentsService(prisma, { get: (key: string) => key === 'PAYMENT_WEBHOOK_SECRET' ? 'whsec_aiopen_r2_test' : undefined } as any);
  });

  function signed(body = JSON.stringify(event), time = Math.floor(Date.now() / 1000)) {
    const digest = createHmac('sha256', 'whsec_aiopen_r2_test').update(`${time}.${body}`).digest('hex');
    return { body: Buffer.from(body), signature: `t=${time},v1=${digest}` };
  }

  it('rejects forged signatures', async () => {
    const req = signed();
    const digest = req.signature.slice(req.signature.indexOf('v1=') + 3);
    const forgedDigest = `${digest[0] === '0' ? '1' : '0'}${digest.slice(1)}`;
    const forgedSignature = `${req.signature.slice(0, req.signature.indexOf('v1=') + 3)}${forgedDigest}`;
    await expect(service.handleWebhook(forgedSignature, req.body)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(paymentStatus).toBe(PaymentStatus.PENDING);
    expect(orderStatus).toBe(OrderStatus.PLACED);
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects replayed event IDs without processing twice', async () => {
    const req = signed();
    await service.handleWebhook(req.signature, req.body);
    // A valid duplicate can arrive after the order was accepted; event uniqueness still makes it harmless.
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', totalPaise: 500, status: OrderStatus.PLACED });
    const result = await service.handleWebhook(req.signature, req.body);
    expect(result).toEqual({ received: true, processed: false, duplicate: true, eventId: 'evt-1' });
    expect(prisma.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.payment.findFirstOrThrow).toHaveBeenCalledTimes(1);
    expect(prisma.paymentWebhookEvent.update).toHaveBeenCalledTimes(1);
    expect(paymentStatus).toBe(PaymentStatus.SUCCEEDED);
    expect(orderStatus).toBe(OrderStatus.ACCEPTED);
  });

  it('records payment and accepts a matching order transactionally', async () => {
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).resolves.toEqual({ received: true, processed: true, eventId: 'evt-1' });
    expect(prisma.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(orderStatus).toBe(OrderStatus.ACCEPTED);
    expect(prisma.paymentWebhookEvent.update).toHaveBeenCalledTimes(1);
    expect(paymentStatus).toBe(PaymentStatus.SUCCEEDED);
  });

  it('rejects an amount that differs from the order total', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', totalPaise: 501, status: OrderStatus.PLACED });
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).rejects.toBeInstanceOf(ConflictException);
    expect(paymentStatus).toBe(PaymentStatus.PENDING);
    expect(orderStatus).toBe(OrderStatus.PLACED);
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('does not accept an order unless its payment is pending', async () => {
    paymentStatus = PaymentStatus.FAILED;
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).rejects.toBeInstanceOf(ConflictException);
    expect(paymentStatus).toBe(PaymentStatus.FAILED);
    expect(orderStatus).toBe(OrderStatus.PLACED);
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('keeps both records unchanged when the order update loses a race', async () => {
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).rejects.toBeInstanceOf(ConflictException);
    expect(paymentStatus).toBe(PaymentStatus.PENDING);
    expect(orderStatus).toBe(OrderStatus.PLACED);
  });
});
