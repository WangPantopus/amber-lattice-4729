'use client';

// One idea at a time from POST /api/ideas, for every screen that shows one. The place the person gives is held here, in
// memory, for "Another idea", and goes when the answer is closed.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ai } from '@pantopus/api';
import type { IdeaAnswer, IdeaPlace, IdeaWant } from '@pantopus/types';
import { WORDS } from '@/lib/findingThings';
import { isOnline } from '@/lib/connectivity';
import { readRoundedLocation } from '@/lib/todayArea';
import { keepAnswer, keptAnswer, signInNow, type Ask } from './keptAnswers';

/** What this website opens (contract, section 4). */
export const OPENS = ['plan', 'post', 'task', 'business', 'assistant', 'start_plan'];
/** "Looking nearby…" only once it takes longer than this. */
const SLOW_MS = 1000;
/** The most ids a request may carry. */
const MOST_SHOWN = 20;
/** A second click just after an idea arrived was meant for the one before it. */
const SETTLE_MS = 500;

export interface Trouble {
  kind: 'offline' | 'limited' | 'unavailable';
  title: string;
  line: string | null;
  /** With "limited": when it may be asked again (ms). */
  until?: number;
}

export interface Ideas {
  /** What is on the screen: an idea, or why there is none. */
  answer: IdeaAnswer | null;
  /** When it came (ms). */
  readAt: number;
  /** "Where are you?" or "Which Springfield?", over whatever is on the screen. */
  question: IdeaAnswer | null;
  /** The last request got no answer. */
  trouble: Trouble | null;
  /** What was on the screen isn't true any more, and was taken away. */
  over: boolean;
  busy: boolean;
  /** Busy for more than a moment. */
  slow: boolean;
  /** Reading the location the person just offered. */
  locating: boolean;
  /** The browser said no, or couldn't. */
  denied: boolean;
  canAnother: boolean;
  ask: (want: IdeaWant, where?: IdeaPlace) => void;
  /** Brings back the answer that a page was opened from, under this name; false: there is none. */
  restore: (name: string) => boolean;
  /** The place the answer on the screen came from, for another request made beside it. */
  placeNow: () => IdeaPlace | undefined;
  another: () => void;
  again: () => void;
  /** Asks the browser for the location, once, rounded here to about 100 meters. */
  /** They began to type a place instead. */
  typing: () => void; locate: () => void;
  lookIn: (place: IdeaPlace) => void;
  /** "Change", behind the place's name, and "Type a place" under a list of towns. */
  askWhere: () => void;
  /** Leaves the question; what was on the screen stays. */
  closeQuestion: () => void;
  stop: () => void;
  /** Forgets everything, the place included. */
  close: () => void;
}

/** The server's question, for when the first answer didn't need to ask it. */
const whereAnswer = (want: string, from: IdeaAnswer | null): IdeaAnswer => ({
  as_of: from?.as_of ?? new Date().toISOString(), time_zone: from?.time_zone ?? 'UTC', want, state: 'where', heading: from?.heading ?? '',
  near: null, idea: null, another: false, message: { ...WORDS.where }, nearest: null, places: [],
  actions: [{ kind: 'use_location', label: 'Use my location', style: 'filled' }, ...(want === 'friends' ? [] : [{ kind: 'type_place', label: 'Type a place', style: 'plain' }])],
});

const asks = (answer: IdeaAnswer | null) => answer?.state === 'where' || answer?.state === 'which';

/**
 * `first`: an answer the screen already has (the assistant's). `card`: one card among other things, where only an idea is
 * shown: when there is no other one, the one on the screen stays. `onOff`: the switch went off. `keepAs`: the name its answer
 * is kept under while a page opened from it is on the screen.
 */
