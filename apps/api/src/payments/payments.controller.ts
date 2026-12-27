import { BadRequestException, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { PaymentsService } from './payments.service';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiOperation({ summary: 'Process a signed payment success webhook' })
  @ApiHeader({ name: 'X-Signature', required: true, description: 't=<unix-seconds>,v1=<hex HMAC-SHA256>' })
  @ApiBody({
    required: true,
    schema: {
      type: 'object',
      required: ['id', 'type', 'data'],
      properties: {
        id: { type: 'string', example: 'provider-event-123' },
        type: { type: 'string', enum: ['payment.succeeded'], example: 'payment.succeeded' },
        data: {
          type: 'object',
          required: ['order_id', 'amount'],
          properties: {
            order_id: { type: 'string', format: 'uuid' },
            amount: { type: 'integer', description: 'Amount in paise' },
          },
        },
      },
    },
  })
  receive(@Headers('x-signature') signature: string | undefined, @Req() request: RawBodyRequest) {
    if (!request.rawBody) throw new BadRequestException('Raw request body is unavailable');
    return this.payments.handleWebhook(signature, request.rawBody);
  }
}
