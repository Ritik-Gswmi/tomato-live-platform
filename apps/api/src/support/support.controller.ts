import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AskSupportDto } from './support.dto';
import { SupportService } from './support.service';

@ApiTags('Support') @ApiBearerAuth() @UseGuards(JwtAuthGuard) @Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}
  @Post('ask') ask(@CurrentUser() user: AuthUser, @Body() dto: AskSupportDto) { return this.support.ask(user, dto.orderId, dto.question); }
}
