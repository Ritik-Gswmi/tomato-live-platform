import { ConflictException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OrdersService } from './orders.service';

describe('OrdersService idempotency', () => {
  const user = { sub: 'user-1', role: UserRole.CUSTOMER, email: 'customer@example.com' };
  const dto = {
    restaurantId: '10000000-0000-4000-8000-000000000001',
    items: [{ itemName: 'Soup', quantity: 2, unitPricePaise: 2500 }],
  };

  function service(existing: unknown) {
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'customer-1' }) },
      order: { findUnique: jest.fn().mockResolvedValue(existing) },
    };
    return new OrdersService(prisma, {} as any, {} as any, {} as any);
  }

  it('returns the original order when a repeated key has the same normalized request', async () => {
    const existing = {
      id: 'order-1', restaurantId: dto.restaurantId, deliveryLatitude: null, deliveryLongitude: null,
      items: [{ itemName: 'Soup', quantity: 2, unitPricePaise: 2500 }],
    };
    await expect(service(existing).create(user, 'request-key', dto)).resolves.toBe(existing);
  });

  it('rejects a repeated key when its request body differs', async () => {
    const existing = {
      id: 'order-1', restaurantId: dto.restaurantId, deliveryLatitude: null, deliveryLongitude: null,
      items: [{ itemName: 'Soup', quantity: 2, unitPricePaise: 2500 }],
    };
    const changed = { ...dto, items: [{ ...dto.items[0], quantity: 1 }] };
    await expect(service(existing).create(user, 'request-key', changed)).rejects.toBeInstanceOf(ConflictException);
  });
});
