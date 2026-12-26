import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RiderAvailability } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RiderLocationStore } from './rider-location.store';

const PRESENCE_SWEEP_MS = 5_000;

@Injectable()
export class RiderPresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RiderPresenceService.name);
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(private readonly prisma: PrismaService, private readonly locations: RiderLocationStore) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.sweep(); }, PRESENCE_SWEEP_MS);
    this.timer.unref?.();
    void this.sweep();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const riders = await this.prisma.rider.findMany({
        where: { availability: { in: [RiderAvailability.AVAILABLE, RiderAvailability.BUSY] } },
        select: { id: true },
      });
      if (!riders.length) return;
      const fresh = await this.locations.freshRiderIds(riders.map(({ id }) => id));
      const staleIds = riders.map(({ id }) => id).filter((id) => !fresh.has(id));
      if (staleIds.length) {
        await this.prisma.rider.updateMany({
          where: { id: { in: staleIds }, availability: { in: [RiderAvailability.AVAILABLE, RiderAvailability.BUSY] } },
          data: { availability: RiderAvailability.OFFLINE },
        });
      }
    } catch (error) {
      this.logger.warn(`Rider presence sweep failed: ${String(error)}`);
    } finally {
      this.sweeping = false;
    }
  }
}
