import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { HttpExceptionFilter } from '../common/http-exception.filter';

describe('Authentication HTTP integration', () => {
  let app: INestApplication;
  const records = new Map<string, { id: string; email: string; role: UserRole; passwordHash: string; createdAt: Date }>();
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) => {
        return [...records.values()].find((u) => u.email === where.email || u.id === where.id) ?? null;
      }),
      create: jest.fn(async ({ data }: { data: { email: string; passwordHash: string; role: UserRole; customer: { create: { name: string } } } }) => {
        const user = { id: 'integration-user', email: data.email, role: data.role, passwordHash: data.passwordHash, createdAt: new Date() };
        records.set(user.email, user);
        return { id: user.id, email: user.email, role: user.role };
      }),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'integration-secret-with-at-least-32-chars', signOptions: { expiresIn: '15m', issuer: 'tomato-live-api', audience: 'tomato-live-client' }, verifyOptions: { issuer: 'tomato-live-api', audience: 'tomato-live-client' } })],
      controllers: [AuthController], providers: [AuthService, JwtAuthGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (key: string) => key === 'JWT_SECRET' ? 'integration-secret-with-at-least-32-chars' : '15m' } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
  });

  afterAll(async () => { await app.close(); });

  it('registers, logs in, and validates access to the current-user endpoint', async () => {
    const base = await app.getUrl();
    const registration = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'HTTP@Example.com', password: 'strong-password-123', name: 'Asha' }) });
    expect(registration.status).toBe(201);
    const registered = await registration.json() as { accessToken: string; user: { role: string } };
    expect(registered.user.role).toBe(UserRole.CUSTOMER);

    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'http@example.com', password: 'strong-password-123' }) });
    expect(login.status).toBe(201);
    const loggedIn = await login.json() as { accessToken: string };
    const profile = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${loggedIn.accessToken}` } });
    expect(profile.status).toBe(200);
    expect(await profile.json()).toEqual(expect.objectContaining({ email: 'http@example.com', role: UserRole.CUSTOMER }));
    const denied = await fetch(`${base}/api/auth/me`);
    expect(denied.status).toBe(401);
  });

  it('rejects unknown DTO fields and invalid registrations', async () => {
    const response = await fetch(`${await app.getUrl()}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'bad', password: 'short', name: 'A', role: UserRole.ADMIN }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(expect.objectContaining({ statusCode: 400, path: '/api/auth/register' }));
  });
});
