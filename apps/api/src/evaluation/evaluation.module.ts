import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RiderRedisModule } from '../riders/redis-client.provider';
import { RiderLocationStore } from '../riders/rider-location.store';
import { EvaluationController, EvaluationEnabledGuard } from './evaluation.controller';
import { EvaluationService } from './evaluation.service';

@Module({ imports: [AuthModule, PrismaModule, RiderRedisModule], controllers: [EvaluationController], providers: [EvaluationService, EvaluationEnabledGuard, RiderLocationStore] })
export class EvaluationModule {}
