import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService) {
    const databaseUrl = config.getOrThrow<string>('DATABASE_URL');
    const poolLimit = new URL(databaseUrl).searchParams.get('connection_limit') ?? 'Prisma default';
    super({
      datasources: { db: { url: databaseUrl } },
      transactionOptions: { maxWait: 10_000, timeout: 30_000 },
    });
    this.logger.log(`PostgreSQL client pool limit: ${poolLimit}`);
  }

  async onModuleInit(): Promise<void> { await this.$connect(); }
  async onModuleDestroy(): Promise<void> { await this.$disconnect(); }
}
