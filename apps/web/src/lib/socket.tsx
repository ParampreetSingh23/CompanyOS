'use client';

import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientEvents, PresenceState, ServerEvents } from '@companyos/shared';
import { API_URL, getAccessToken, refreshSession } from './api';
import { useAuth } from './auth';

type AppSocket = Socket<ServerEvents, ClientEvents>;
const SocketContext = createContext<AppSocket | null>(null);

// ---- presence store (live updates for every avatar on screen) ---------------
const presence = new Map<string, PresenceState>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function setPresence(userId: string, state: PresenceState) {
  presence.set(userId, state);
  listeners.forEach((fn) => fn());
}

/** Live presence for a user. `initial` is the value the API returned with the user, used until an update arrives. */
export function usePresence(userId: string | undefined, initial?: PresenceState): PresenceState {
  return useSyncExternalStore(subscribe, () => (userId && presence.get(userId)) || initial || 'offline', () => initial ?? 'offline');
}

const AWAY_AFTER_MS = 5 * 60_000;

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { status, user } = useAuth();
  const ref = useRef<AppSocket | null>(null);
  // One socket for the lifetime of the tab; the token is read fresh on every (re)connect.
  ref.current ??= io(API_URL, { autoConnect: false, transports: ['websocket'], auth: (cb) => cb({ token: getAccessToken() }) });
  const socket = ref.current;

  useEffect(() => {
    if (status !== 'authenticated' || !user) return;
    const onPresence: ServerEvents['presence'] = (e) => setPresence(e.userId, e.state);
    // The handshake is rejected when the access token expired while offline: renew it and try again.
    const onConnectError = (err: Error) => {
      if (err.message === 'unauthorized') void refreshSession().then((ok) => ok && socket.connect());
    };
    const onConnect = () => setPresence(user.id, 'online');
    socket.on('presence', onPresence);
    socket.on('connect_error', onConnectError);
    socket.on('connect', onConnect);
    socket.connect();

    // Away after five minutes with the tab hidden; back online when it is visible again.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = () => {
      clearTimeout(timer);
      if (document.hidden) timer = setTimeout(() => socket.emit('presence:set', 'away'), AWAY_AFTER_MS);
      else socket.emit('presence:set', 'online');
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      socket.off('presence', onPresence);
      socket.off('connect_error', onConnectError);
      socket.off('connect', onConnect);
      socket.disconnect();
      presence.clear();
    };
  }, [status, user?.id, socket]); // eslint-disable-line react-hooks/exhaustive-deps

  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
}

export function useSocket(): AppSocket {
  const socket = useContext(SocketContext);
  if (!socket) throw new Error('useSocket must be used inside SocketProvider');
  return socket;
}

/** Subscribes to a server event for the lifetime of the component. The handler may change between renders. */
export function useSocketEvent<E extends keyof ServerEvents>(event: E, handler: ServerEvents[E]) {
  const socket = useSocket();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener = ((...args: unknown[]) => (latest.current as (...a: unknown[]) => void)(...args)) as ServerEvents[E];
    socket.on(event, listener as never);
    return () => { socket.off(event, listener as never); };
  }, [socket, event]);
}
