import { OnGatewayConnection, SubscribeMessage, WebSocketGateway, WebSocketServer, ConnectedSocket, MessageBody } from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { UserRole } from '@prisma/client';
import { AuthUser } from '../auth/auth-user.interface';
import { orderRoom, TrackingService } from './tracking.service';

type TrackingSocket = Socket & { data: { user?: AuthUser } };

@WebSocketGateway({ namespace: '/tracking', cors: { origin: true, credentials: true } })
export class TrackingGateway implements OnGatewayConnection {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(TrackingGateway.name);
  constructor(private readonly jwt: JwtService, private readonly tracking: TrackingService) {}

  async handleConnection(client: TrackingSocket) {
    const authorization = client.handshake.headers.authorization;
    const token = typeof client.handshake.auth?.token === 'string' ? client.handshake.auth.token : (authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined);
    try {
      if (!token) throw new Error('Missing token');
      const payload = await this.jwt.verifyAsync<{ sub: string; email: string; role: UserRole }>(token);
      if (!payload.sub || !payload.email || !Object.values(UserRole).includes(payload.role)) throw new Error('Invalid claims');
      client.data.user = { sub: payload.sub, email: payload.email, role: payload.role };
    } catch {
      client.emit('tracking:error', { code: 'UNAUTHORIZED', message: 'A valid access token is required' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage('tracking:subscribe')
  async subscribe(@ConnectedSocket() client: TrackingSocket, @MessageBody() body: { orderId?: string }) {
    if (!client.data.user) return { ok: false, error: 'UNAUTHORIZED' };
    if (!body?.orderId || !/^[0-9a-f-]{36}$/i.test(body.orderId)) return { ok: false, error: 'INVALID_ORDER_ID' };
    try {
      const snapshot = await this.tracking.snapshot(client.data.user, body.orderId);
      await client.join(orderRoom(body.orderId));
      return { ok: true, ...snapshot };
    } catch (error) {
      const status = (error as { getStatus?: () => number }).getStatus?.();
      return { ok: false, error: status === 404 ? 'ORDER_NOT_FOUND' : 'FORBIDDEN' };
    }
  }

  @SubscribeMessage('tracking:unsubscribe')
  async unsubscribe(@ConnectedSocket() client: TrackingSocket, @MessageBody() body: { orderId?: string }) {
    if (body?.orderId) await client.leave(orderRoom(body.orderId));
    return { ok: true };
  }

  emitOrderEvent(orderId: string, event: string, payload: unknown) { this.server?.to(orderRoom(orderId)).emit(event, payload); }
}
