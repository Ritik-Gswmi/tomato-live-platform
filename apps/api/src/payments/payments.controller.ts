import { BadRequestException, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { PaymentsService } from './payments.service';

type RawBodyRequest = Request & { rawBody?: Buffer };

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  receive(@Headers('x-signature') signature: string | undefined, @Req() request: RawBodyRequest) {
    if (!request.rawBody) throw new BadRequestException('Raw request body is unavailable');
    return this.payments.handleWebhook(signature, request.rawBody);
  }
}
