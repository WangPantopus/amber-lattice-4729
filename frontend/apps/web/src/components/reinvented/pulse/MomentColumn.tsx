'use client';

// The Moment window's column (PHASE-6 O, the web from 1,024 px): beside the picture where the width allows (360 px), under
// it and scrolling where it does not. Who, where and when; the words; the five signals; the replies everyone can read (or
// today's private reply to Messages where the Moment shows none); Send; Show on the map; More (the viewer's own options).
// It reads the Moment from today's viewer's own query (the same key, never a second request) and writes with the same calls
// the viewer and its slots already make. A Moment can't be reposted (CONTRACT 8f: only Pulse posts travel), so it has none.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Ellipsis, Eye, MapPin, Send, Share } from 'lucide-react';
import { moments } from '@pantopus/api';
import type { Moment, Point } from '@pantopus/api/endpoints/moments';
import { queryKeys } from '@/lib/query-keys';
import { MomentFace } from '@/components/moments/MomentFace';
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
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [room, setRoom] = useState('');
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  // The viewer holds still while the reader is in the column or has words in its reply box.
  const holding = inside || !!reply.trim();
  useEffect(() => {
    holdForReplies(id, holding);
    return () => holdForReplies(id, false);
  }, [id, holding]);
  useEffect(() => {
    setReply('');
    setNote('');
    setRoom('');
  }, [id]);

  const m = read.isError ? undefined : read.data?.moment;
  if (!m || m.state === 'ended' || Date.parse(m.expires_at) <= now) return null;
  const own = m.author.id === account;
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
      className="rp-mcol"
      aria-label={`About ${own ? 'your Moment' : `${m.author.name}’s Moment`}`}
      role="group"
      onFocus={() => setInside(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setInside(false);
      }}
    >
      <header className="rp-mcol-by">
        <MomentFace author={m.author} />
        <div>
          <strong>
            {own ? 'Your Moment' : m.author.name} {m.author.verified && <BadgeCheck size={14} aria-label="Verified" />}
          </strong>
          <small>{where}</small>
        </div>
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
      {own && (
        <p className="rp-mcol-seen">
          <Eye size={16} aria-hidden />
          {m.viewer_count ? `Seen by ${m.viewer_count}` : 'No views yet'}
        </p>
      )}
      {note && (
        <p role="status" className="rp-mcol-note">
          {room && note === 'Reply sent in Messages' ? <Link href={'/app/chat/' + encodeURIComponent(room)}>{note}</Link> : note}
        </p>
      )}
      {replies?.shown ? (
        <div className="rp-mcol-replies">
          <RepliesPanel moment={m} info={replies} />
        </div>
      ) : (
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
              placeholder={`Reply to ${m.author.first_name}…`}
              value={reply}
              maxLength={1000}
              disabled={busy}
              onChange={(e) => setReply(e.target.value)}
            />
            <button type="submit" disabled={busy || !reply.trim()} aria-label="Send private reply">
              <Send size={16} aria-hidden />
            </button>
          </form>
        )
      )}
    </div>
  );
}
