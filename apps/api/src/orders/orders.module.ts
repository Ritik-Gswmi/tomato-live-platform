import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { AuthModule } from '../auth/auth.module';
import { RidersModule } from '../riders/riders.module';
import { TrackingModule } from './tracking.module';

@Module({ imports: [AuthModule, RidersModule, TrackingModule], controllers: [OrdersController], providers: [OrdersService] })
export class OrdersModule {}
