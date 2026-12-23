import { Body, CanActivate, Controller, ExecutionContext, Injectable, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { CreateEvaluationActorsDto } from './evaluation.dto';
import { EvaluationService } from './evaluation.service';

@Injectable()
export class EvaluationEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  canActivate(_context: ExecutionContext): boolean { return this.config.get<string>('EVAL_ENDPOINTS_ENABLED')?.toLowerCase() === 'true'; }
}

@ApiTags('Evaluation') @UseGuards(EvaluationEnabledGuard) @Controller()
export class EvaluationController {
  constructor(private readonly evaluation: EvaluationService) {}
  @Post('eval/actors') createActors(@Body() dto: CreateEvaluationActorsDto) { return this.evaluation.createActors(dto); }
}
