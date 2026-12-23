import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RiderAvailability, UserRole } from '@prisma/client';
import { AuthUser } from '../auth/auth-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from './rider-location.store';

@Injectable()
export class RidersService {
  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore) {}

  async updateLocation(user: AuthUser, riderId: string, latitude: number, longitude: number) {
    if (user.role !== UserRole.RIDER) throw new ForbiddenException('Only riders can update rider locations');
    const rider = await this.prisma.rider.findUnique({ where: { id: riderId }, select: { id: true, userId: true } });
    if (!rider) throw new NotFoundException('Rider not found');
    if (rider.userId !== user.sub) throw new ForbiddenException('Riders can only update their own location');
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new BadRequestException('Invalid coordinates');
    await this.locations.update(riderId, latitude, longitude);
    return { riderId, latitude, longitude, lastSeen: new Date().toISOString() };
  }

  async findNearby(latitude: number, longitude: number, radiusKm = Number(process.env.RIDER_SEARCH_RADIUS_KM ?? 5), requiredCapacity = 1) {
    if (![latitude, longitude, radiusKm, requiredCapacity].every(Number.isFinite) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || radiusKm <= 0 || requiredCapacity <= 0) throw new BadRequestException('Invalid nearby rider search parameters');
    const nearby = await this.locations.nearby(latitude, longitude, radiusKm);
    if (!nearby.length) return [];
    const riders = await this.prisma.rider.findMany({ where: { id: { in: nearby.map(({ id }) => id) }, availability: RiderAvailability.AVAILABLE }, select: { id: true, carryingCapacity: true, activeAssignmentCount: true } });
    const byId = new Map(riders.filter((rider) => rider.carryingCapacity - rider.activeAssignmentCount >= requiredCapacity).map((rider) => [rider.id, rider]));
    return nearby.filter(({ id }) => byId.has(id)).map((location) => ({ ...location, ...byId.get(location.id) }));
  }
}
