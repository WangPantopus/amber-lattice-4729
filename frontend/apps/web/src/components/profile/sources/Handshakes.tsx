'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import * as api from '@pantopus/api';
import type { ProfileMet } from '@pantopus/api';
import { buildUserProfilePath } from '@pantopus/utils';
import ProfileAvatar from '@/components/profile/public/atoms/ProfileAvatar';
import { confirmStore } from '@/components/ui/confirm-store';
import { extractApiError } from '@/lib/auth-utils';
import Screen from './Screen';
import { HowLine, InkGlyph, LineText } from './ink';
import { card, overline } from './blocks';

// Handshakes on the web (SPEC phase 4, boards 19 and 21): the phones make them, camera to screen; the web shows them and
// lets either person undo one for 24 hours, or remove it after. Nothing here says where anyone lives or when in the day.

const button = 'min-h-[2.75rem] px-4 rounded-xl text-[0.9375rem] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]';

const firstWord = (name: string) => name.trim().split(/\s+/)[0] || name;

/** A face: the person's portrait, or their initials. */
export interface Face { name: string; portraitUrl: string | null; seed: string }

/** Undo (within 24 hours: no trace for either) or remove (after: it leaves both pages), after asking. */
async function takeBack(met: ProfileMet): Promise<'done' | 'kept' | string> {
  const first = firstWord(met.them.name);
  const yes = await confirmStore.open(met.can_undo
    ? { title: 'Undo this handshake?', description: `It goes from your page and ${first}'s, with no trace for either of you.`, confirmLabel: 'Undo', variant: 'destructive' }
    : { title: `Remove your handshake with ${first}?`, description: `It goes from your page and ${first}'s.`, confirmLabel: 'Remove', variant: 'destructive' });
  if (!yes) return 'kept';
  try {
    await api.profilePage.removeHandshake(met.id);
    return 'done';
  } catch (err) {
    // Already gone (the other person took it back first): the same as done.
    if ((err as { statusCode?: number } | null)?.statusCode === 404) return 'done';
    return extractApiError(err, 'That didn’t work. Try again.');
  }
}

/**
 * One handshake (board 19): the two faces, "You and Maria have met", the day and the city, what is kept, who sees it,
 * and Undo (24 hours) or Remove. `onChangeWho` opens the viewer's own share settings (only on their own page).
 */
