import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from '../riders/rider-location.store';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { EvaluationController, EvaluationEnabledGuard } from './evaluation.controller';
import { EvaluationService } from './evaluation.service';

describe('Evaluation HTTP integration', () => {
  let app: INestApplication;
  let enabled: boolean;
  const prisma = {
    user: { create: jest.fn(async ({ data }: { data: { role: string; rider?: unknown } }) => {
      const id = `user-${Math.random()}`;
      return { id, email: 'generated@example.invalid', role: data.role, rider: data.role === 'RIDER' ? { id: 'rider-id', carryingCapacity: 2 } : null, restaurant: data.role === 'RESTAURANT' ? { id: 'restaurant-id' } : null, customer: data.role === 'CUSTOMER' ? { id: 'customer-id' } : null };
    }) },
    rider: {
      findUnique: jest.fn(async () => ({ id: 'rider-id', userId: 'user-id' })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  } as unknown as PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'integration-secret-with-at-least-32-chars', signOptions: { issuer: 'tomato-live-api', audience: 'tomato-live-client' } })],
      controllers: [EvaluationController], providers: [EvaluationService, EvaluationEnabledGuard,
        { provide: ConfigService, useValue: { get: (key: string) => key === 'EVAL_ENDPOINTS_ENABLED' ? String(enabled) : 'integration-secret-with-at-least-32-chars' } },
        { provide: PrismaService, useValue: prisma },
        { provide: RiderLocationStore, useValue: { update: jest.fn(async () => undefined) } },
      ],
    }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter()); await app.listen(0);
  });
  afterAll(async () => { await app.close(); });

  it('keeps evaluation routes disabled by default', async () => {
    enabled = false;
    const response = await fetch(`${await app.getUrl()}/api/eval/actors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ riders: 1, restaurants: 1, customers: 1, near: { lat: 22.7196, lng: 75.8577 }, rider_capacity: 2 }) });
    expect(response.status).toBe(403);
  });

  it('creates the exact actor response shape and rejects invalid input', async () => {
    enabled = true;
    const response = await fetch(`${await app.getUrl()}/api/eval/actors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ riders: 1, restaurants: 1, customers: 1, near: { lat: 22.7196, lng: 75.8577 }, rider_capacity: 2 }) });
    expect(response.status).toBe(201);
    const body = await response.json() as { riders: Array<Record<string, unknown>>; restaurants: Array<Record<string, unknown>>; customers: Array<Record<string, unknown>> };
    expect(Object.keys(body).sort()).toEqual(['customers', 'restaurants', 'riders']);
    expect(Object.keys(body.riders[0]).sort()).toEqual(['capacity', 'id', 'token']);
    expect(Object.keys(body.restaurants[0]).sort()).toEqual(['id', 'token']);
    expect(Object.keys(body.customers[0]).sort()).toEqual(['id', 'token']);
    expect(body.riders[0]).toEqual({ id: 'rider-id', token: expect.any(String), capacity: 2 });
    expect(body.restaurants[0]).toEqual({ id: expect.any(String), token: expect.any(String) });
    expect(body.customers[0]).toEqual({ id: expect.any(String), token: expect.any(String) });
    expect(prisma.rider.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['rider-id'] }, availability: 'OFFLINE' },
      data: { availability: 'AVAILABLE' },
    });
    const bad = await fetch(`${await app.getUrl()}/api/eval/actors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ riders: 0, restaurants: 1, customers: 1, near: { lat: 100, lng: 75 }, rider_capacity: 2 }) });
    expect(bad.status).toBe(400);
  });

});
