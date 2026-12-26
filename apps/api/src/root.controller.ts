import { Controller, Get } from '@nestjs/common';

@Controller()
export class RootController {
  @Get()
  getRoot(): { message: string; docs: string } {
    return {
      message: 'Tomato Live API is running 🚀',
      docs: '/docs',
    };
  }
}
