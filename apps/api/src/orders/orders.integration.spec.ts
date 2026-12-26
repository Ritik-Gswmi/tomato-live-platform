import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { OrderStatus, Prisma, UserRole } from '@prisma/client';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { DispatchQueueService } from './dispatch-queue.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { TrackingService } from './tracking.service';
import { TrackingGateway } from './tracking.gateway';

describe('Orders HTTP integration', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let status: OrderStatus = OrderStatus.PLACED;
  let enqueued: string[];
  const restaurant = { id: '10000000-0000-4000-8000-000000000001', userId: 'restaurant-user' };
  const riderAssignmentFindFirst = jest.fn<Promise<{ id: string } | null>, [{ where: { orderId: string; riderId: string; isActive: boolean } }]>(async () => ({ id: 'assignment-1' }));
  const orderUpdate = jest.fn(async ({ data }: { data: { status: OrderStatus } }) => {
    status = data.status;
    return { id: '10000000-0000-4000-8000-000000000002', status, items: [] };
  });
  const paymentUpdateMany = jest.fn(async () => ({ count: 1 }));
  const outboxInsert = jest.fn(async () => 1);
  const ownedOrder = jest.fn(async () => ({ id: '10000000-0000-4000-8000-000000000002', customerId: 'customer-1', status, restaurant, items: [] }));
  let prisma: PrismaService;
  prisma = {
    customer: { findUnique: jest.fn(async () => ({ id: 'customer-1' })) },
    restaurant: { findUnique: jest.fn(async () => restaurant) },
    order: {
      findUnique: jest.fn(async () => ({ id: '10000000-0000-4000-8000-000000000002', status, restaurant, items: [] })),
      findUniqueOrThrow: jest.fn(async () => ({ id: '10000000-0000-4000-8000-000000000002', status, items: [] })),
      create: jest.fn(async ({ data }: { data: { status: OrderStatus; totalPaise: number } }) => ({ id: '10000000-0000-4000-8000-000000000002', status: data.status, totalPaise: data.totalPaise, items: [] })),
      update: orderUpdate,
      updateMany: jest.fn(async ({ data }: { data: { status: OrderStatus } }) => { status = data.status; return { count: 1 }; }),
    },
    payment: { updateMany: paymentUpdateMany },
    $executeRaw: outboxInsert,
    rider: { findUnique: jest.fn(async () => ({ id: 'rider-1' })) },
    riderAssignment: { findFirst: riderAssignmentFindFirst },
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)),
  } as unknown as PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'integration-secret-with-at-least-32-chars' })],
      controllers: [OrdersController], providers: [OrdersService, JwtAuthGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: DispatchQueueService, useValue: { enqueue: jest.fn(async (id: string) => { enqueued.push(id); }) } },
        { provide: TrackingService, useValue: { ownedOrder, snapshot: jest.fn() } },
        { provide: TrackingGateway, useValue: { emitOrderEvent: jest.fn() } },
      ],
    }).compile();
    jwt = module.get(JwtService);
    app = module.createNestApplication(); app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter()); await app.listen(0);
  });
  beforeEach(() => { status = OrderStatus.PLACED; enqueued = []; jest.clearAllMocks(); });
  afterAll(async () => { await app.close(); });

  async function call(token: string, next: string) {
    return fetch(`${await app.getUrl()}/api/orders/10000000-0000-4000-8000-000000000002/status`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ status: next }) });
  }
  async function cancel(tokenValue: string) {
    return fetch(`${await app.getUrl()}/api/orders/10000000-0000-4000-8000-000000000002/cancel`, { method: 'POST', headers: { authorization: `Bearer ${tokenValue}` } });
  }
  function token(sub: string, role: UserRole) { return jwt.sign({ sub, email: `${role.toLowerCase()}@example.com`, role }); }

  it('rejects restaurant acceptance while the order is unpaid', async () => {
    const restaurantToken = token(restaurant.userId, UserRole.RESTAURANT);
    expect((await call(restaurantToken, OrderStatus.ACCEPTED)).status).toBe(403);
    expect(status).toBe(OrderStatus.PLACED);
    expect(enqueued).toEqual([]);
  });

  it('allows the restaurant to mark a paid accepted order ready, then enqueues dispatch', async () => {
    status = OrderStatus.ACCEPTED;
    const restaurantToken = token(restaurant.userId, UserRole.RESTAURANT);
    expect((await call(restaurantToken, OrderStatus.READY)).status).toBe(201);
    expect(outboxInsert).toHaveBeenCalledTimes(1);
    expect(enqueued).toEqual([]);
  });

  it('rejects illegal transitions, other restaurant owners, and unassigned riders', async () => {
    expect((await call(token(restaurant.userId, UserRole.RESTAURANT), OrderStatus.READY)).status).toBe(403);
    expect((await call(token('other-restaurant', UserRole.RESTAURANT), OrderStatus.READY)).status).toBe(403);
    status = OrderStatus.READY;
    riderAssignmentFindFirst.mockResolvedValueOnce(null);
    expect((await call(token('rider-user', UserRole.RIDER), OrderStatus.PICKED_UP)).status).toBe(403);
  });

  it('rejects invalid status values', async () => {
    expect((await call(token(restaurant.userId, UserRole.RESTAURANT), 'BOGUS')).status).toBe(400);
  });

  it('rejects a status update when the order changed concurrently', async () => {
    status = OrderStatus.ACCEPTED;
    orderUpdate.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Record to update not found.', {
      code: 'P2025',
      clientVersion: 'test',
    }));
    const response = await call(token(restaurant.userId, UserRole.RESTAURANT), OrderStatus.READY);
    expect(response.status).toBe(409);
    expect(enqueued).toEqual([]);
  });

  it('lets the owning customer cancel an unpaid placed order', async () => {
    const response = await cancel(token('customer-user', UserRole.CUSTOMER));
    expect(response.status).toBe(201);
    expect(status).toBe(OrderStatus.CANCELLED);
  });

  it('does not let non-customers cancel orders', async () => {
    const response = await cancel(token(restaurant.userId, UserRole.RESTAURANT));
    expect(response.status).toBe(403);
  });

  it('rejects cancellation after the order has left PLACED', async () => {
    status = OrderStatus.ACCEPTED;
    const response = await cancel(token('customer-user', UserRole.CUSTOMER));
    expect(response.status).toBe(409);
  });

  it('rejects cancellation when payment is no longer pending', async () => {
    paymentUpdateMany.mockResolvedValueOnce({ count: 0 });
    const response = await cancel(token('customer-user', UserRole.CUSTOMER));
    expect(response.status).toBe(409);
    expect(status).toBe(OrderStatus.PLACED);
  });
});
