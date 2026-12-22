import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const user = { id: 'user-1', email: 'a@example.com', role: UserRole.CUSTOMER, passwordHash: '$2b$12$hash' };
  const prisma = { user: { findUnique: jest.fn(), create: jest.fn() } };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed-token') };
  const config = { get: jest.fn((key: string) => key === 'JWT_SECRET' ? 'x'.repeat(40) : '15m') };
  let service: AuthService;
  beforeEach(() => { jest.clearAllMocks(); service = new AuthService(prisma as never, jwt as never, config as never); });

  it('registers a customer with a hashed password and token', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: user.id, email: user.email, role: user.role });
    const result = await service.register({ email: user.email, password: 'password123', name: 'Asha' });
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: UserRole.CUSTOMER, passwordHash: expect.stringMatching(/^\$2/) }) }));
    expect(result.accessToken).toBe('signed-token');
  });

  it('rejects duplicate registration', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: user.id });
    await expect(service.register({ email: user.email, password: 'password123', name: 'Asha' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects invalid credentials with a generic message', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    await expect(service.login({ email: user.email, password: 'wrong' })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