export function useIdeas({ first: given = null, card = false, onOff, keepAs = null }: { first?: IdeaAnswer | null; card?: boolean; onOff?: () => void; keepAs?: string | null } = {}): Ideas {
  const client = useQueryClient();
  // The assistant's card, as it was when the person opened a page from it.
  const [left] = useState(() => (given && keepAs ? keptAnswer(keepAs) : null));
  const first = left?.answer ?? given;
  const [answer, setAnswer] = useState<IdeaAnswer | null>(asks(first) ? null : first);
  const [question, setQuestion] = useState<IdeaAnswer | null>(asks(first) ? first : null);
  const [readAt, setReadAt] = useState(() => left?.readAt ?? (first ? Date.parse(first.as_of) || Date.now() : 0));
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [locating, setLocating] = useState(false);
  const [denied, setDenied] = useState(false);
  const place = useRef<IdeaPlace | undefined>(left?.place);
  // What the answer on the screen came from, for "Another idea".
  const asked = useRef<Ask | null>(left ? left.asked : first ? { want: first.want as IdeaWant, shown: first.idea ? [first.idea.id] : [], order: first.asked } : null);
  // What the open question is for.
  const placeFor = useRef<Ask | null>(asked.current);
  // The last request, for "Try again".
  const last = useRef<{ next: Ask; where: IdeaPlace | undefined } | null>(null);
  // The one request, or the one reading of the location, that still counts.
  const running = useRef<AbortController | null>(null);
  const settled = useRef(0);
  const off = useRef(onOff);
  useEffect(() => { off.current = onOff; });

  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setBusy(false);
    setLocating(false);
  }, []);
  useEffect(() => () => { running.current?.abort(); running.current = null; }, []);
  useEffect(() => {
    if (!busy) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  const send = useCallback(async (next: Ask, where: IdeaPlace | undefined) => {
    running.current?.abort();
    running.current = null;
    last.current = { next, where };
    // It may have replaced a reading of the location.
    setLocating(false);
    if (!isOnline()) { setBusy(false); setTrouble({ kind: 'offline', ...WORDS.offline }); return; }
    const mine = new AbortController();
    running.current = mine;
    setBusy(true);
    try {
      const got = await ai.findIdea({ want: next.want, ...(where ? { where } : {}), shown: next.shown, ...next.order }, OPENS, mine.signal);
      if (running.current !== mine) return;
      setTrouble(null);
      setOver(false);
      if (card) setReadAt(Date.now());
      if (card && got.state !== 'idea') { setAnswer((shown) => (shown && next.shown.length > 0 ? { ...shown, another: false } : null)); return; }
      if (asks(got)) { placeFor.current = next; setQuestion(got); return; }
      place.current = where;
      asked.current = got.idea ? { ...next, shown: [...next.shown, got.idea.id] } : next;
      settled.current = performance.now() + SETTLE_MS;
      setQuestion(null);
      setDenied(false);
      setAnswer(got);
      setReadAt(Date.now());
    } catch (failure) {
      if (running.current !== mine) return;
      const { statusCode, code, retryAfter } = (failure ?? {}) as { statusCode?: number; code?: string; retryAfter?: number };
      if (statusCode === 404 && (code === 'FINDING_THINGS_OFF' || code === 'ORDERS_OFF')) {
        if (code === 'FINDING_THINGS_OFF') void client.invalidateQueries({ queryKey: ['featureFlag', 'finding_things'] });
        off.current?.();
      }
      // A card is asked for by itself: after a refusal or a failure that waits its time too.
      const offline = !isOnline() || (!statusCode && typeof navigator !== 'undefined' && !navigator.onLine);
      if (card && !offline) setReadAt(Date.now());
      setTrouble(statusCode === 429 ? { kind: 'limited', title: WORDS.limited, line: null, until: Date.now() + (retryAfter ?? 0) * 1000 }
        : offline ? { kind: 'offline', ...WORDS.offline }
          : { kind: 'unavailable', ...WORDS.unavailable });
    } finally {
      if (running.current === mine) { running.current = null; setBusy(false); }
    }
  }, [client, card]);

  const ask = useCallback((want: IdeaWant, where?: IdeaPlace) => {
    place.current = undefined;
    asked.current = { want, shown: [] };
    placeFor.current = asked.current;
    // A card's own refresh leaves it in sight until the new one is here.
    if (!card) setAnswer(null);
    setQuestion(null); setDenied(false); setTrouble(null); setOver(false);
    void send({ want, shown: [] }, where);
  }, [send, card]);
  const restore = useCallback((name: string) => {
    const back = keptAnswer(name);
    if (!back) return false;
    place.current = back.place;
    asked.current = back.asked;
    placeFor.current = back.asked;
    last.current = back.asked && { next: back.asked, where: back.place };
    setQuestion(null); setDenied(false); setTrouble(null); setOver(false);
    setAnswer(back.answer);
    setReadAt(back.readAt);
    return true;
  }, []);
  const [asWho] = useState(signInNow);
  const latest = useRef({ keepAs, answer, readAt });
  useEffect(() => { latest.current = { keepAs, answer, readAt }; });
  useEffect(() => () => {
    const { keepAs: name, answer: shown, readAt: at } = latest.current;
    if (name && shown) keepAnswer(name, { answer: shown, readAt: at, asked: asked.current, place: place.current }, asWho);
  }, [asWho]);
  const placeNow = useCallback(() => place.current, []);
  const another = useCallback(() => {
    if (!asked.current || running.current || performance.now() < settled.current) return;
    void send(asked.current, place.current);
  }, [send]);
  const lookIn = useCallback((where: IdeaPlace) => {
    if (!placeFor.current) return;
    void send({ ...placeFor.current, shown: [] }, where);
  }, [send]);
  const again = useCallback(() => {
    if (!last.current || running.current) return;
    void send(last.current.next, last.current.where);
  }, [send]);
  const locate = useCallback(() => {
    const mine = new AbortController();
    running.current?.abort();
    running.current = mine;
    setBusy(false); setLocating(true); setDenied(false); setTrouble(null);
    readRoundedLocation(3).then(
      (point) => { if (running.current === mine) { setLocating(false); lookIn({ kind: 'point', ...point }); } },
      () => { if (running.current === mine) { running.current = null; setLocating(false); setDenied(true); } },
    );
  }, [lookIn]);
  // They are typing a place: the location, if it comes after all, isn't wanted any more.
  const typing = useCallback(() => { if (locating) stop(); }, [locating, stop]);
  const askWhere = useCallback(() => {
    // A slow "Another idea" would otherwise answer over the question.
    stop();
    placeFor.current = asked.current;
    setTrouble(null); setDenied(false); setQuestion(whereAnswer(asked.current?.want ?? 'eat', answer));
  }, [answer, stop]);
  const closeQuestion = useCallback(() => { stop(); setQuestion(null); setDenied(false); setTrouble(null); }, [stop]);
  const close = useCallback(() => {
    stop();
    place.current = undefined; asked.current = null; placeFor.current = null; last.current = null;
    setAnswer(null); setQuestion(null); setTrouble(null); setDenied(false); setOver(false);
  }, [stop]);

  // What it says stops being true at its own time (it closes, the sun goes down, it starts).
  const ends = answer ? [answer.idea, answer.nearest].map((idea) => (idea?.hide_after ? Date.parse(idea.hide_after) : Infinity)).reduce((a, b) => Math.min(a, b), Infinity) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(ends)) return;
    const end = () => { if (Date.now() < ends) return; setAnswer(null); setOver(true); };
    const timer = setTimeout(end, Math.min(Math.max(ends - Date.now(), 0) + 50, 2 ** 31 - 1));
    document.addEventListener('visibilitychange', end);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', end); };
  }, [ends]);

  return {
    answer, readAt, question, trouble, over, busy, slow, locating, denied,
    // An order that came without what it was asked for with ("no shellfish") can't be asked for again.
    canAnother: !!answer?.another && !(first?.idea?.order && first.asked === undefined && answer === first) && (asked.current?.shown.length ?? 0) < MOST_SHOWN,
    ask, restore, placeNow, another, again, locate, typing, lookIn, askWhere, closeQuestion, stop, close,
  };
}