export function MetSheet({ met, me, onClose, onRemoved, onChangeWho = null, onConnect = null }: {
  met: ProfileMet | null;
  me: Face | null;
  onClose: () => void;
  /** After an undo or a remove: the pages read themselves again. */
  onRemoved: (met: ProfileMet) => void;
  onChangeWho?: (() => void) | null;
  /** "Ask <name> to connect", when the viewer isn't connected to them (on their page). */
  onConnect?: (() => void) | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); setBusy(false); }, [met?.id]);
  const first = met ? firstWord(met.them.name) : '';
  const remove = async () => {
    if (!met) return;
    setBusy(true);
    setError('');
    const result = await takeBack(met);
    setBusy(false);
    if (result === 'done') onRemoved(met);
    else if (result !== 'kept') setError(result);
  };
  return (
    <Screen
      open={Boolean(met)}
      onClose={onClose}
      title="Handshake"
      close="close"
      z="z-[60]"
      footer={met ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex gap-2">
            <button type="button" onClick={() => void remove()} disabled={busy} className={`${button} flex-1 border border-app-strong bg-surface text-app hover-bg-app`}>
              {met.can_undo ? 'Undo' : 'Remove'}
            </button>
            <button type="button" onClick={onClose} className={`${button} flex-1 bg-primary-600 text-white hover:bg-primary-700`}>Done</button>
          </div>
          <p className="text-center text-xs leading-4 text-app-muted">
            {met.can_undo ? 'You can undo for 24 hours. Either of you can remove it later.' : `Removing it takes it off your page and ${first}'s.`}
          </p>
        </div>
      ) : null}
    >
      {met ? (
        <div className="px-5 pt-7 pb-5 flex flex-col gap-4 max-w-xl mx-auto w-full">
          <div className="flex flex-col items-center text-center gap-1.5">
            <div className="flex items-center" aria-hidden="true">
              {me ? (
                <span className="rounded-full p-1 bg-app ring-1 ring-[rgb(var(--app-border))]">
                  <ProfileAvatar name={me.name} seed={me.seed} photoUrl={me.portraitUrl} size={96} />
                </span>
              ) : null}
              <span className={`rounded-full p-1 bg-app ring-2 ring-[rgb(var(--app-text))] ${me ? '-ml-3' : ''}`}>
                <ProfileAvatar name={met.them.name} seed={met.them.user_id} photoUrl={met.them.portrait_url} size={96} />
              </span>
            </div>
            <h3 className="mt-3 text-[1.375rem] leading-7 font-bold tracking-[-0.01em] text-app [overflow-wrap:anywhere]">{met.text}</h3>
            <p className="text-[0.9375rem] leading-[1.3125rem] text-app-secondary">{met.detail}</p>
          </div>
          <section aria-label="What is kept" className={`${card} px-5 pt-4 pb-[1.125rem] flex flex-col gap-2.5`}>
            <h4 className={overline}>What is kept</h4>
            <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 items-start">
              <InkGlyph ink="seen" />
              <div className="min-w-0">
                <LineText ink="seen">{met.city ? 'That you met, the day and the city' : 'That you met, and the day'}</LineText>
                <HowLine>Seen · confirmed on both phones</HowLine>
              </div>
            </div>
            <p className="text-xs leading-4 text-app-muted">Never the address, the time of day, or who else was there.</p>
          </section>
          <section aria-label="Who sees it" className={`${card} overflow-hidden`}>
            <h4 className={`${overline} px-4 pt-3.5 pb-0.5`}>Who sees it</h4>
            <div className="divide-y divide-app">
              <div className="flex items-center gap-3 px-4 py-3 min-h-[3.25rem]">
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-5 font-semibold text-app">On your profile</p>
                  <p className="text-xs leading-4 text-app-muted">A count. People signed in see the names of those they know.</p>
                </div>
                {onChangeWho ? (
                  <button type="button" onClick={onChangeWho} className="shrink-0 min-h-[2.75rem] px-1 text-sm font-semibold text-app-link hover:underline">Change</button>
                ) : null}
              </div>
              <div className="px-4 py-3 min-h-[3.25rem]">
                <p className="text-sm leading-5 font-semibold text-app">On {first}&apos;s profile</p>
                <p className="text-xs leading-4 text-app-muted">{first}&apos;s choice</p>
              </div>
            </div>
          </section>
          {onConnect ? (
            <button type="button" onClick={onConnect} className={`${button} w-full border border-app-strong bg-surface text-app hover-bg-app`}>Ask {first} to connect</button>
          ) : null}
          {error ? <p role="alert" className="text-[0.8125rem] leading-[1.125rem] text-app-error">{error}</p> : null}
        </div>
      ) : null}
    </Screen>
  );
}

