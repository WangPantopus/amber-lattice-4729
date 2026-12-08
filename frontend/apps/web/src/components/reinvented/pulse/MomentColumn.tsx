'use client';

// The Moment window's column (PHASE-6 O, the web from 1,024 px): beside the picture where the width allows (360 px), under
// it and scrolling where it does not. Who, where and when; the words; the five signals; the replies everyone can read (or
// today's private reply to Messages where the Moment shows none); Send; Show on the map; More (the viewer's own options).
// It reads the Moment from today's viewer's own query (the same key, never a second request) and writes with the same calls
// the viewer and its slots already make. A Moment can't be reposted (CONTRACT 8f: only Pulse posts travel), so it has none.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Ellipsis, MapPin, Send, Share } from 'lucide-react';
import { moments } from '@pantopus/api';
import type { Moment, Point } from '@pantopus/api/endpoints/moments';
import { queryKeys } from '@/lib/query-keys';
import { MomentFace } from '@/components/moments/MomentFace';
import { momentAuthorPath, opensProfile } from '@/components/moments/momentAuthor';
import { messageOf, timeAgo } from '@/components/moments/momentState';
import { SignalChoices } from '../viewer/studioViewer';
import { withMentions, type MentionPerson } from '../mentions/Mentions';
import { holdForReplies, RepliesPanel, repliesOf } from '../replies/Replies';

type StudioMoment = Parameters<typeof SignalChoices>[0]['moment'];

