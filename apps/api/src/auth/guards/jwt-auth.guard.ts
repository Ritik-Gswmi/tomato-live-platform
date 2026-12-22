import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { AuthUser } from '../auth-user.interface';
import { UserRole } from '@prisma/client';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('A valid bearer token is required');
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; email: string; role: UserRole }>(token);
      if (!payload.sub || !payload.email || !Object.values(UserRole).includes(payload.role)) throw new Error('Invalid claims');
      request.user = { sub: payload.sub, email: payload.email, role: payload.role };
      return true;
    } catch { throw new UnauthorizedException('Invalid or expired access token'); }
  }
}
