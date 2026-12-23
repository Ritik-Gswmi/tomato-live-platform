import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { DispatchQueueService } from './dispatch-queue.service';
import { AuthModule } from '../auth/auth.module';

@Module({ imports: [AuthModule], controllers: [OrdersController], providers: [OrdersService, DispatchQueueService] })
export class OrdersModule {}
