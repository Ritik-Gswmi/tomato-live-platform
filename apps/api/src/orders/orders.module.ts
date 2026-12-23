import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { DispatchQueueService } from './dispatch-queue.service';

@Module({ controllers: [OrdersController], providers: [OrdersService, DispatchQueueService] })
export class OrdersModule {}
