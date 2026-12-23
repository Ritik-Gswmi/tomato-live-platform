import { Module } from '@nestjs/common';
import { RidersController } from './riders.controller';
import { RiderLocationStore } from './rider-location.store';
import { RidersService } from './riders.service';
import { RiderRedisModule } from './redis-client.provider';
import { AuthModule } from '../auth/auth.module';

@Module({ imports: [AuthModule, RiderRedisModule], controllers: [RidersController], providers: [RidersService, RiderLocationStore], exports: [RidersService, RiderLocationStore] })
export class RidersModule {}
