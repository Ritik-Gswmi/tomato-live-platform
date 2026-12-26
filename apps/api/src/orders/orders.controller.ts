import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';
import { CreateOrderDto, UpdateOrderStatusDto } from './dto/create-order.dto';
import { OrdersService } from './orders.service';

@ApiTags('Orders') @ApiBearerAuth() @UseGuards(JwtAuthGuard) @Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @Get(':id') get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.get(user, id); }
  @Get(':id/track') track(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.getTrackingSnapshot(user, id); }
  @Post() @ApiHeader({ name: 'Idempotency-Key', required: true }) @ApiOperation({ summary: 'Create an order (prices are supplied as integer paise and total is calculated server side)' })
  create(@CurrentUser() user: AuthUser, @Headers('idempotency-key') key: string | undefined, @Body() dto: CreateOrderDto) { return this.orders.create(user, key, dto); }
  @Post(':id/status') @ApiOperation({ summary: 'Advance order status through an authorized restaurant or rider action' })
  updateStatus(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderStatusDto) { return this.orders.updateStatus(user, id, dto.status); }
  @Post(':id/cancel') @ApiOperation({ summary: 'Cancel an unpaid order while it is still placed' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.cancel(user, id); }
}
