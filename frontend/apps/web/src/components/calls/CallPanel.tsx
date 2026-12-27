'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Headphones, Mic, MicOff, Phone, X } from 'lucide-react';
import { getInitials } from '@pantopus/ui-utils';
import { answerCall, chooseOutput, current, dismiss, hangUp, soundOutputs, subscribe, toggleMute, type CallView } from './callStore';

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Counts from when the sound came through; its own component, so only the digits redraw each second. */
function Length({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{clock((now - since) / 1000)}</span>;
}

function statusOf(view: CallView) {
  if (view.phase === 'over') return view.note;
  if (view.phase === 'incoming') return view.note ?? 'Incoming voice call';
  if (view.phase === 'calling') return view.ringing ? 'Ringing…' : 'Calling…';
  if (view.phase === 'connecting') return 'Connecting…';
  if (view.phase === 'reconnecting') return 'Reconnecting…';
  return view.since ? <Length since={view.since} /> : null;
}

const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600';

/** The handset put down, as on the phones. */
const HungUp = ({ className }: { className: string }) => <Phone className={`${className} rotate-[135deg]`} aria-hidden />;

function Outputs() {
  const [outputs, setOutputs] = useState<Awaited<ReturnType<typeof soundOutputs>>>([]);
  useEffect(() => {
    let on = true;
    const read = () => { void soundOutputs().then((found) => { if (on) setOutputs(found); }, () => {}); };
    read();
    navigator.mediaDevices?.addEventListener?.('devicechange', read);
    return () => { on = false; navigator.mediaDevices?.removeEventListener?.('devicechange', read); };
  }, []);
  if (outputs.length < 2) return null;
  return (
    <label className={`${ROUND} relative bg-app-surface-sunken text-app-text hover:bg-app-hover`} title="Speaker or headset">
      <Headphones className="h-5 w-5" aria-hidden />
      <select aria-label="Speaker or headset" data-testid="call-output" className="absolute inset-0 cursor-pointer opacity-0"
        value={outputs.find((output) => output.chosen)?.id ?? outputs[0].id}
        onChange={(event) => {
          const { value } = event.target;
          void chooseOutput(value).then(() => setOutputs((all) => all.map((output) => ({ ...output, chosen: output.id === value }))));
        }}>
        {outputs.map((output) => <option key={output.id} value={output.id}>{output.label}</option>)}
      </select>
    </label>
  );
}

const UNDER_HEADERS = '7.75rem';
/** The height the ringing panel needs, with a little air. */
const NEEDS = 170;

/**
 * Where the panel's top goes: under the page's headers, and always in the part of the page that is in sight. On a phone an open
 * keyboard covers the page's lower part and slides the rest up to the box being typed in, and the headers go with it.
 */
function placeInSight() {
  const sight = window.visualViewport;
  if (!sight) return UNDER_HEADERS;
  const top = Math.max(0, Math.round(sight.offsetTop));
  return `max(${top + 12}px, min(${UNDER_HEADERS}, ${top + Math.round(sight.height) - NEEDS + 12}px))`;
}

function watchSight(changed: () => void) {
  const sight = window.visualViewport;
  sight?.addEventListener('resize', changed);
  sight?.addEventListener('scroll', changed);
  return () => {
    sight?.removeEventListener('resize', changed);
    sight?.removeEventListener('scroll', changed);
  };
}

/** A phone on its side shows next to nothing of the page above its keyboard: the keyboard goes, and what was typed stays. */
function makeRoomToAnswer() {
  const sight = window.visualViewport;
  const box = document.activeElement;
  if (sight && sight.height * sight.scale < NEEDS && box instanceof HTMLElement) box.blur();
}

/** The call, over whatever page is open and under its headers: who it is, how it stands, and what can be done about it. */
export default function CallPanel() {
  const view = useSyncExternalStore(subscribe, current, () => null);
  const top = useSyncExternalStore(watchSight, placeInSight, () => UNDER_HEADERS);
  const rings = view?.phase === 'incoming';
  useEffect(() => { if (rings) makeRoomToAnswer(); }, [rings]);
  if (!view) return null;
  const { other, phase } = view;
  const live = phase === 'connecting' || phase === 'connected' || phase === 'reconnecting';
  return (
    <section aria-label={`Voice call with ${other.name}`} data-testid="call-panel" data-phase={phase}
      style={{ top }}
      className="fixed inset-x-3 z-[1000] rounded-2xl border border-app-border bg-app-surface p-4 text-app-text shadow-2xl sm:left-auto sm:right-6 sm:w-[22rem]">
      <div className="flex items-center gap-3">
        {other.photo_url
          // eslint-disable-next-line @next/next/no-img-element -- drawn outside the page's tree, where next/image has no config
          ? <img src={other.photo_url} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-full bg-app-surface-sunken object-cover" />
          : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white" aria-hidden>
              {getInitials(other.name)}
            </div>
          )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{other.name}</p>
          <p className="text-sm text-app-text-secondary" role={phase === 'connected' ? undefined : 'status'} data-testid="call-status">
            {phase === 'incoming' && <span className="sr-only">{other.name}: </span>}
            {statusOf(view)}
          </p>
        </div>
        {live && (
          <>
            <button type="button" onClick={toggleMute} aria-label={view.muted ? 'Unmute' : 'Mute'} title={view.muted ? 'Unmute' : 'Mute'}
              data-testid="call-mute" className={`${ROUND} ${view.muted ? 'bg-app-text text-app-surface' : 'bg-app-surface-sunken text-app-text hover:bg-app-hover'}`}>
              {view.muted ? <MicOff className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
            </button>
            <Outputs />
          </>
        )}
        {(live || phase === 'calling') && (
          <button type="button" onClick={() => void hangUp()} aria-label={live ? 'Hang up' : 'Cancel call'} title={live ? 'Hang up' : 'Cancel call'}
            data-testid="call-end" className={`${ROUND} bg-red-600 text-white hover:bg-red-700`}>
            <HungUp className="h-5 w-5" />
          </button>
        )}
        {phase === 'over' && view.stays && (
          <button type="button" onClick={dismiss} aria-label="Close" title="Close" data-testid="call-close"
            className={`${ROUND} text-app-text-secondary hover:bg-app-hover`}>
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>
      {phase === 'incoming' && (
        <div className="mt-4 flex gap-3">
          <button type="button" onClick={() => void hangUp()} data-testid="call-decline"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-700">
            <HungUp className="h-4 w-4" /> Decline
          </button>
          <button type="button" onClick={() => void answerCall()} disabled={view.busy} data-testid="call-answer"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
            <Phone className="h-4 w-4" aria-hidden /> {view.busy ? 'Answering…' : 'Answer'}
          </button>
        </div>
      )}
    </section>
  );
}
