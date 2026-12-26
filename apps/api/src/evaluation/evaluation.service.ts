import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { RiderAvailability, UserRole } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from '../riders/rider-location.store';
import { CreateEvaluationActorsDto } from './evaluation.dto';

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await task(items[index], index);
    }
  }));
  return results;
}

@Injectable()
export class EvaluationService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService, private readonly config: ConfigService, private readonly locations: RiderLocationStore) {}

  async createActors(dto: CreateEvaluationActorsDto) {
    const actorConcurrency = 3;
    const riders = await mapWithConcurrency(Array.from({ length: dto.riders }, (_, i) => i), actorConcurrency, (i) => this.createActor(UserRole.RIDER, i, dto.rider_capacity));
    const restaurants = await mapWithConcurrency(Array.from({ length: dto.restaurants }, (_, i) => i), actorConcurrency, (i) => this.createActor(UserRole.RESTAURANT, i));
    const customers = await mapWithConcurrency(Array.from({ length: dto.customers }, (_, i) => i), actorConcurrency, (i) => this.createActor(UserRole.CUSTOMER, i));
    await Promise.all(riders.map((rider, i) => {
      // A small deterministic grid (roughly 100–500 m) around the evaluation center.
      const lat = dto.near.lat + ((i % 5) - 2) * 0.001;
      const lng = dto.near.lng + (Math.floor(i / 5) - 1) * 0.001;
      return this.locations.update(rider.id, lat, lng);
    }));
    if (riders.length) {
      await this.prisma.rider.updateMany({
        where: { id: { in: riders.map(({ id }) => id) }, availability: RiderAvailability.OFFLINE },
        data: { availability: RiderAvailability.AVAILABLE },
      });
    }
    return { riders, restaurants, customers };
  }

  private async createActor(role: UserRole, index: number, capacity?: number) {
    const email = `eval-${role.toLowerCase()}-${randomBytes(12).toString('hex')}@india-ai-open.invalid`;
    const user = await this.prisma.user.create({ data: { email, role, passwordHash: randomBytes(48).toString('hex'),
      ...(role === UserRole.RIDER ? { rider: { create: { carryingCapacity: capacity, availability: RiderAvailability.OFFLINE } } } : {}),
      ...(role === UserRole.RESTAURANT ? { restaurant: { create: { name: `Evaluation Restaurant ${index + 1}`, address: 'Indore, Madhya Pradesh', latitude: 22.7196, longitude: 75.8577 } } } : {}),
      ...(role === UserRole.CUSTOMER ? { customer: { create: { name: `Evaluation Customer ${index + 1}` } } } : {}),
    }, select: { id: true, email: true, role: true, rider: { select: { id: true, carryingCapacity: true } }, restaurant: { select: { id: true } }, customer: { select: { id: true } } } });
    const actorId = role === UserRole.RIDER ? user.rider?.id : role === UserRole.RESTAURANT ? user.restaurant?.id : user.customer?.id;
    if (!actorId) throw new ServiceUnavailableException('Could not create evaluation actor');
    const secret = this.config.get<string>('JWT_SECRET');
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email, role: user.role });
    return role === UserRole.RIDER ? { id: actorId, token, capacity: user.rider!.carryingCapacity } : { id: actorId, token };
  }
}
