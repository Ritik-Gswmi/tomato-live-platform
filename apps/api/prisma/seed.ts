import { PrismaClient, RiderAvailability } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const customerUser = await prisma.user.upsert({
    where: { email: 'customer@tomato.local' },
    update: {},
    create: {
      email: 'customer@tomato.local',
      passwordHash: 'local-seed-only-not-a-real-password-hash',
      role: 'CUSTOMER',
      customer: { create: { name: 'Local Customer', phone: '+910000000001' } },
    },
    include: { customer: true },
  });
  const restaurantUser = await prisma.user.upsert({
    where: { email: 'restaurant@tomato.local' },
    update: {},
    create: {
      email: 'restaurant@tomato.local',
      passwordHash: 'local-seed-only-not-a-real-password-hash',
      role: 'RESTAURANT',
      restaurant: {
        create: {
          name: 'Tomato Test Kitchen',
          address: '1 Local Market Road, Bengaluru',
          latitude: 12.9716,
          longitude: 77.5946,
        },
      },
    },
    include: { restaurant: true },
  });
  const riderUser = await prisma.user.upsert({
    where: { email: 'rider@tomato.local' },
    update: {},
    create: {
      email: 'rider@tomato.local',
      passwordHash: 'local-seed-only-not-a-real-password-hash',
      role: 'RIDER',
      rider: {
        create: {
          carryingCapacity: 3,
          availability: RiderAvailability.AVAILABLE,
        },
      },
    },
    include: { rider: true },
  });

  if (!customerUser.customer || !restaurantUser.restaurant || !riderUser.rider) {
    throw new Error('Seed profile relation missing for a local development user');
  }

  const order = await prisma.order.upsert({
    where: { id: 'a1000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'a1000000-0000-4000-8000-000000000001',
      idempotencyKey: 'seed-order-1',
      customerId: customerUser.customer.id,
      restaurantId: restaurantUser.restaurant.id,
      totalPaise: 45000,
      items: {
        create: [
          { itemName: 'Masala Dosa', quantity: 2, unitPricePaise: 18000 },
          { itemName: 'Filter Coffee', quantity: 1, unitPricePaise: 9000 },
        ],
      },
    },
  });

  await prisma.riderOffer.upsert({
    where: { orderId_riderId: { orderId: order.id, riderId: riderUser.rider.id } },
    update: {},
    create: {
      orderId: order.id,
      riderId: riderUser.rider.id,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
