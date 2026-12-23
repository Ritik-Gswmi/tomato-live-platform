import { TrackingGateway } from './tracking.gateway';
import { orderRoom } from './tracking.service';
const id = '10000000-0000-4000-8000-000000000001';

describe('TrackingGateway', () => {
  it('does not join a room when tracking ownership fails', async () => {
    const tracking = { snapshot: jest.fn().mockRejectedValue({ getStatus: () => 403 }) } as any;
    const gateway = new TrackingGateway({} as any, tracking);
    const join = jest.fn();
    const result = await gateway.subscribe({ data: { user: { sub: 'other', role: 'CUSTOMER', email: 'x@example.com' } }, join } as any, { orderId: id });
    expect(result).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(join).not.toHaveBeenCalled();
  });

  it('adds only authorized customers to their order room and delivers room events', async () => {
    const tracking = { snapshot: jest.fn().mockResolvedValue({ orderId: id, status: 'PICKED_UP' }) } as any;
    const gateway = new TrackingGateway({} as any, tracking);
    const join = jest.fn();
    const result = await gateway.subscribe({ data: { user: { sub: 'customer-1', role: 'CUSTOMER', email: 'c@example.com' } }, join } as any, { orderId: id });
    expect(result).toMatchObject({ ok: true, orderId: id });
    expect(join).toHaveBeenCalledWith(orderRoom(id));
    const emit = jest.fn();
    (gateway as any).server = { to: jest.fn(() => ({ emit })) };
    gateway.emitOrderEvent(id, 'order:status', { status: 'DELIVERED' });
    expect((gateway as any).server.to).toHaveBeenCalledWith(orderRoom(id));
    expect(emit).toHaveBeenCalledWith('order:status', { status: 'DELIVERED' });
  });
});
