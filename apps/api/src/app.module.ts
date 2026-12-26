import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { OrdersModule } from './orders/orders.module';
import { RidersModule } from './riders/riders.module';
import { PaymentsModule } from './payments/payments.module';
import { SupportModule } from './support/support.module';
import { EvaluationModule } from './evaluation/evaluation.module';
import { RootController } from './root.controller';

@Module({
  controllers: [RootController],
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        resolve(process.cwd(), 'apps/api/.env'),
        resolve(process.cwd(), '.env'),
        resolve(__dirname, '../.env'),
        resolve(__dirname, '../../.env'),
      ],
      validate: (env: Record<string, unknown>) => {
        const secret = String(env.JWT_SECRET ?? '');
        if (secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
        if (env.NODE_ENV === 'production' && /replace|change|example/i.test(secret)) {
          throw new Error('Set JWT_SECRET to a unique randomly generated production secret');
        }
        if (env.EVAL_ENDPOINTS_ENABLED !== undefined && !['true', 'false'].includes(String(env.EVAL_ENDPOINTS_ENABLED).toLowerCase())) {
          throw new Error('EVAL_ENDPOINTS_ENABLED must be true or false');
        }
        if (env.NODE_ENV === 'production' && String(env.EVAL_ENDPOINTS_ENABLED).toLowerCase() === 'true' && env.EVAL_ENDPOINTS_PRODUCTION_ACK !== 'true') {
          throw new Error('EVAL_ENDPOINTS_PRODUCTION_ACK=true is required to enable evaluation endpoints in production');
        }
        return env;
      },
    }),
    PrismaModule,
    AuthModule,
    OrdersModule,
    RidersModule,
    PaymentsModule,
    SupportModule,
    EvaluationModule,
    HealthModule,
  ],
})
export class AppModule {}