export default function MomentColumn({
  id,
  account,
  onPlace,
  onMore,
}: {
  id: string;
  account: string;
  onPlace(p: Point): void;
  /** Opens the viewer's own "Moment options" (its More button), so nothing of it is drawn twice. */
  onMore(): void;
}) {
  const client = useQueryClient();
  // Today's viewer reads this key; the column only watches what it holds.
  const read = useQuery({
    queryKey: ['moments', 'watch', account, id],
    queryFn: ({ signal }) => moments.read(id, signal),
    enabled: false,
    gcTime: 0,
  });
  const [now, setNow] = useState(Date.now);
  const [inside, setInside] = useState(false);
  const [over, setOver] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // The control that had the focus (by its place among the column's controls), so it keeps it when it is drawn again: a
  // signal's button is disabled while its answer comes, and the next Moment draws the column anew (round 20 c3, c4).
  const focused = useRef<{ at: number; index: number } | null>(null);
  const controls = () => [...(box.current?.querySelectorAll<HTMLElement>('button, input, textarea, a[href]') ?? [])];
  const refocus = () => {
    const f = focused.current;
    const now = document.activeElement;
    // Gone too long, or the focus went somewhere on purpose: the column lets go (and the run may move on).
    if (!f || Date.now() - f.at > 4000 || (now && now !== document.body)) {
      if (!box.current?.contains(now)) setInside(false);
      if (f && Date.now() - f.at > 4000) focused.current = null;
      return;
    }
    const el = controls()[f.index];
    if (el && !(el as HTMLButtonElement).disabled) el.focus({ preventScroll: true });
    else setTimeout(refocus, 100);
  };
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [room, setRoom] = useState('');
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  // The viewer holds still while the pointer or the focus is in the column, or words are in its reply box.
  const holding = inside || over || !!reply.trim();
  useEffect(() => {
    holdForReplies(id, holding);
    return () => holdForReplies(id, false);
  }, [id, holding]);
  useEffect(() => {
    setReply('');
    setNote('');
    setRoom('');
  }, [id]);
  const shownId = read.data?.moment?.id;
  useLayoutEffect(() => {
    if (shownId) refocus();
  }, [shownId]); // eslint-disable-line react-hooks/exhaustive-deps -- once per Moment drawn

  const m = read.isError ? undefined : read.data?.moment;
  if (!m || m.state === 'ended' || Date.parse(m.expires_at) <= now) return null;
  // A business's Moment is its team's own (only they read how many watched).
  const own = m.author.id === account || m.viewer_count != null;
  const left = Math.ceil((Date.parse(m.expires_at) - now) / 60_000);
  const where = [
    m.place_label,
    m.earlier ? (new Date(m.created_at).toDateString() === new Date(now).toDateString() ? 'Earlier today' : 'Yesterday') : timeAgo(m.created_at, now),
    left > 59 ? `${Math.ceil(left / 60)}h left` : `${left}m left`,
  ]
    .filter(Boolean)
    .join(' · ');
  const point = !m.no_location && m.latitude != null && m.longitude != null ? { latitude: m.latitude, longitude: m.longitude } : null;
  const replies = repliesOf(m);
  const mentions = (m as Moment & { mentions?: MentionPerson[] }).mentions;

  const send = async () => {
    const url = new URL('/app/moments/' + m.id, window.location.origin).toString();
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: `${m.author.name}’s Moment`, url });
          return;
        } catch (error) {
          if ((error as { name?: string } | null)?.name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(url);
      setNote('Moment link copied');
    } catch {
      setNote('Couldn’t copy the link. Try again.');
    }
  };
  const sendReply = async () => {
    const words = reply.trim();
    if (!words || busy) return;
    setBusy(true);
    setNote('');
    try {
      const sent = await moments.reply(m.id, words);
      setRoom(sent.room_id);
      void client.invalidateQueries({ queryKey: queryKeys.conversations() });
      setReply('');
      setNote('Reply sent in Messages');
    } catch (error) {
      setNote(messageOf(error, 'Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={box}
      className="rp-mcol"
      aria-label={`About ${own ? 'your Moment' : `${m.author.name}’s Moment`}`}
      role="group"
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={(e) => {
        setInside(true);
        const index = controls().indexOf(e.target as HTMLElement);
        if (index >= 0) focused.current = { at: Date.now(), index };
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        // To nowhere (a button disabled under the focus while its answer comes): it comes back once the button is there again.
        if (!e.relatedTarget && focused.current) {
          focused.current.at = Date.now();
          setTimeout(refocus, 0);
          return;
        }
        setInside(false);
        focused.current = null;
      }}
    >
      <header className="rp-mcol-by">
        {own || !opensProfile(m.author) ? (
          <>
            <MomentFace author={m.author} />
            <div>
              <strong>
                {own && m.author.kind !== 'business' ? 'Your Moment' : m.author.name} {m.author.verified && <BadgeCheck size={14} aria-label="Verified" />}
              </strong>
              <small>{where}</small>
            </div>
          </>
        ) : (
          // The face and the name open the author's profile, as in the viewer's header and the list.
          <button
            type="button"
            className="rp-mcol-author"
            aria-label={`Open ${m.author.name}’s profile`}
            aria-busy={opening || undefined}
            onClick={async () => {
              if (opening) return;
              setOpening(true);
              try {
                router.push(await momentAuthorPath(m.author));
              } finally {
                setOpening(false);
              }
            }}
          >
            <MomentFace author={m.author} />
            <div>
              <strong>
                {m.author.name} {m.author.verified && <BadgeCheck size={14} aria-label="Verified" />}
              </strong>
              <small>{where}</small>
            </div>
          </button>
        )}
      </header>
      {m.caption && <p className="rp-mcol-words">{withMentions(m.caption, mentions)}</p>}
      <div className="rp-mcol-actions">
        {m.state === 'live' && (
          <button type="button" onClick={() => void send()}>
            <Share size={16} aria-hidden />
            Send
          </button>
        )}
        {point && (
          <button type="button" onClick={() => onPlace(point)}>
            <MapPin size={16} aria-hidden />
            On the map
          </button>
        )}
        <button type="button" onClick={onMore} aria-label="More options for this Moment">
          <Ellipsis size={16} aria-hidden />
          More
        </button>
      </div>
      {!own && (
        <div className="rp-mcol-signals">
          <SignalChoices moment={m as StudioMoment} close={() => undefined} />
        </div>
      )}
      {note && (
        <p role="status" className="rp-mcol-note">
          {room && note === 'Reply sent in Messages' ? <Link href={'/app/chat/' + encodeURIComponent(room)}>{note}</Link> : note}
        </p>
      )}
      {replies?.shown && (
        <div className="rp-mcol-replies">
          <RepliesPanel moment={m} info={replies} />
        </div>
      )}
      {/* A business's Moment takes both: a question everyone can read, and a message only its team reads. */}
      {(!replies?.shown || m.author.kind === 'business') &&
        !own &&
        m.author.kind !== 'pantopus' && (
          <form
            className="rp-mcol-reply"
            onSubmit={(e) => {
              e.preventDefault();
              void sendReply();
            }}
          >
            <input
              aria-label={`Reply to ${m.author.first_name}`}
              placeholder={replies?.shown ? `Message ${m.author.first_name} privately…` : `Reply to ${m.author.first_name}…`}
              value={reply}
              maxLength={1000}
              disabled={busy}
              onChange={(e) => setReply(e.target.value)}
            />
            <button type="submit" disabled={busy || !reply.trim()} aria-label="Send private reply">
              <Send size={16} aria-hidden />
            </button>
          </form>
        )}
    </div>
  );
}
