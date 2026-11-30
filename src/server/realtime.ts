import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';

export interface RealtimeEvent {
  type: 'booking:updated' | 'tech:location' | 'notification:new' | 'sample:updated';
  payload: Record<string, unknown>;
  targetUserIds?: number[];
  targetRoles?: string[];
  bookingId?: number;
}

interface ConnectedClient {
  ws: WebSocket;
  userId?: number;
  role?: string;
  bookingId?: number;
}

const clients = new Set<ConnectedClient>();

export function initRealtimeServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (url.pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      // Ignore non-/ws upgrade requests so other handlers (e.g. Vite) are unaffected
    }
  });

  wss.on('connection', (ws) => {
    const client: ConnectedClient = { ws };
    clients.add(client);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'subscribe') {
          client.userId = typeof msg.userId === 'number' ? msg.userId : undefined;
          client.role = typeof msg.role === 'string' ? msg.role : undefined;
          client.bookingId = typeof msg.bookingId === 'number' ? msg.bookingId : undefined;
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      clients.delete(client);
    });
  });

  return wss;
}

export function broadcastEvent(event: RealtimeEvent) {
  const message = JSON.stringify({
    type: event.type,
    payload: event.payload,
    timestamp: new Date().toISOString(),
  });

  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;

    const matchesUser =
      event.targetUserIds &&
      client.userId !== undefined &&
      event.targetUserIds.includes(client.userId);
    const matchesRole =
      event.targetRoles &&
      client.role !== undefined &&
      event.targetRoles.includes(client.role);
    const matchesBooking =
      event.bookingId !== undefined &&
      client.bookingId !== undefined &&
      client.bookingId === event.bookingId;

    if (
      (!event.targetUserIds && !event.targetRoles && event.bookingId === undefined) ||
      matchesUser ||
      matchesRole ||
      matchesBooking
    ) {
      client.ws.send(message);
    }
  }
}
