import { Injectable } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { AuthUser } from '../auth/auth-user.interface';
import { TrackingService } from '../orders/tracking.service';
import { LlmProvider, ToolDefinition } from './llm-provider';

const toolDefinitions: ToolDefinition[] = [
  { type: 'function', function: { name: 'get_order_details', description: 'Read current order status and restaurant details for this authorized customer order.', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: false } } },
  { type: 'function', function: { name: 'get_rider_location', description: 'Read the current assigned rider location when available.', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: false } } },
  { type: 'function', function: { name: 'get_order_eta', description: 'Read the current ETA calculated by application tracking services.', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: false } } },
  { type: 'function', function: { name: 'classify_delay_reason', description: 'Classify the likely operational delay category from real order and tracking facts.', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: false } } },
];
type SupportSnapshot = Awaited<ReturnType<TrackingService['supportSnapshot']>>;
type SupportFacts = {
  status: SupportSnapshot['status'];
  restaurant: SupportSnapshot['restaurant'];
  riderLocation: SupportSnapshot['location'];
  etaMinutes: SupportSnapshot['etaMinutes'];
};
type SupportClassificationSnapshot = {
  status: OrderStatus;
  riderId: string | null;
  location: SupportSnapshot['location'];
};

@Injectable()
export class SupportService {
  constructor(private readonly tracking: TrackingService, private readonly llm: LlmProvider) {}

  async ask(user: AuthUser, orderId: string, question: string) {
    // This ownership check happens before any model call, and every tool call reuses the same check.
    const snapshot = await this.tracking.supportSnapshot(user, orderId);
    const facts = this.facts(snapshot);
    let toolsCalled = 0;
    // Operations always receives a deterministic classification, even when the LLM is offline.
    let delayReason: string | null = this.classify(snapshot);
    try {
      const messages: unknown[] = [
        { role: 'system', content: 'You are Tomato order support. Use tools for every order fact. Never guess status, restaurant, rider, location, or ETA. If a tool says unavailable, say unavailable. Classify delays with classify_delay_reason. Return a concise helpful response.' },
        { role: 'user', content: `Order ${orderId}. Customer asks: ${question}` },
      ];
      for (let i = 0; i < 4; i++) {
        const turn = await this.llm.complete(messages, toolDefinitions, i === 0);
        if (!turn.tool_calls?.length) break;
        messages.push({ role: 'assistant', content: turn.content ?? null, tool_calls: turn.tool_calls });
        for (const call of turn.tool_calls) {
          const args = JSON.parse(call.function.arguments) as { orderId?: string };
          if (args.orderId !== orderId) throw new Error('Model requested a different order');
          const freshSnapshot = await this.tracking.supportSnapshot(user, orderId);
          const result = this.runTool(call.function.name, freshSnapshot);
          toolsCalled++;
          if (call.function.name === 'classify_delay_reason') delayReason = (result as { category: string }).category;
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
    } catch {
      // LLM is optional: the answer below is composed solely from application facts.
      toolsCalled = 0;
    }
    return { orderId, answer: this.deterministicAnswer(facts, question, delayReason), orderStatus: facts.status, restaurant: facts.restaurant, riderLocation: facts.riderLocation, etaMinutes: facts.etaMinutes, delayReason, llmUsed: toolsCalled > 0, toolCalls: toolsCalled };
  }

  async classifyForOps(orderId: string) {
    const snapshot = await this.tracking.operationalSnapshot(orderId);
    return {
      orderId: snapshot.orderId,
      status: snapshot.status,
      delayReason: this.classify(snapshot),
      riderLocation: snapshot.location,
      etaMinutes: snapshot.etaMinutes,
    };
  }

  private runTool(name: string, snapshot: SupportSnapshot): unknown {
    const facts = this.facts(snapshot);
    switch (name) {
      case 'get_order_details': return { orderId: snapshot.orderId, status: facts.status, restaurant: facts.restaurant };
      case 'get_rider_location': return { riderLocation: facts.riderLocation };
      case 'get_order_eta': return { etaMinutes: facts.etaMinutes };
      case 'classify_delay_reason': return { category: this.classify(snapshot), status: facts.status };
      default: throw new Error('Unknown support tool');
    }
  }
  private facts(s: SupportSnapshot): SupportFacts { return { status: s.status, restaurant: s.restaurant, riderLocation: s.location, etaMinutes: s.etaMinutes }; }
  private classify(s: SupportClassificationSnapshot): string {
    if (s.status === OrderStatus.DELIVERED || s.status === OrderStatus.CANCELLED) return 'no_active_delivery_delay';
    if (s.status === OrderStatus.PLACED || s.status === OrderStatus.ACCEPTED) return 'restaurant_preparation';
    if (s.status === OrderStatus.READY && !s.riderId) return 'rider_assignment';
    if (s.status === OrderStatus.PICKED_UP && !s.location) return 'rider_location_unavailable';
    if (s.status === OrderStatus.PICKED_UP) return 'in_transit';
    return 'insufficient_information';
  }
  private deterministicAnswer(f: SupportFacts, question: string, reason: string | null) {
    const pieces = [`Your order status is ${f.status}.`, `Restaurant: ${f.restaurant?.name ?? 'information unavailable'}.`];
    if (f.riderLocation) pieces.push(`The rider's latest location is ${f.riderLocation.latitude}, ${f.riderLocation.longitude}.`);
    else pieces.push('Rider location is currently unavailable.');
    if (f.etaMinutes !== null) pieces.push(`The current estimated arrival time is about ${f.etaMinutes} minutes.`);
    else pieces.push('An ETA is currently unavailable.');
    if (/late|delay|why/i.test(question)) pieces.push(`Operations delay category: ${reason ?? this.classify({ status: f.status, riderId: f.riderLocation ? 'assigned' : null, location: f.riderLocation })}.`);
    return pieces.join(' ');
  }
}
