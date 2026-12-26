import { Test } from '@nestjs/testing';
import { JwtModule } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { OrderStatus } from '@prisma/client';
import { EvaluationController } from './evaluation/evaluation.controller';
import { EvaluationService } from './evaluation/evaluation.service';
import { RidersController } from './riders/riders.controller';
import { RidersService } from './riders/riders.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { TrackingService } from './orders/tracking.service';

describe('public API contracts', () => {
  it('keeps the Swagger paths for the documented HTTP contracts and /docs definition', async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'contract-test-secret-with-32-chars' })],
      controllers: [EvaluationController, RidersController, PaymentsController, OrdersController],
      providers: [
        { provide: ConfigService, useValue: { get: () => 'true' } },
        { provide: EvaluationService, useValue: {} },
        { provide: RidersService, useValue: {} },
        { provide: PaymentsService, useValue: {} },
        { provide: OrdersService, useValue: {} },
      ],
    }).compile();
    const app = module.createNestApplication();
    app.setGlobalPrefix('api');
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Contract').setVersion('1').build());
    expect(doc.paths).toHaveProperty('/api/eval/actors.post');
    expect(doc.paths).toHaveProperty('/api/riders/{id}/offers.get');
    expect(doc.paths).toHaveProperty('/api/payments/webhook.post');
    expect(doc.paths).toHaveProperty('/api/orders/{id}/track.get');
    expect(doc.paths).toHaveProperty('/api/orders/{id}/cancel.post');
    await app.close();
  });

  it('preserves the rider offers response shape', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([
      { riderId: 'rider-1', userId: 'user-1', offerId: 'offer-1', orderId: 'order-1' },
    ]) };
    const service = new RidersService(prisma as any, {} as any, {} as any, {} as any, {} as any);
    await expect(service.listOffers({ sub: 'user-1', role: 'RIDER', email: 'r@example.com' } as any, 'rider-1'))
      .resolves.toEqual({ offers: [{ offer_id: 'offer-1', order_id: 'order-1' }] });
  });

  it('preserves the tracking snapshot response shape', async () => {
    const order = { id: 'order-1', status: OrderStatus.PICKED_UP, customer: { userId: 'customer-1' }, restaurant: { id: 'restaurant-1', name: 'Shop', address: 'Address' }, assignments: [{ riderId: 'rider-1' }], deliveryLatitude: 12.8, deliveryLongitude: 77.5 };
    const service = new TrackingService({ order: { findUnique: jest.fn().mockResolvedValue(order) } } as any, { get: jest.fn().mockResolvedValue({ latitude: 12.9, longitude: 77.6 }) } as any);
    await expect(service.snapshot({ sub: 'customer-1', role: 'CUSTOMER', email: 'c@example.com' }, 'order-1')).resolves.toEqual({
      orderId: 'order-1', status: OrderStatus.PICKED_UP, riderId: 'rider-1', location: { latitude: 12.9, longitude: 77.6 },
      etaMinutes: expect.any(Number), deliveryDestination: { latitude: 12.8, longitude: 77.5 }, restaurant: { id: 'restaurant-1', name: 'Shop', address: 'Address' },
    });
  });
});
