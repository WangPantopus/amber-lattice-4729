'use client';

import {
  createContext,
  startTransition,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Socket, io as connectSocketIo } from 'socket.io-client';
import { clearAuthSession, getAuthToken, onTokenChange, refreshAuthSession } from '@pantopus/api';
import { API_BASE_URL } from '@pantopus/utils';
import { SESSION_ENDED_NOTICE_KEY, hardNavigate } from '@/lib/session-refresh';
import { ROOM_EVENTS, noteRoomEvent } from '@/lib/chatEcho';

// ── Context ──────────────────────────────────────────────────

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  connected: false,
});

/** Where Socket.IO should connect from the browser. */
function getSocketBaseUrl(): string {
  if (typeof window === 'undefined') return API_BASE_URL;
  const host = window.location.hostname;
  const isLocalDevHost =
    host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  // Local Next dev: rewrites do not reliably proxy WebSocket upgrades to an external
  // backend — connect straight to NEXT_PUBLIC_API_URL (same as before).
  // Production: same origin as the page so httpOnly `pantopus_access` is sent on the handshake.
  if (isLocalDevHost) {
    const backend = new URL(API_BASE_URL, window.location.origin);
    // Cookie sessions belong to a host, not a port. Keep a localhost browser's
    // cookie on localhost even when the configured loopback API uses 127.0.0.1
    // (and vice versa); REST already preserves that host through Next's proxy.
    if (['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname)) backend.hostname = host;
    return backend.origin;
  }
  return window.location.origin;
}

/**
 * The server revoked this browser's session (`auth:session_revoked`: signed out
 * from another device, Sign out everywhere, a password change, this device
 * removed) and dropped the socket. The frame is a hint: a refresh confirms it
 * (and the refused refresh clears the cookies the server no longer honors), so
 * the page leaves for sign-in now instead of on its next failed request.
 */
async function confirmRevokedSession(reason: unknown, reconnect: () => void): Promise<void> {
  const result = await refreshAuthSession({ trigger: 'session_revoked' });
  if (result.status === 'success') {
    reconnect();
    return;
  }
  // Unreachable, or this tab already signed out or switched accounts: the next request decides.
  if (result.status !== 'invalid') return;
  const kind = reason === 'password_change' || reason === 'password_reset' ? 'password' : 'revoked';
  try { window.sessionStorage.setItem(SESSION_ENDED_NOTICE_KEY, `${kind}:${Date.now()}`); } catch { /* sign-in still opens */ }
  await clearAuthSession();
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  hardNavigate(`/login?redirectTo=${encodeURIComponent(returnTo)}`);
}

// ── Provider ─────────────────────────────────────────────────

export function SocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [sessionRevision, setSessionRevision] = useState(0);
  const socketRef = useRef<Socket | null>(null);
  const socketTokenRef = useRef<string | null>(null);

  const syncToken = useCallback(() => {
    const next = getAuthToken();
    setAuthToken((prev) => (prev === next ? prev : next));
  }, []);

  const replaceSession = useCallback(() => {
    // Cookie-backed sessions can share the same '__session__' marker. Retire
    // the old socket immediately instead of waiting for a different token value.
    socketRef.current?.disconnect();
    socketRef.current = null;
    socketTokenRef.current = null;
    setSocket(null);
    setConnected(false);
    syncToken();
    setSessionRevision((revision) => revision + 1);
  }, [syncToken]);

  // Sync token on mount, tab visibility change, and cross-tab storage events
  useEffect(() => {
    syncToken(); // initial sync
    const unsubscribe = onTokenChange(replaceSession);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncToken();
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key?.includes('auth') || e.key?.includes('token') || e.key?.includes('session')) {
        replaceSession();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
    };
  }, [syncToken, replaceSession]);

  useEffect(() => {
    if (!authToken) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      socketTokenRef.current = null;
      setSocket(null);
      setConnected(false);
      return;
    }

    if (socketRef.current && socketTokenRef.current === authToken) {
      return;
    }

    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    // Socket.IO is fetched once the shell has rendered, not with the startup
    // scripts: the first screen reads over HTTP, and live updates follow.
    let retired = false;
    let opened: Socket | null = null;
    const open = (io: typeof connectSocketIo): Socket => {
      const baseUrl = getSocketBaseUrl();
      const nextSocket = io(baseUrl, {
        // Next redirects /socket.io/ to /socket.io before its rewrite runs, so
        // ask for /socket.io directly (the server accepts both).
        addTrailingSlash: false,
        auth: { token: authToken },
        // Our web address passes requests on but refuses an open connection, so on it requests come first: trying the
        // open one first cost a tenth of a second at every connect. Socket.IO still moves to one wherever it can.
        transports: window.location.origin === baseUrl ? ['polling', 'websocket'] : ['websocket', 'polling'],
        tryAllTransports: true,
        withCredentials: true, // Send cookies for httpOnly cookie auth fallback
        reconnectionAttempts: Infinity,
        // The first retry after a drop waits 0.25–0.75 s; connect_error below sets the later waits.
        reconnectionDelay: 500,
        reconnectionDelayMax: 1000,
      });

      // While the server has been unreachable only briefly (a restart or a deploy),
      // retry about once a second, so chat is live again within about a second of
      // it answering. As an outage lasts, wait a twentieth of its length so far.
      // Each wait is randomized (0.5–1.5×, at most 30 s) so clients spread out.
      let unreachableSince = 0;
      const nextRetryWait = () => {
        unreachableSince ||= Date.now();
        const wait = Math.min(20_000, Math.max(1_000, (Date.now() - unreachableSince) / 20));
        return Math.round(wait * (0.5 + Math.random()));
      };

      socketRef.current = nextSocket;
      socketTokenRef.current = authToken;
      // A transition: everything under this provider reads its value, and a change of it before the page's own scripts
      // arrive made React drop the page the server drew, for the spinner, and start it over (its open tab lost). As a
      // transition it waits for the page to take over first.
      startTransition(() => setSocket(nextSocket));

      nextSocket.on('connect', () => {
        unreachableSince = 0;
        if (socketRef.current !== nextSocket) return;
        console.log('[Socket] Connected:', nextSocket.id);
        startTransition(() => setConnected(true));
      });

      nextSocket.on('disconnect', (reason) => {
        if (socketRef.current !== nextSocket) return;
        console.log('[Socket] Disconnected:', reason);
        setConnected(false);
      });

      nextSocket.on('connect_error', (err) => {
        if (socketRef.current !== nextSocket) return;
        console.warn('[Socket] Connection retry:', err.message);
        setConnected(false);
        const wait = nextRetryWait();
        // socket.io schedules the next attempt right after this event.
        nextSocket.io.reconnectionDelayMax(wait);
        // Except when the server answered and refused: then it gives up for good. After a sleep longer than the access
        // cookie's hour, or while the server can't read its sessions, live updates used to stop until a reload.
        if (nextSocket.active) return;
        setTimeout(() => {
          if (retired || socketRef.current !== nextSocket || nextSocket.connected) return;
          // "Authentication unavailable" says nothing about this session. Anything else is the sign-in: renew it first.
          if (/unavailable/i.test(err.message)) { nextSocket.connect(); return; }
          void refreshAuthSession({ trigger: 'session_revoked' }).then((result) => {
            if (retired || socketRef.current !== nextSocket) return;
            // A sign-in that really ended is noticed by the page's next request, which leaves for sign-in.
            if (result.status !== 'invalid') nextSocket.connect();
          });
        }, wait);
      });

      for (const event of ROOM_EVENTS) nextSocket.on(event, (payload: unknown) => noteRoomEvent(event, payload));

      nextSocket.on('auth:session_revoked', (payload?: { reason?: string }) => {
        // A sign-out in this browser revokes its own session too; the tab that
        // signed out navigates and the other tabs retire on the storage event.
        if (socketRef.current !== nextSocket || payload?.reason === 'logout') return;
        void confirmRevokedSession(payload?.reason, replaceSession);
      });

      return nextSocket;
    };
    void import('socket.io-client').then(({ io }) => {
      if (!retired) opened = open(io);
    }, () => { /* the next session change or reload tries again */ });

    return () => {
      retired = true;
      opened?.disconnect();
      if (opened && socketRef.current === opened) {
        socketRef.current = null;
        socketTokenRef.current = null;
        setSocket(null);
      }
      socketRef.current = null;
      setConnected(false);
    };
  }, [authToken, sessionRevision, replaceSession]);

  // After a long outage socket.io may be waiting out a reconnect back-off of up
  // to 30 seconds. When the browser is online again or the tab returns to the
  // foreground, try at once (a manual reconnect also resets the back-off).
  useEffect(() => {
    if (!socket) return;
    const retryNow = () => {
      if (socket.connected || !navigator.onLine || document.visibilityState !== 'visible') return;
      socket.disconnect().connect();
    };
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', retryNow);
    return () => {
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', retryNow);
    };
  }, [socket]);

  // A token sync that leaves the socket as it was doesn't re-render every consumer (the whole app shell).
  const value = useMemo(() => ({ socket, connected }), [socket, connected]);

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
}

// ── Hooks ────────────────────────────────────────────────────

export function useSocket(): Socket | null {
  return useContext(SocketContext).socket;
}

export function useSocketConnected(): boolean {
  return useContext(SocketContext).connected;
}
