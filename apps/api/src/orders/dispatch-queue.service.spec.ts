jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({
    add: jest.fn(),
    addBulk: jest.fn().mockResolvedValue([]),
    on: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  })),
  Worker: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    waitUntilReady: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { DispatchQueueService } from './dispatch-queue.service';

describe('DispatchQueueService outbox publishing', () => {
  it('publishes a batch to BullMQ and marks the batch in one database update', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([
        { id: 'outbox-1', orderId: 'order-1' },
        { id: 'outbox-2', orderId: 'order-2' },
      ]),
      $executeRaw: jest.fn().mockResolvedValue(2),
    } as unknown as PrismaService;
    const service = new DispatchQueueService(prisma);
    await service.onModuleInit();

    const queue = (Queue as unknown as jest.Mock).mock.results[0].value;
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
    expect(queue.addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'dispatch-ready-order', data: { orderId: 'order-1' }, opts: expect.objectContaining({ jobId: 'dispatch-outbox-outbox-1' }) }),
      expect.objectContaining({ name: 'dispatch-ready-order', data: { orderId: 'order-2' }, opts: expect.objectContaining({ jobId: 'dispatch-outbox-outbox-2' }) }),
    ]);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);

    await service.onModuleDestroy();
  });
});
