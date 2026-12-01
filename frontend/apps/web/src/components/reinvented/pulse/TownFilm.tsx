'use client';

// "Tonight in <town>" (Pulse, reinvented, phase 3; coord/CONTRACT.md §8k; board B12): from 8 pm until 4 am, the town's
// film of that day's Moments, only where a town has enough (the server's rule: 8 Moments by 4 people, each shared with
// people nearby, still live or kept by its author). The place is the list's own (the reader's shared point, else their
// home's centre) and goes in the body of POST /api/reinvented/town-film, never an address. The server keeps nothing.
// It is asked only after the list's first page has come and only in the evening by the reader's own clock, so nothing
// competes with what opens the tab (LEAD-3 09:44). A tap plays the film in the Moment viewer, oldest first.

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clapperboard, Play } from 'lucide-react';
import { post } from '@pantopus/api/client';
import type { Moment } from '@pantopus/api/endpoints/moments';
import { isSwitchedOff, useRereadSwitch } from '../switchOff';
import type { Point } from './listApi';
import './townFilm.css';

interface Film {
  town: string | null;
  date: string;
  count: number;
  people: number;
  moments: Moment[];
}

// The label the server gives a place it can't name (momentPlace's FALLBACK_LABEL): then the card says "around you".
const UNNAMED = 'Nearby';

/** From 8 pm until 4 am by the reader's own clock, when the server may have a film. */
function evening(now: number) {
  const hour = new Date(now).getHours();
  return hour >= 20 || hour < 4;
}

export default function TownFilm({
  account,
  place,
  ready,
  now,
  onPlay,
}: {
  account: string;
  place: Point | null;
  /** The list's first page has come. */
  ready: boolean;
  /** The page's clock, read again each minute. */
  now: number;
  onPlay(ids: string[], start: string): void;
}) {
  const reread = useRereadSwitch();
  const open = evening(now);
  const film = useQuery({
    // About 1 km in the key; the exact point goes only in the body.
    queryKey: ['reinvented', 'town-film', account, place ? Math.round(place.latitude * 100) : null, place ? Math.round(place.longitude * 100) : null],
    enabled: !!place && ready && open,
    retry: false,
    staleTime: 10 * 60_000,
    // It opens at 8 pm: a page left open finds it then.
    refetchInterval: 15 * 60_000,
    queryFn: ({ signal }) => post<{ film: Film | null }>('/api/reinvented/town-film', { latitude: place!.latitude, longitude: place!.longitude }, { signal }),
  });
  useEffect(() => {
    if (isSwitchedOff(film.error)) void reread();
  }, [film.error, reread]);

  const f = open ? film.data?.film : null;
  // Only the Moments live now are played. The film also counts the ones their authors kept, which may have ended: the
  // viewer's own read of an ended Moment answers "ended", and the film stopped there.
  const ids = f?.moments.filter((m) => m.state === 'live' && Date.parse(m.expires_at) > now).map((m) => m.id) || [];
  if (!f || !ids.length) return null;
  const town = f.town && f.town !== UNNAMED ? f.town : null;
  const cover = f.moments.map((m) => (m.kind === 'video' ? m.poster_url : m.kind === 'photo' ? m.media_url : null)).find(Boolean);
  const title = town ? `Tonight in ${town}` : 'Tonight around you';
  return (
    <button type="button" className="tf-card" onClick={() => onPlay(ids, ids[0])} aria-label={`${title}: play ${ids.length} ${ids.length === 1 ? 'Moment' : 'Moments'} from today`}>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed picture of the film's first Moment
        <img src={cover} alt="" />
      ) : (
        <span className="tf-cover" aria-hidden="true">
          <Clapperboard size={22} />
        </span>
      )}
      <span className="tf-words">
        <strong>{title}</strong>
        <small>
          {f.count} Moments by {f.people} people today
        </small>
      </span>
      <span className="tf-play" aria-hidden="true">
        <Play size={18} fill="currentColor" />
      </span>
    </button>
  );
}
