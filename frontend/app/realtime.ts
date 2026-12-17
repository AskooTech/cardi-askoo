'use client';

import { io, type Socket } from 'socket.io-client';

let socket: Socket | undefined;
let subscribers = 0;

export function subscribeWorkspace(refresh: () => void, status?: (connected: boolean) => void) {
  socket ??= io({ path: '/realtime', addTrailingSlash: false, autoConnect: false, withCredentials: true, transports: ['websocket'] });
  const current = socket;
  subscribers++;
  const connected = () => { status?.(true); refresh(); };
  const disconnected = () => status?.(false);
  status?.(current.connected);
  current.on('disconnect', disconnected);
  current.on('connect_error', disconnected);
  current.on('workspace.changed', refresh);
  current.on('connect', connected);
  // Refresh after reconnect or returning to a hidden tab to recover missed events.
  const visible = () => { if (!document.hidden) { if (!current.connected) current.connect(); refresh(); } };
  document.addEventListener('visibilitychange', visible);
  current.connect();
  return () => {
    current.off('workspace.changed', refresh);
    current.off('connect', connected);
    current.off('disconnect', disconnected);
    current.off('connect_error', disconnected);
    document.removeEventListener('visibilitychange', visible);
    if (--subscribers === 0) { current.disconnect(); socket = undefined; }
  };
}
