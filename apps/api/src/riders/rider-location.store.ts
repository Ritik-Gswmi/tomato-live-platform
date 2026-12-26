import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import Redis from 'ioredis';
import { RIDER_REDIS_CLIENT } from './redis-client.provider';

export const RIDER_GEO_KEY = 'riders:geo';
const LAST_SEEN_PREFIX = 'rider:last-seen:';

@Injectable()
export class RiderLocationStore {
  private readonly logger = new Logger(RiderLocationStore.name);

  constructor(@Inject(RIDER_REDIS_CLIENT) private readonly redis: Redis) {}

  async update(riderId: string, latitude: number, longitude: number, now = Date.now()): Promise<void> {
    try {
      const pipeline = this.redis.multi();
      pipeline.geoadd(RIDER_GEO_KEY, longitude, latitude, riderId);
      pipeline.set(`${LAST_SEEN_PREFIX}${riderId}`, String(now), 'EX', 60);
      const results = await pipeline.exec();
      if (!results || results.some(([error]) => error)) throw new Error('Redis location update failed');
    } catch (error) { this.logger.warn(`Could not save rider location: ${String(error)}`); throw new ServiceUnavailableException('Location service is temporarily unavailable'); }
  }

  async get(riderId: string): Promise<{ latitude: number; longitude: number } | null> {
    try {
      const seen = await this.redis.get(`${LAST_SEEN_PREFIX}${riderId}`);
      if (!seen) return null;
      const rows = await this.redis.call('GEOPOS', RIDER_GEO_KEY, riderId) as Array<[string, string] | null>;
      const coordinates = rows?.[0];
      return coordinates ? { longitude: Number(coordinates[0]), latitude: Number(coordinates[1]) } : null;
    } catch (error) { this.logger.warn(`Could not read rider location: ${String(error)}`); throw new ServiceUnavailableException('Location service is temporarily unavailable'); }
  }

  async freshRiderIds(riderIds: string[]): Promise<Set<string>> {
    const fresh = new Set<string>();
    try {
      for (let offset = 0; offset < riderIds.length; offset += 500) {
        const batch = riderIds.slice(offset, offset + 500);
        const seen = await this.redis.mget(...batch.map((id) => `${LAST_SEEN_PREFIX}${id}`));
        batch.forEach((id, index) => { if (seen[index]) fresh.add(id); });
      }
      return fresh;
    } catch (error) {
      this.logger.warn(`Could not check rider presence: ${String(error)}`);
      throw new ServiceUnavailableException('Location service is temporarily unavailable');
    }
  }

  async nearby(latitude: number, longitude: number, radiusKm: number): Promise<Array<{ id: string; distanceKm: number }>> {
    try {
      const rows = await this.redis.call('GEOSEARCH', RIDER_GEO_KEY, 'FROMLONLAT', longitude, latitude, 'BYRADIUS', radiusKm, 'km', 'WITHDIST') as string[][];
      if (!rows?.length) return [];
      const fresh = await this.redis.mget(...rows.map(([id]) => `${LAST_SEEN_PREFIX}${id}`));
      return rows.flatMap(([id, distance], index) => fresh[index] ? [{ id, distanceKm: Number(distance) }] : []);
    } catch (error) { this.logger.warn(`Could not search rider locations: ${String(error)}`); throw new ServiceUnavailableException('Location service is temporarily unavailable'); }
  }
}
