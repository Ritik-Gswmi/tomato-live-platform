import { ForbiddenException } from '@nestjs/common';
import { OrderStatus, UserRole } from '@prisma/client';
import { SupportService } from './support.service';

describe('SupportService', () => {
  const snapshot = { orderId: 'order-1', status: OrderStatus.ACCEPTED, riderId: null, location: null, etaMinutes: null, restaurant: { id: 'rest-1', name: 'Tomato House', address: 'Main Road' } };
  const tracking = { supportSnapshot: jest.fn() } as any;
  const llm = { complete: jest.fn() } as any;
  const service = new SupportService(tracking, llm);
  const user = { sub: 'customer-1', email: 'c@example.com', role: UserRole.CUSTOMER };
  beforeEach(() => { jest.clearAllMocks(); tracking.supportSnapshot.mockResolvedValue(snapshot); });

  it('does not return a fabricated status from model text', async () => {
    llm.complete.mockResolvedValue({ content: 'Your order is DELIVERED and arriving in 2 minutes.' });
    const result = await service.ask(user, snapshot.orderId, 'Where is my order?');
    expect(result.orderStatus).toBe(OrderStatus.ACCEPTED);
    expect(result.answer).toContain('status is ACCEPTED');
    expect(result.answer).not.toContain('DELIVERED');
    expect(result.etaMinutes).toBeNull();
  });

  it('returns deterministic database-grounded facts when provider is unavailable', async () => {
    llm.complete.mockRejectedValue(new Error('offline'));
    const result = await service.ask(user, snapshot.orderId, 'Why is it late?');
    expect(result.llmUsed).toBe(false);
    expect(result.answer).toContain('Restaurant: Tomato House');
    expect(result.answer).toContain('ETA is currently unavailable');
    expect(result.delayReason).toBe('restaurant_preparation');
  });

  it('uses structured tool calls to classify delays', async () => {
    llm.complete.mockResolvedValueOnce({ tool_calls: [{ id: 'c1', function: { name: 'classify_delay_reason', arguments: JSON.stringify({ orderId: snapshot.orderId }) } }] }).mockResolvedValueOnce({ content: 'Working on it.' });
    const result = await service.ask(user, snapshot.orderId, 'Why is it late?');
    expect(result.delayReason).toBe('restaurant_preparation');
    expect(result.answer).toContain('restaurant_preparation');
    expect(result.llmUsed).toBe(true);
    expect(tracking.supportSnapshot).toHaveBeenCalledTimes(2);
    expect(llm.complete.mock.calls[0][2]).toBe(true);
  });

  it('checks ownership before invoking the model', async () => {
    tracking.supportSnapshot.mockRejectedValue(new ForbiddenException());
    await expect(service.ask(user, snapshot.orderId, 'Where is it?')).rejects.toBeInstanceOf(ForbiddenException);
    expect(llm.complete).not.toHaveBeenCalled();
  });
});
