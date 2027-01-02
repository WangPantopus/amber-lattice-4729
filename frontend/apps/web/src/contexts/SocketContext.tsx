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
import { accountDeletion, clearAuthSession, getAuthToken, onTokenChange, refreshAuthSession } from '@pantopus/api';
import { SESSION_ENDED_NOTICE_KEY, hardNavigate } from '@/lib/session-refresh';
import { ROOM_EVENTS, noteRoomEvent } from '@/lib/chatEcho';
import { directAddress, firstRoute, noteDirectFailed, requestLivePass, type LiveRoute } from '@/lib/liveConnection';

// ── Context ──────────────────────────────────────────────────

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  connected: false,
});

/** The direct way has this long to connect a page for the first time, and to come back after a drop. */
const DIRECT_FIRST_MS = 5_000;
const DIRECT_BACK_MS = 15_000;
/** Some networks let it open and cut it again: so many in a row that ended this soon, and it counts as closed. */
const DIRECT_CUT_SHORT_MS = 10_000;
const DIRECT_CUTS = 3;

/**
 * The server revoked this browser's session (`auth:session_revoked`: signed out
 * from another device, Sign out everywhere, a password change, this device
 * removed) and dropped the socket. The frame is a hint: a refresh confirms it
 * (and the refused refresh clears the cookies the server no longer honors), so
 * the page leaves for sign-in now instead of on its next failed request.
 */
