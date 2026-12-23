import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TrackingModule } from '../orders/tracking.module';
import { OpenAiCompatibleProvider, LlmProvider } from './llm-provider';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({ imports: [AuthModule, TrackingModule], controllers: [SupportController], providers: [SupportService, OpenAiCompatibleProvider, { provide: LlmProvider, useExisting: OpenAiCompatibleProvider }] })
export class SupportModule {}
