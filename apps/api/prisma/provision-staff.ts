import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function coordinate(name: string, minimum: number, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be between ${minimum} and ${maximum}`);
  }
  return value;
}

async function main() {
  const email = required('STAFF_EMAIL').toLowerCase();
  const password = required('STAFF_PASSWORD');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('STAFF_EMAIL must be a valid email address');
  const roleValue = required('STAFF_ROLE').toUpperCase();
  if (!Object.values(UserRole).includes(roleValue as UserRole) || roleValue === UserRole.CUSTOMER) {
    throw new Error('STAFF_ROLE must be RIDER, RESTAURANT, or ADMIN');
  }
  if (password.length < 12) throw new Error('STAFF_PASSWORD must contain at least 12 characters');
  const role = roleValue as UserRole;
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new Error('An account with STAFF_EMAIL already exists; no account was changed');

  const passwordHash = await bcrypt.hash(password, 12);
  const riderCapacity = Number(process.env.STAFF_RIDER_CAPACITY ?? 2);
  if (role === UserRole.RIDER && (!Number.isInteger(riderCapacity) || riderCapacity < 1 || riderCapacity > 20)) {
    throw new Error('STAFF_RIDER_CAPACITY must be an integer between 1 and 20');
  }
  const profile = role === UserRole.RIDER
    ? { rider: { create: { carryingCapacity: riderCapacity } } }
    : role === UserRole.RESTAURANT
      ? { restaurant: { create: {
        name: required('STAFF_NAME'),
        address: required('STAFF_ADDRESS'),
        latitude: coordinate('STAFF_LATITUDE', -90, 90),
        longitude: coordinate('STAFF_LONGITUDE', -180, 180),
      } } }
      : {};

  const user = await prisma.user.create({
    data: { email, passwordHash, role, ...profile },
    select: { id: true, email: true, role: true },
  });
  console.log(`Created ${user.role} account ${user.email} (${user.id}).`);
}

main()
  .catch((error: unknown) => {
    console.error(`Staff provisioning failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
