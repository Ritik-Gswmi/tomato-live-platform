import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { AuthUser } from '../auth-user.interface';
import { OWNER_PARAM_KEY } from '../decorators/owner-param.decorator';

@Injectable()
export class OwnershipGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const param = this.reflector.getAllAndOverride<string>(OWNER_PARAM_KEY, [context.getHandler(), context.getClass()]);
    if (!param) return true;
    const request = context.switchToHttp().getRequest<{ params: Record<string, string>; user?: AuthUser }>();
    if (request.user?.role !== UserRole.ADMIN && request.params[param] !== request.user?.sub) {
      throw new ForbiddenException('You may only access your own resources');
    }
    return true;
  }
}
