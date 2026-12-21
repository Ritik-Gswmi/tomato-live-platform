import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  getHealth(): { status: 'ok'; service: 'tomato-live-api' } {
    return { status: 'ok', service: 'tomato-live-api' };
  }
}