async function confirmRevokedSession(reason: unknown, reconnect: () => void): Promise<void> {
  if (accountDeletion.pending) return;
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
  const routeRef = useRef<LiveRoute>('site');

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
    const route = firstRoute();
    // Asked for while Socket.IO is still being fetched. Every later connection asks for its own.
    let firstPass = route === 'direct' ? requestLivePass() : null;
    const open = (io: typeof connectSocketIo, route: LiveRoute): Socket => {
      const direct = route === 'direct';
      const nextSocket: Socket = io(direct ? directAddress()! : window.location.origin, {
        // Next redirects /socket.io/ to /socket.io before its rewrite runs, so
        // ask for /socket.io directly (the server accepts both).
        addTrailingSlash: false,
        // Direct, the pass is the sign-in. Through the site it is the httpOnly cookie, which the browser adds.
        auth: direct ? (send: (data: object) => void) => { void signInDirect(send); } : { token: authToken },
        // The site passes requests on but refuses an open connection, so on it requests come first: trying the open
        // one first cost a tenth of a second at every connect. Socket.IO still moves to one wherever it can.
        transports: direct ? ['websocket'] : ['polling', 'websocket'],
        tryAllTransports: true,
        withCredentials: !direct,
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

      const isCurrent = () => !retired && socketRef.current === nextSocket;

      // The direct way in may be closed (a network that blocks it, no pass to be had): this connection makes way for one
      // through the site, which is as good as it always was, only slower. It never ran, or has dropped, so nothing
      // arrives twice; what came meanwhile is read again when the new one connects, as after any drop.
      let connectedBefore = false;
      let connectedAt = 0;
      let cutShort = 0;
      let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
      const goThroughSite = () => {
        if (!isCurrent()) return;
        noteDirectFailed(true);
        nextSocket.disconnect();
        opened = open(io, 'site');
      };
      const giveUpIn = (ms: number) => {
        clearTimeout(giveUpTimer);
        if (!direct) return;
        giveUpTimer = setTimeout(() => {
          if (!isCurrent() || nextSocket.connected) return;
          // With no network at all, neither way works: wait for it.
          if (navigator.onLine) goThroughSite();
          else giveUpIn(DIRECT_FIRST_MS);
        }, ms);
      };

      // The server answered and refused, or there is no pass: Socket.IO doesn't try again by itself then. After a sleep
      // longer than the access cookie's hour, or while the server can't read its sessions, live updates used to stop
      // until a reload.
      const tryAgain = (wait: number, renewSignIn: boolean) => {
        // Not when something else has begun to connect meanwhile (`active`), such as the tab's return: one connection
        // must not sign in twice.
        const idle = () => isCurrent() && !nextSocket.active;
        setTimeout(() => {
          if (!idle()) return;
          if (!renewSignIn) { nextSocket.connect(); return; }
          // The answer to deleting the account says what became of this session.
          if (accountDeletion.pending) { tryAgain(wait, true); return; }
          void refreshAuthSession({ trigger: 'session_revoked' }).then((result) => {
            // A sign-in that really ended is noticed by the page's next request, which leaves for sign-in.
            if (idle() && result.status !== 'invalid') nextSocket.connect();
          });
        }, wait);
      };

      // Every connection presents a pass of its own.
      const signInDirect = async (send: (data: object) => void) => {
        if (!isCurrent()) { nextSocket.disconnect(); return; }
        const transport = nextSocket.io.engine;
        const asked = firstPass ?? requestLivePass();
        firstPass = null;
        const answer = await asked;
        // Dropped meanwhile: the next connection asks for its own.
        if (!isCurrent() || nextSocket.io.engine !== transport) return;
        if (typeof answer === 'object') { send(answer); return; }
        if (answer === 'none' && !connectedBefore) { goThroughSite(); return; }
        nextSocket.disconnect();
        tryAgain(nextRetryWait(), answer === 'signin');
      };
      let passesRefused = 0;

      routeRef.current = route;
      socketRef.current = nextSocket;
      socketTokenRef.current = authToken;
      giveUpIn(DIRECT_FIRST_MS);
      // A transition: everything under this provider reads its value, and a change of it before the page's own scripts
      // arrive made React drop the page the server drew, for the spinner, and start it over (its open tab lost). As a
      // transition it waits for the page to take over first.
      startTransition(() => setSocket(nextSocket));

      nextSocket.on('connect', () => {
        unreachableSince = 0;
        passesRefused = 0;
        connectedBefore = true;
        connectedAt = Date.now();
        clearTimeout(giveUpTimer);
        if (socketRef.current !== nextSocket) return;
        console.log('[Socket] Connected:', nextSocket.id);
        startTransition(() => setConnected(true));
      });

      nextSocket.on('disconnect', (reason) => {
        if (socketRef.current !== nextSocket) return;
        console.log('[Socket] Disconnected:', reason);
        setConnected(false);
        if (direct) {
          // Also heard for one that never got to sign in; the time it has to come back is running then already.
          // A drop with no network at all says nothing about this way in.
          const lasted = connectedAt && Date.now() - connectedAt >= DIRECT_CUT_SHORT_MS;
          cutShort = lasted || !navigator.onLine ? 0 : cutShort + 1;
          if (connectedAt) giveUpIn(DIRECT_BACK_MS);
          connectedAt = 0;
          if (cutShort >= DIRECT_CUTS) { goThroughSite(); return; }
        }
        // Through the site only because the direct way failed a while ago: a new connection starts with it again.
        // (The server itself disconnects only for the sign-in: auth:session_revoked below.)
        if (!direct && !reason.startsWith('io ') && firstRoute() === 'direct') replaceSession();
      });

      nextSocket.on('connect_error', (err) => {
        if (socketRef.current !== nextSocket) return;
        console.warn('[Socket] Connection retry:', err.message);
        setConnected(false);
        if (direct) {
          firstPass = null;
          // A pass counts only with the server process that made it: during a release, the other one refuses it.
          if (err.message === 'Live pass refused' && ++passesRefused <= 2) { tryAgain(0, false); return; }
          if (passesRefused > 2 || (nextSocket.active && !connectedBefore && navigator.onLine)) { goThroughSite(); return; }
        }
        const wait = nextRetryWait();
        // socket.io schedules the next attempt right after this event.
        nextSocket.io.reconnectionDelayMax(wait);
        // "Authentication unavailable" says nothing about this session. Any other refusal is the sign-in: renew it first.
        if (!nextSocket.active) tryAgain(wait, !/unavailable/i.test(err.message));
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
      if (!retired) opened = open(io, route);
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
    const isCurrent = () => socketRef.current === socket; // else another has taken its place and is on its way here
    const retryNow = () => {
      if (!isCurrent() || socket.connected || !navigator.onLine || document.visibilityState !== 'visible') return;
      socket.disconnect().connect();
    };
    const networkBack = () => {
      // It may be another network, where the direct way is open.
      noteDirectFailed(false);
      if (isCurrent() && !socket.connected && routeRef.current === 'site' && firstRoute() === 'direct') replaceSession();
      else retryNow();
    };
    window.addEventListener('online', networkBack);
    document.addEventListener('visibilitychange', retryNow);
    return () => {
      window.removeEventListener('online', networkBack);
      document.removeEventListener('visibilitychange', retryNow);
    };
  }, [socket, replaceSession]);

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
