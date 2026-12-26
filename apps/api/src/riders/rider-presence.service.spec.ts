import { RiderAvailability } from '@prisma/client';
import { RiderPresenceService } from './rider-presence.service';

describe('RiderPresenceService', () => {
  it('marks riders without a fresh Redis ping offline and leaves fresh riders alone', async () => {
    const prisma: any = {
      rider: {
        findMany: jest.fn().mockResolvedValue([{ id: 'stale-rider' }, { id: 'fresh-rider' }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const locations: any = { freshRiderIds: jest.fn().mockResolvedValue(new Set(['fresh-rider'])) };
    const service = new RiderPresenceService(prisma, locations);

    await service.sweep();

    expect(prisma.rider.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['stale-rider'] }, availability: { in: [RiderAvailability.AVAILABLE, RiderAvailability.BUSY] } },
      data: { availability: RiderAvailability.OFFLINE },
    });
  });

  it('skips overlapping sweeps', async () => {
    let finish!: (riders: Array<{ id: string }>) => void;
    const barrier = new Promise<Array<{ id: string }>>((resolve) => { finish = resolve; });
    const prisma: any = { rider: { findMany: jest.fn().mockReturnValue(barrier), updateMany: jest.fn() } };
    const locations: any = { freshRiderIds: jest.fn() };
    const service = new RiderPresenceService(prisma, locations);

    const first = service.sweep();
    await service.sweep();
    expect(prisma.rider.findMany).toHaveBeenCalledTimes(1);
    finish([]);
    await first;
  });
});
