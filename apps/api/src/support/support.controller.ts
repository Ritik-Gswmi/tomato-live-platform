import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AskSupportDto } from './support.dto';
import { SupportService } from './support.service';

@ApiTags('Support') @ApiBearerAuth() @UseGuards(JwtAuthGuard) @Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}
  @Post('ask') ask(@CurrentUser() user: AuthUser, @Body() dto: AskSupportDto) { return this.support.ask(user, dto.orderId, dto.question); }
  @Get('orders/:id/delay')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Classify an order delay from current order, assignment, location, and ETA data' })
  classifyForOps(@Param('id', ParseUUIDPipe) id: string) { return this.support.classifyForOps(id); }
}
