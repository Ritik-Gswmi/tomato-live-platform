import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const request = { headers: { authorization: 'Bearer token' } } as { headers: { authorization: string }; user?: unknown };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext;
  it('validates token claims and attaches the authenticated user', async () => {
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1', email: 'a@example.com', role: UserRole.CUSTOMER }) };
    expect(await new JwtAuthGuard(jwt as never).canActivate(context)).toBe(true);
    expect(request.user).toEqual({ sub: 'u1', email: 'a@example.com', role: UserRole.CUSTOMER });
  });
  it('rejects missing bearer credentials', async () => {
    const missing = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) } as ExecutionContext;
    await expect(new JwtAuthGuard({ verifyAsync: jest.fn() } as never).canActivate(missing)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
