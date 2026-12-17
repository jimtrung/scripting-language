import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '../constants/env';

let socketInstance: Socket | null = null;

function resolveSocketConfig(): { url: string; path: string } {
  const base = (API_BASE_URL || '').trim().replace(/\/$/, '');
  if (base.startsWith('http://') || base.startsWith('https://')) {
    return { url: base, path: '/socket.io' };
  }
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  return {
    url: origin,
    path: base ? `${base}/socket.io` : '/socket.io',
  };
}

export function getMessagingSocket(): Socket {
  if (socketInstance) {
    return socketInstance;
  }

  const { url, path } = resolveSocketConfig();
  socketInstance = io(url, {
    path,
    withCredentials: true,
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
  });

  return socketInstance;
}

export function connectMessagingSocket(): Socket {
  const sock = getMessagingSocket();
  if (!sock.connected) {
    sock.connect();
  }
  return sock;
}

export function disconnectMessagingSocket(): void {
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
}
