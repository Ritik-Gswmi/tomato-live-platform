import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { AuthModule } from '../auth/auth.module';
import { RidersModule } from '../riders/riders.module';

@Module({ imports: [AuthModule, RidersModule], controllers: [OrdersController], providers: [OrdersService] })
export class OrdersModule {}
