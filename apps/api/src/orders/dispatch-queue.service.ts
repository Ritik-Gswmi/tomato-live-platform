import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';

@Injectable()
export class DispatchQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(DispatchQueueService.name);
  private readonly queue: Queue;
  private readonly worker: Worker;
  private processor?: (orderId: string) => Promise<void>;

  constructor() {
    const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
    const connection = { host: url.hostname, port: Number(url.port || 6379), ...(url.password ? { password: decodeURIComponent(url.password) } : {}), ...(url.username ? { username: decodeURIComponent(url.username) } : {}), ...(url.protocol === 'rediss:' ? { tls: {} } : {}) };
    this.queue = new Queue('order-dispatch', { connection });
    this.worker = new Worker('order-dispatch', async (job) => {
      if (!this.processor) throw new Error('Dispatch processor is not ready');
      await this.processor(String(job.data.orderId));
    }, { connection });
    this.worker.on('failed', (job, error) => this.logger.error(`Dispatch job failed for ${job?.id ?? 'unknown'}: ${error.message}`));
  }

  setProcessor(processor: (orderId: string) => Promise<void>): void { this.processor = processor; }

  async enqueue(orderId: string, delay = 0): Promise<void> {
    await this.queue.add('dispatch-ready-order', { orderId }, { ...(delay ? { jobId: `dispatch-${orderId}-${Date.now()}` } : { jobId: `dispatch-${orderId}` }), delay, attempts: 5, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 });
  }

  async onModuleDestroy(): Promise<void> { await Promise.all([this.worker.close(), this.queue.close()]); }
}
