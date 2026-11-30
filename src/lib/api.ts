import { useEffect, useRef } from 'react';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || 'Unexpected server response' };
  }

  if (!res.ok) {
    const errMsg =
      (data as { error?: string } | null)?.error ||
      `Request failed (${res.status})`;
    throw new Error(errMsg);
  }

  return data as T;
}

export function useRealtimeSocket(params: {
  userId?: number;
  role?: string;
  bookingId?: number;
  onEvent: (event: { type: string; payload: Record<string, unknown> }) => void;
}) {
  const onEventRef = useRef(params.onEvent);
  onEventRef.current = params.onEvent;

  useEffect(() => {
    if (!params.userId && !params.bookingId) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onopen = () => {
        ws?.send(
          JSON.stringify({
            type: 'subscribe',
            userId: params.userId,
            role: params.role,
            bookingId: params.bookingId,
          })
        );
      };
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          onEventRef.current(parsed);
        } catch {
          // ignore malformed event
        }
      };
      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 3500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [params.userId, params.role, params.bookingId]);
}
