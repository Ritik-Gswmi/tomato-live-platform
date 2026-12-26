import { ServiceUnavailableException } from '@nestjs/common';
import { RiderLocationStore, RIDER_GEO_KEY } from './rider-location.store';

describe('RiderLocationStore', () => {
  it('writes longitude/latitude to GEO and refreshes last seen with a 60 second expiry', async () => {
    const pipeline = { geoadd: jest.fn(), set: jest.fn(), exec: jest.fn().mockResolvedValue([[null, 1], [null, 'OK']]) };
    const redis = { multi: jest.fn().mockReturnValue(pipeline) } as any;
    const store = new RiderLocationStore(redis);
    await store.update('r-1', 12.97, 77.59, 1234);
    expect(pipeline.geoadd).toHaveBeenCalledWith(RIDER_GEO_KEY, 77.59, 12.97, 'r-1');
    expect(pipeline.set).toHaveBeenCalledWith('rider:last-seen:r-1', '1234', 'EX', 60);
    expect(pipeline.exec).toHaveBeenCalled();
  });

  it('returns nearby GEO results only while their last seen key exists', async () => {
    const redis = { call: jest.fn().mockResolvedValue([['r-1', '0.4'], ['r-2', '0.8']]), mget: jest.fn().mockResolvedValue(['1234', null]) } as any;
    const store = new RiderLocationStore(redis);
    await expect(store.nearby(12.97, 77.59, 5)).resolves.toEqual([{ id: 'r-1', distanceKm: 0.4 }]);
    expect(redis.call).toHaveBeenCalledWith('GEOSEARCH', RIDER_GEO_KEY, 'FROMLONLAT', 77.59, 12.97, 'BYRADIUS', 5, 'km', 'WITHDIST');
  });

  it('checks rider presence in Redis in bounded batches', async () => {
    const redis = { mget: jest.fn().mockResolvedValue(['seen', null, 'seen']) } as any;
    const store = new RiderLocationStore(redis);
    await expect(store.freshRiderIds(['r-1', 'r-2', 'r-3'])).resolves.toEqual(new Set(['r-1', 'r-3']));
    expect(redis.mget).toHaveBeenCalledWith('rider:last-seen:r-1', 'rider:last-seen:r-2', 'rider:last-seen:r-3');
  });

  it('reports a Redis outage as a service unavailable response', async () => {
    const pipeline = { geoadd: jest.fn(), set: jest.fn(), exec: jest.fn().mockRejectedValue(new Error('down')) };
    const store = new RiderLocationStore({ multi: () => pipeline } as any);
    await expect(store.update('r-1', 0, 0)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
