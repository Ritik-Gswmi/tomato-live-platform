import { Inject, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export const RIDER_REDIS_CLIENT = Symbol('RIDER_REDIS_CLIENT');

function describeRedisError(error: Error): string {
  const details = error as NodeJS.ErrnoException & { address?: string; port?: number };
  return [error.name, error.message, details.code, details.address, details.port]
    .filter((part) => part !== undefined && part !== '')
    .join(' ');
}

@Injectable()
class RiderRedisShutdown implements OnModuleDestroy {
  constructor(@Inject(RIDER_REDIS_CLIENT) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status === 'end') return;
    await this.redis.quit().catch(() => undefined);
  }
}

@Module({
  providers: [
    {
      provide: RIDER_REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Redis => {
        const logger = new Logger('RiderRedisClient');
        const host = config.get<string>('REDIS_HOST') ?? 'localhost';
        const port = config.get<string>('REDIS_PORT') ?? '6379';
        const redisUrl = config.get<string>('RIDER_REDIS_URL')
          ?? config.get<string>('REDIS_URL')
          ?? `redis://${host}:${port}`;
        // ioredis parses redis:// and rediss:// URLs; rediss enables TLS.
        const client = new Redis(redisUrl, { maxRetriesPerRequest: 3, enableOfflineQueue: false });
        client.on('error', (error: Error) => logger.warn(`Redis rider location connection error: ${describeRedisError(error)}`));
        return client;
      },
    },
    RiderRedisShutdown,
  ],
  exports: [RIDER_REDIS_CLIENT],
})
export class RiderRedisModule {}
