import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RiderRedisModule } from '../riders/redis-client.provider';
import { RiderLocationStore } from '../riders/rider-location.store';
import { TrackingGateway } from './tracking.gateway';
import { TrackingService } from './tracking.service';

@Module({ imports: [AuthModule, PrismaModule, RiderRedisModule], providers: [TrackingGateway, TrackingService, RiderLocationStore], exports: [TrackingGateway, TrackingService] })
export class TrackingModule {}
