import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue([UserRole.ADMIN]) } as unknown as Reflector;
  const guard = new RolesGuard(reflector);
  const makeContext = (role?: UserRole) => ({ switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }), getHandler: () => ({}), getClass: () => ({}) }) as ExecutionContext;
  it('allows a matching role', () => expect(guard.canActivate(makeContext(UserRole.ADMIN))).toBe(true));
  it('denies a non matching role', () => expect(() => guard.canActivate(makeContext(UserRole.CUSTOMER))).toThrow(ForbiddenException));
});
