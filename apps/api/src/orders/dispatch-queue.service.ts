import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';

function describeRedisError(error: Error): string {
  const details = error as NodeJS.ErrnoException & { address?: string; port?: number };
  return [error.name, error.message, details.code, details.address, details.port]
    .filter((part) => part !== undefined && part !== '')
    .join(' ');
}

@Injectable()
export class DispatchQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DispatchQueueService.name);
  private readonly queue: Queue;
  private readonly worker: Worker;
  private processor?: (orderId: string) => Promise<void>;
  private readonly processorReady: Promise<void>;
  private resolveProcessorReady!: () => void;

  constructor() {
    this.processorReady = new Promise<void>((resolve) => {
      this.resolveProcessorReady = resolve;
    });
    const redisHost = process.env.REDIS_HOST ?? 'localhost';
    const redisPort = process.env.REDIS_PORT ?? '6379';
    const url = new URL(process.env.REDIS_QUEUE_URL ?? process.env.REDIS_URL ?? `redis://${redisHost}:${redisPort}`);
    const connection = { host: url.hostname, port: Number(url.port || 6379), ...(url.password ? { password: decodeURIComponent(url.password) } : {}), ...(url.username ? { username: decodeURIComponent(url.username) } : {}), ...(url.protocol === 'rediss:' ? { tls: {} } : {}) };
    this.queue = new Queue('order-dispatch', { connection });
    this.worker = new Worker('order-dispatch', async (job) => {
      await this.processorReady;
      await this.processor!(String(job.data.orderId));
    // The API pool is configured for 30 connections. Keep some connections free
    // for HTTP requests while allowing the queue to drain the dispatch burst.
    }, { connection, concurrency: Number(process.env.DISPATCH_WORKER_CONCURRENCY ?? 20) });
    this.queue.on('error', (error) => this.logger.error(`Dispatch queue Redis error: ${describeRedisError(error)}`));
    this.worker.on('error', (error) => this.logger.error(`Dispatch worker Redis error: ${describeRedisError(error)}`));
    this.worker.on('failed', (job, error) => {
      this.logger.error(
        `Dispatch job failed: jobId=${job?.id ?? 'unknown'}, ` +
        `orderId=${job?.data?.orderId ?? 'unknown'}, ` +
        `attemptsMade=${job?.attemptsMade ?? 0}: ${error.message}`,
        error.stack,
      );
    });
  }

  async onModuleInit(): Promise<void> {
    await this.worker.waitUntilReady();
    this.logger.log('Dispatch worker connected to Redis');
  }

  setProcessor(processor: (orderId: string) => Promise<void>): void {
    this.processor = processor;
    this.resolveProcessorReady();
    this.logger.log('Dispatch processor registered');
  }

  async enqueue(orderId: string, delay = 0): Promise<void> {
    await this.queue.add(
      'dispatch-ready-order',
      { orderId },
      {
        jobId: delay > 0
          ? `dispatch-${orderId}-${randomUUID()}`
          : `dispatch-${orderId}`,
        delay,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );
  }

  async onModuleDestroy(): Promise<void> { await Promise.all([this.worker.close(), this.queue.close()]); }
}
