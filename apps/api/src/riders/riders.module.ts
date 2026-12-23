import { Module } from '@nestjs/common';
import { RidersController } from './riders.controller';
import { RiderLocationStore } from './rider-location.store';
import { RidersService } from './riders.service';
import { RiderRedisModule } from './redis-client.provider';
import { AuthModule } from '../auth/auth.module';
import { DispatchService } from '../orders/dispatch.service';
import { DispatchQueueService } from '../orders/dispatch-queue.service';

@Module({ imports: [AuthModule, RiderRedisModule], controllers: [RidersController], providers: [RidersService, RiderLocationStore, DispatchService, DispatchQueueService], exports: [RidersService, RiderLocationStore, DispatchQueueService] })
export class RidersModule {}
