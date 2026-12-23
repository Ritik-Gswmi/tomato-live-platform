import { Inject, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export const RIDER_REDIS_CLIENT = Symbol('RIDER_REDIS_CLIENT');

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
        const redisUrl = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        // ioredis parses redis:// and rediss:// URLs; rediss enables TLS.
        const client = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
        client.on('error', (error: Error) => logger.warn(`Redis rider location connection error: ${error.message}`));
        return client;
      },
    },
    RiderRedisShutdown,
  ],
  exports: [RIDER_REDIS_CLIENT],
})
export class RiderRedisModule {}