/** The owner's own list (the Met in person line's link, `handshakes`): everyone they met, newest first. */
export function HandshakesScreen({ open, onClose, me, onChanged, onChangeWho }: {
  open: boolean;
  onClose: () => void;
  me: Face;
  /** After an undo or a remove: the page reads itself again. */
  onChanged: () => void;
  onChangeWho: (() => void) | null;
}) {
  const [state, setState] = useState<'loading' | 'failed' | ProfileMet[]>('loading');
  const [opened, setOpened] = useState<ProfileMet | null>(null);
  const [status, setStatus] = useState('');
  const round = useRef(0);
  const load = useCallback((quiet = false) => {
    const mine = ++round.current;
    if (!quiet) setState('loading');
    api.profilePage.getMyHandshakes().then(
      (read) => { if (mine === round.current) setState((read?.handshakes || []).filter((m) => m?.id && m.them)); },
      () => { if (mine === round.current && !quiet) setState('failed'); },
    );
  }, []);
  useEffect(() => {
    setOpened(null);
    if (!open) return;
    setStatus('');
    load();
  }, [open, load]);

  let body;
  if (state === 'loading') {
    body = <div className="py-12 flex justify-center" role="status"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" aria-hidden="true" /><span className="sr-only">Loading</span></div>;
  } else if (state === 'failed') {
    body = (
      <div className="py-10 px-5 text-center">
        <p className="text-[0.9375rem] text-app-secondary">Couldn&apos;t load your handshakes. Check your connection and try again.</p>
        <button type="button" onClick={() => load()} className={`${button} mt-3 border border-app-strong text-app hover-bg-app`}>Try again</button>
      </div>
    );
  } else if (state.length === 0) {
    body = <p className="py-10 px-5 text-center text-[0.9375rem] text-app-secondary">No handshakes now. Shake hands from the Pantopus app on your phone.</p>;
  } else {
    body = (
      <ul className={`${card} m-4 overflow-hidden divide-y divide-app`}>
        {state.map((met) => (
          <li key={met.id} className="flex items-center">
            <Link href={buildUserProfilePath(met.them.username || met.them.user_id)} className="shrink-0 pl-4 py-3 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)]" aria-label={`${met.them.name}'s profile`}>
              <ProfileAvatar name={met.them.name} seed={met.them.user_id} photoUrl={met.them.portrait_url} size={44} />
            </Link>
            <button type="button" onClick={() => setOpened(met)} className="min-w-0 flex-1 flex items-center gap-3 px-3 py-3 min-h-[3.75rem] text-left hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--color-link)]">
              <span className="min-w-0 flex-1">
                <span className="block text-sm leading-5 font-semibold text-app [overflow-wrap:anywhere]">{met.them.name}</span>
                <span className="block text-xs leading-4 text-app-muted [overflow-wrap:anywhere]">{met.detail}</span>
              </span>
              {met.can_undo ? <span className="shrink-0 text-xs font-semibold text-app-secondary">Can undo</span> : null}
              <ChevronRight aria-hidden="true" className="w-[1.125rem] h-[1.125rem] shrink-0 text-app-muted" />
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <Screen open={open} onClose={onClose} title="Met in person">
        <p className="px-5 pt-4 text-[0.8125rem] leading-[1.125rem] text-app-secondary">
          Everyone you shook hands with. Undo one for 24 hours; after that, either of you can remove it.
        </p>
        <div className="sr-only" role="status" aria-live="polite">{status}</div>
        {body}
      </Screen>
      <MetSheet
        met={opened}
        me={me}
        onClose={() => setOpened(null)}
        onChangeWho={onChangeWho}
        onRemoved={(met) => {
          setOpened(null);
          setStatus(met.can_undo ? 'Undone.' : 'Removed.');
          setState((prev) => (Array.isArray(prev) ? prev.filter((m) => m.id !== met.id) : prev));
          load(true);
          onChanged();
          // Its row is gone: the focus goes to the first row left (or the list's screen), never the top of the page.
          window.setTimeout(() => {
            const screens = document.querySelectorAll<HTMLElement>('[data-profile-screen]');
            const top = screens[screens.length - 1];
            (top?.querySelector<HTMLElement>('li button') ?? top)?.focus();
          }, 300);
        }}
      />
    </>
  );
}

/** The viewer's handshake with this person (for "You and Maria have met" on Maria's page), read when asked. */
export async function findMetWith(personId: string): Promise<ProfileMet | null> {
  const read = await api.profilePage.getMyHandshakes();
  return (read?.handshakes || []).find((met) => met?.them?.user_id === personId) ?? null;
}
