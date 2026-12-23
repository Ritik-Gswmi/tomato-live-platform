import { createHmac } from 'node:crypto';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';

describe('PaymentsService webhook', () => {
  const event = { id: 'evt-1', type: 'payment.succeeded', data: { order_id: 'order-1', amount: 500 } };
  let orderStatus: OrderStatus;
  let eventIds: Set<string>;
  let prisma: any;
  let service: PaymentsService;

  beforeEach(() => {
    orderStatus = OrderStatus.PLACED;
    eventIds = new Set();
    prisma = {
      order: { findUnique: jest.fn(async () => ({ id: 'order-1', totalPaise: 500, status: orderStatus })),
        updateMany: jest.fn(async () => { orderStatus = OrderStatus.ACCEPTED; return { count: 1 }; }) },
      payment: { create: jest.fn(async () => ({ id: 'payment-1' })) },
      paymentWebhookEvent: {
        create: jest.fn(async ({ data }: any) => {
          if (eventIds.has(data.providerEventId)) throw { code: 'P2002' };
          eventIds.add(data.providerEventId);
          return { id: 'webhook-1' };
        }),
        update: jest.fn(async () => ({})),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
    };
    service = new PaymentsService(prisma, { get: () => undefined } as any);
  });

  function signed(body = JSON.stringify(event), time = Math.floor(Date.now() / 1000)) {
    const digest = createHmac('sha256', 'whsec_aiopen_r2_test').update(`${time}.${body}`).digest('hex');
    return { body: Buffer.from(body), signature: `t=${time},v1=${digest}` };
  }

  it('rejects forged signatures', async () => {
    const req = signed();
    await expect(service.handleWebhook(req.signature.replace(/v1=./, 'v1=0'), req.body)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects replayed event IDs without processing twice', async () => {
    const req = signed();
    await service.handleWebhook(req.signature, req.body);
    // A valid duplicate can arrive after the order was accepted; event uniqueness still makes it harmless.
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', totalPaise: 500, status: OrderStatus.PLACED });
    const result = await service.handleWebhook(req.signature, req.body);
    expect(result).toMatchObject({ duplicate: true, processed: false });
    expect(prisma.payment.create).toHaveBeenCalledTimes(1);
  });

  it('records payment and accepts a matching order transactionally', async () => {
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).resolves.toMatchObject({ processed: true });
    expect(prisma.payment.create).toHaveBeenCalledTimes(1);
    expect(orderStatus).toBe(OrderStatus.ACCEPTED);
    expect(prisma.paymentWebhookEvent.update).toHaveBeenCalledTimes(1);
  });

  it('rejects an amount that differs from the order total', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'order-1', totalPaise: 501, status: OrderStatus.PLACED });
    const req = signed();
    await expect(service.handleWebhook(req.signature, req.body)).rejects.toBeInstanceOf(ConflictException);
  });
});
