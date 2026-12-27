'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight, Copy, Eye, IdCard, Printer, QrCode, Send } from 'lucide-react';
import * as api from '@pantopus/api';
import type { ProfilePartSetting, ProfileRings, ProfileShare, ProfileSharePart } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import QRCode from '@/components/ui/QRCode';
import ProfileAvatar from '@/components/profile/public/atoms/ProfileAvatar';
import { extractApiError } from '@/lib/auth-utils';
import { AvatarRing } from './RingArt';
import { card, overline } from './blocks';
import { GROUPS } from './parts';
import LinksSection from './LinksSection';
import WhoSeesWhat, { REACH_WORD, choicesOf, reachOf } from './WhoSeesWhat';

const linkLabel = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

/** A switch: on means anyone with the link sees the part. */
function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative shrink-0 w-11 h-[26px] rounded-full transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)] ${on ? 'bg-[var(--color-link)]' : 'bg-[rgb(var(--app-border-strong))]'}`}
    >
      {/* A 44 px target around the switch. */}
      <span aria-hidden="true" className="absolute -inset-y-[9px] inset-x-0" />
      <span aria-hidden="true" className={`absolute top-[3px] w-5 h-5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-[left] ${on ? 'left-[21px]' : 'left-[3px]'}`} />
    </button>
  );
}

function Row({ label, detail, control }: { label: string; detail?: ReactNode; control?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 min-h-[3.25rem]">
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-5 font-semibold text-app">{label}</p>
        {detail ? <p className="text-xs leading-4 text-app-muted">{detail}</p> : null}
      </div>
      {control}
    </div>
  );
}

export interface ShareSheetProps {
  open: boolean;
  onClose: () => void;
  /** The owner's name, portrait and rings, for the link card. */
  name: string;
  seed: string;
  photoUrl?: string | null;
  rings: ProfileRings;
  /** "See it as a visitor": the page exactly as a signed-out visitor gets it. */
  onSeeAsVisitor: () => void;
  /** "Save as PDF": the visitor's page, printed. */
  onSaveAsPdf: () => void;
  /** Saved parts change what visitors get: the page reads itself again. */
  onSaved?: (share: ProfileShare) => void;
  /** "Your card" (board 17): the printable card's page, `/<username>?card=1`; absent on the card's own page. */
  cardHref?: string | null;
  /** Board 15's "See your profile as": Preview as at a distance (`world`, `nearby`…) or as a connection. */
  onPreviewAs?: ((audience: string) => void) | null;
}

/**
 * Share your profile (board 21): the main link, and which parts it shows. A part switched off simply isn't on the page
 * a visitor gets: nothing says it exists. On is "anyone with the link"; off keeps the part to people signed in.
 */
export default function ShareSheet({ open, onClose, name, seed, photoUrl, rings, onSeeAsVisitor, onSaveAsPdf, onSaved, cardHref = null, onPreviewAs = null }: ShareSheetProps) {
  const [share, setShare] = useState<ProfileShare | null>(null);
  // The Work row's "<n> of your <m> pieces" (phase 2): the share's own count, else the owner's pieces read.
  const [myCounts, setMyCounts] = useState<{ shown: number; total: number } | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [saving, setSaving] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [codeOpen, setCodeOpen] = useState(false);
  const [canSend, setCanSend] = useState(false);
  // What "off" returns a part to: a part kept to connections, or to a distance, stays there when it is switched off again.
  const offSetting = useRef<Record<string, ProfilePartSetting>>({});
  // Who sees what (board 15): open, and picks waiting to be saved together (arrow keys along a track save once).
  const [whoOpen, setWhoOpen] = useState(false);
  const pendingReach = useRef<Record<string, ProfilePartSetting>>({});
  const reachTimer = useRef<number | null>(null);
  const round = useRef(0);
  // What the server last answered, and which save was started last. A failed save goes back to the server's answer:
  // the screen as it was before the last pick already held the earlier picks of the same save as if they were saved.
  const confirmed = useRef<ProfileShare | null>(null);
  const saveRound = useRef(0);
  // An answer with the picks still waiting to be saved laid over it, so a pick made meanwhile doesn't jump back.
  const withWaiting = (answer: ProfileShare): ProfileShare => {
    const waiting = pendingReach.current;
    return Object.keys(waiting).length
      ? { ...answer, parts: answer.parts.map((p) => (waiting[p.key] ? { ...p, setting: waiting[p.key] } : p)) }
      : answer;
  };

  useEffect(() => {
    setCanSend(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  const load = async () => {
    const mine = ++round.current;
    setLoadState('loading');
    try {
      const next = await api.profilePage.getShare();
      if (mine !== round.current) return;
      for (const part of next.parts || []) if (part.setting !== 'anyone') offSetting.current[part.key] = part.setting as ProfilePartSetting;
      confirmed.current = next;
      setShare(next);
      setLoadState('ready');
      if (!next.work_pieces) {
        Promise.resolve().then(() => api.profilePage.getMyPieces()).then(
          (pieces) => { if (pieces?.counts && round.current === mine) setMyCounts({ shown: pieces.counts.shown_on_link, total: pieces.counts.total }); },
          () => {},
        );
      }
    } catch {
      if (mine === round.current) setLoadState('failed');
    }
  };

  useEffect(() => {
    if (!open) return;
    setStatus('');
    setError('');
    void load();
  }, [open]);

  const save = async (key: string, body: Parameters<typeof api.profilePage.saveShare>[0], optimistic: ProfileShare) => {
    const before = share;
    const mine = ++saveRound.current;
    setShare(optimistic);
    setSaving(key);
    setStatus('');
    setError('');
    try {
      const saved = await api.profilePage.saveShare(body);
      confirmed.current = saved;
      // A save started after this one shows its own picks until its own answer comes.
      if (mine === saveRound.current) setShare(withWaiting(saved));
      setStatus('Saved.');
      onSaved?.(saved);
    } catch (err) {
      if (mine === saveRound.current) setShare(confirmed.current ? withWaiting(confirmed.current) : before);
      setError(extractApiError(err, "Your change wasn't saved. Try again."));
    } finally {
      setSaving(null);
    }
  };

  const setPart = (part: ProfileSharePart, on: boolean) => {
    if (!share) return;
    const setting: ProfilePartSetting = on ? 'anyone' : offSetting.current[part.key] ?? 'members';
    const parts = share.parts.map((p) => (p.key === part.key ? { ...p, setting } : p));
    void save(part.key, { parts: { [part.key]: setting } as Record<string, ProfilePartSetting> }, { ...share, parts });
  };

  // A stop picked on a track (board 15): shown at once, saved a moment later with any other picks made meanwhile.
  const setReach = (part: ProfileSharePart, setting: ProfilePartSetting) => {
    if (!share) return;
    if (setting !== 'anyone') offSetting.current[part.key] = setting;
    pendingReach.current = { ...pendingReach.current, [part.key]: setting };
    setShare((prev) => (prev ? { ...prev, parts: prev.parts.map((p) => (p.key === part.key ? { ...p, setting } : p)) } : prev));
    setStatus('');
    if (reachTimer.current) window.clearTimeout(reachTimer.current);
    reachTimer.current = window.setTimeout(() => {
      reachTimer.current = null;
      const parts = pendingReach.current;
      pendingReach.current = {};
      void save('reach', { parts }, { ...share, parts: share.parts.map((p) => (parts[p.key] ? { ...p, setting: parts[p.key] } : p)) });
    }, 450);
  };

  const setListed = (on: boolean) => {
    if (!share) return;
    void save('search_engines', { search_engines: on }, { ...share, search_engines: on });
  };

  // "Let people name me on their work" (p2.5): only while the server's credits are on (`ties_enabled` is sent).
  const setTies = (on: boolean) => {
    if (!share) return;
    void save('ties_enabled', { ties_enabled: on }, { ...share, ties_enabled: on });
  };

  // "Let people write lines about me" (P3.2): only while the server sends `known_for_enabled`.
  const setKnownFor = (on: boolean) => {
    if (!share) return;
    void save('known_for_enabled', { known_for_enabled: on }, { ...share, known_for_enabled: on });
  };

  // "Let people leave me a card" (P3.3): only while the server sends `cards_enabled`.
  const setCards = (on: boolean) => {
    if (!share) return;
    void save('cards_enabled', { cards_enabled: on }, { ...share, cards_enabled: on });
  };

  // "Let people shake hands with me" (P4.5): only while the server sends `handshakes_enabled`.
  const setHandshakes = (on: boolean) => {
    if (!share) return;
    void save('handshakes_enabled', { handshakes_enabled: on }, { ...share, handshakes_enabled: on });
  };

  // "Let people ask about my record" (P5.3): only while the server sends `ask_enabled`.
  const setAsk = (on: boolean) => {
    if (!share) return;
    void save('ask_enabled', { ask_enabled: on }, { ...share, ask_enabled: on });
  };

  const url = share?.url || '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Link copied.');
    } catch {
      setError('Couldn’t copy the link. Select it and copy it yourself.');
    }
  };
  const send = async () => {
    try {
      await navigator.share({ title: `${name} on Pantopus`, url });
    } catch {
      // Dismissed: nothing to say.
    }
  };

  const byKey = new Map((share?.parts || []).map((p) => [p.key, p]));
  const workCount = share?.work_pieces ?? myCounts;
  const cityLimit = share?.city_limit;

  let body: ReactNode;
  if (loadState === 'loading' && !share) {
    body = <div className="py-12 flex justify-center" role="status"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" aria-hidden="true" /><span className="sr-only">Loading</span></div>;
  } else if (loadState === 'failed' && !share) {
    body = (
      <div className="py-10 text-center">
        <p className="text-[0.9375rem] text-app-secondary">Couldn&apos;t load your link. Check your connection and try again.</p>
        <button type="button" onClick={() => void load()} className="mt-3 min-h-[2.75rem] px-4 rounded-xl border border-app-strong text-[0.9375rem] font-semibold text-app hover-bg-app">Try again</button>
      </div>
    );
  } else if (share) {
    body = (
      <div className="flex flex-col gap-3">
        <div className={`${card} p-4 flex flex-col gap-3`}>
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <AvatarRing rings={rings}><ProfileAvatar name={name} seed={seed} photoUrl={photoUrl} size={40} /></AvatarRing>
            <div className="min-w-[10rem] flex-1">
              <p className="text-[0.9375rem] leading-[1.3125rem] font-semibold text-app [overflow-wrap:anywhere]">{linkLabel(url)}</p>
              <p className="text-xs leading-4 text-app-muted">Anyone with this link can open it. No account needed.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 [&>button]:flex-1 [&>button]:basis-auto [&>button]:whitespace-nowrap [&_svg]:shrink-0">
            <button type="button" onClick={() => void copy()} className="min-h-[2.75rem] px-3 rounded-xl bg-primary-600 text-white text-[0.9375rem] font-semibold hover:bg-primary-700 inline-flex items-center justify-center gap-1.5">
              <Copy aria-hidden="true" className="w-4 h-4" />Copy link
            </button>
            {canSend ? (
              <button type="button" onClick={() => void send()} className="min-h-[2.75rem] px-3 rounded-xl border border-app-strong bg-surface text-app text-[0.9375rem] font-semibold hover-bg-app inline-flex items-center justify-center gap-1.5">
                <Send aria-hidden="true" className="w-4 h-4" />Send
              </button>
            ) : null}
            <button type="button" onClick={() => setCodeOpen((v) => !v)} aria-expanded={codeOpen} className="min-h-[2.75rem] px-3 rounded-xl border border-app-strong bg-surface text-app text-[0.9375rem] font-semibold hover-bg-app inline-flex items-center justify-center gap-1.5">
              <QrCode aria-hidden="true" className="w-4 h-4" />{codeOpen ? 'Hide code' : 'Show code'}
            </button>
          </div>
          {codeOpen ? <div className="flex justify-center rounded-xl bg-white p-3"><QRCode value={url} size={200} label={`A code that opens ${linkLabel(url)}`} /></div> : null}
        </div>
        <p className="rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-[0.8125rem] leading-[1.125rem] text-sky-900">
          A part you switch off simply isn&apos;t there. Nothing on the page says it exists, and the page closes up around it.
        </p>
        {(share.parts || []).some((p) => Array.isArray(p.choices) && p.choices.length > 0) ? (
          <button type="button" onClick={() => setWhoOpen(true)} className={`${card} w-full flex items-center gap-3 px-4 py-3 min-h-[3.5rem] text-left hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)]`}>
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 font-semibold text-app">Who sees what</span>
              <span className="block text-xs leading-4 text-app-muted">Choose how far each part travels, from your connections to anyone with the link.</span>
            </span>
            <ChevronRight aria-hidden="true" className="w-[1.125rem] h-[1.125rem] shrink-0 text-app-muted" />
          </button>
        ) : null}
        <div className="sr-only" role="status" aria-live="polite">{status}</div>
        {error ? <p role="alert" className="text-[0.8125rem] leading-[1.125rem] text-app-error">{error}</p> : null}
        {GROUPS.map((group) => {
          const rows = group.parts.filter((p) => byKey.get(p.key)?.has_content);
          if (rows.length === 0 && group.title !== 'About you' && group.title !== 'Reaching you') return null;
          return (
            <section key={group.title} className={`${card} overflow-hidden`} aria-label={group.title}>
              <h3 className={`${overline} px-4 pt-3.5 pb-0.5`}>{group.title}</h3>
              <div className="divide-y divide-app">
                {group.title === 'About you' ? <Row label="Portrait, name, rings and picture at the top" detail="Always shown" /> : null}
                {rows.map((p) => {
                  const part = byKey.get(p.key)!;
                  const on = part.setting === 'anyone';
                  // The city never goes wider than "Who sees your city" in your privacy settings.
                  const cityHeld = p.key === 'city' && cityLimit !== 'anyone';
                  const detail = p.key === 'city'
                    ? (cityHeld
                      ? <>Your privacy settings keep your city {cityLimit === 'none' ? 'to you' : 'to connections'}. <Link href="/app/profile/settings/privacy" className="font-semibold text-app-link hover:underline">Change it</Link></>
                      : on ? 'Your city and state, never more' : 'Off, the page names no place')
                    : p.key === 'work' && workCount && workCount.total > 0
                      ? `${workCount.shown} of your ${workCount.total} ${workCount.total === 1 ? 'piece' : 'pieces'}`
                      : p.detail;
                  // With distances (phase 5) a part that can't reach the link (the city) has no switch: its reach word
                  // opens Who sees what. A part kept to a distance says how far it goes.
                  const reach = reachOf(part.setting);
                  const linkable = !part.choices || choicesOf(part).includes('anyone');
                  const reachDetail = on || cityHeld || !part.choices || reach === 'world' ? detail
                    : reach === 'connections' ? 'Connections only'
                      : `People signed in, ${String(REACH_WORD[reach] ?? reach).toLowerCase()} and closer`;
                  return (
                    <Row
                      key={p.key}
                      label={p.label}
                      detail={reachDetail}
                      control={linkable || cityHeld
                        ? <Switch on={on && !cityHeld} label={p.label} disabled={cityHeld || saving !== null} onChange={(next) => setPart(part, next)} />
                        : (
                          <button type="button" onClick={() => setWhoOpen(true)} aria-label={`${p.label}: ${REACH_WORD[reach] ?? reach}. Choose how far it travels`} className="shrink-0 min-h-[2.75rem] px-1 text-sm font-semibold text-app-link hover:underline">
                            {REACH_WORD[reach] ?? reach}
                          </button>
                        )}
                    />
                  );
                })}
                {group.title === 'Reaching you' ? <Row label="Phone and email" detail="Never on a link. Connections only." /> : null}
              </div>
            </section>
          );
        })}
        {typeof share.ties_enabled === 'boolean' ? (
          <section className={`${card} overflow-hidden`}>
            <Row
              label="Let people name me on their work"
              detail={share.ties_enabled ? 'People you work with can ask you to sign their pieces.' : 'Off: nobody can ask you, and pieces you signed stop showing.'}
              control={<Switch on={share.ties_enabled} label="Let people name me on their work" disabled={saving !== null} onChange={setTies} />}
            />
          </section>
        ) : null}
        {typeof share.known_for_enabled === 'boolean' ? (
          <section className={`${card} overflow-hidden`}>
            <Row
              label="Let people write lines about me"
              detail={share.known_for_enabled ? 'Someone you did something with on Pantopus can write one sentence about you. Nothing shows until you say so.' : 'Off: nobody can write one, and lines you showed stop showing.'}
              control={<Switch on={share.known_for_enabled} label="Let people write lines about me" disabled={saving !== null} onChange={setKnownFor} />}
            />
          </section>
        ) : null}
        {typeof share.cards_enabled === 'boolean' ? (
          <section className={`${card} overflow-hidden`}>
            <Row
              label="Let people leave me a card"
              detail={share.cards_enabled ? 'Someone signed in can leave you a plain hello. Only you see your cards.' : 'Off: nobody can leave you a card.'}
              control={<Switch on={share.cards_enabled} label="Let people leave me a card" disabled={saving !== null} onChange={setCards} />}
            />
          </section>
        ) : null}
        {typeof share.handshakes_enabled === 'boolean' ? (
          <section className={`${card} overflow-hidden`}>
            <Row
              label="Let people shake hands with me"
              detail={share.handshakes_enabled ? 'Two of you with verified homes can shake hands in the Pantopus app, phone to phone.' : 'Off: nobody can shake hands with you, and your handshakes stop showing.'}
              control={<Switch on={share.handshakes_enabled} label="Let people shake hands with me" disabled={saving !== null} onChange={setHandshakes} />}
            />
          </section>
        ) : null}
        {typeof share.ask_enabled === 'boolean' ? (
          <section className={`${card} overflow-hidden`}>
            <Row
              label="Let people ask about my record"
              detail={share.ask_enabled ? 'Someone signed in can ask Pantopus AI about your Seen and Signed lines they can see. You aren’t told who asked.' : 'Off: nobody can ask about your record.'}
              control={<Switch on={share.ask_enabled} label="Let people ask about my record" disabled={saving !== null} onChange={setAsk} />}
            />
          </section>
        ) : null}
        <section className={`${card} overflow-hidden`}>
          <Row
            label="Let search engines list this page"
            detail="On unless you switch it off. Links for one purpose are never listed."
            control={<Switch on={share.search_engines} label="Let search engines list this page" disabled={saving !== null} onChange={setListed} />}
          />
        </section>
        <LinksSection share={share} onShare={setShare} onError={setError} />
      </div>
    );
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Share your profile"
      footer={share ? (
        <div className="flex flex-wrap gap-2 [&>*]:flex-1 [&>*]:basis-[9rem]">
          <button type="button" onClick={onSeeAsVisitor} className="min-h-[2.75rem] px-3 rounded-xl border border-app-strong bg-surface text-app text-[0.9375rem] font-semibold hover-bg-app inline-flex items-center justify-center gap-1.5">
            <Eye aria-hidden="true" className="w-4 h-4" />See it as a visitor
          </button>
          <button type="button" onClick={onSaveAsPdf} className="min-h-[2.75rem] px-3 rounded-xl bg-app-surface-sunken text-app text-[0.9375rem] font-semibold hover-bg-app inline-flex items-center justify-center gap-1.5">
            <Printer aria-hidden="true" className="w-4 h-4" />Save as PDF
          </button>
          {cardHref ? (
            <Link href={cardHref} onClick={onClose} className="min-h-[2.75rem] px-3 rounded-xl bg-app-surface-sunken text-app text-[0.9375rem] font-semibold hover-bg-app inline-flex items-center justify-center gap-1.5">
              <IdCard aria-hidden="true" className="w-4 h-4" />Your card
            </Link>
          ) : null}
        </div>
      ) : undefined}
    >
      <div className="pb-2">{body}</div>
      <WhoSeesWhat
        open={whoOpen && Boolean(share)}
        onClose={() => setWhoOpen(false)}
        share={share}
        saving={false}
        onSet={setReach}
        onPreview={onPreviewAs ? (audience) => { setWhoOpen(false); onPreviewAs(audience); } : null}
        status={status}
        error={error}
      />
    </BottomSheet>
  );
}
