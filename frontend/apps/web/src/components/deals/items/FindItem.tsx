'use client';

// "Buy with Pantopus" (drawing 78A; contract 07, section 7; 17-founder-review.md, 2.1): one item, by when and how far in the goal's own line, a level,
// the most it may cost and what it must have, the rest in one closed row. What Pantopus may do stands whole above the button, as the server reads
// the terms on the screen; only that reading can be turned on. A saved search is an alert until its owner says more here, and "Save search only"
// keeps it one.

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { dealHolds, dealItems, deals, listings, location, type homeSearches, type dealLearning } from '@pantopus/api';
import { LISTING_CATEGORIES } from '@pantopus/ui-utils';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { savedChanged, savedHref } from '@/components/saved/saved';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useItemDeals, useLearning } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import ClockNote from '../ClockNote';
import AlreadyLooking, { JoinedAlready } from '../home/AlreadyLooking';
import WhoseSearch from '../home/WhoseSearch';
import { DEAL_KEY } from '../keys';
import { Caption, Choice, Dollars, FIELD, FIELDS, FieldRow, InfoCard, Note, OneOf, OpenRow, centsOf, toProblem } from '../parts';
import { allowPath } from '../hold/paths';
import { dealPath, homeSearchPath } from '../paths';
import Permission, { Levels, samePermission, useReadBack } from '../Permission';
import { takeAsked } from '../asked';
import { Adjust, Goal, WhatYouGet, useFirstOffer, useSaid } from '../sheet';
import { fromField, momentText, toField } from '../times';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, hasRunOut, isRefusal, reasonOf } from '../words';
import { CONDITION_CHOICES, WAY_LABELS, findDraft, findTerms, findWrong, mustsOf, negotiates, takeHanded, type FindDraft } from './find';
import { takeRepeat } from '../learn/handed';
import RepeatFields from '../learn/RepeatFields';
import { NO_REPEAT, repeatDraft, repeatTerms, repeatWrong, type RepeatDraft } from '../learn/repeat';
import SuggestionCard from '../learn/SuggestionCard';
import UsedHere from '../learn/Uses';
import MustFields from './MustFields';
import { useFactList } from './useItems';

const PRIORITIES = [{ value: 'best_value', label: 'Best value' }, { value: 'soonest', label: 'Soonest' }, { value: 'lowest_cost', label: 'Lowest cost' }] as const;
const PER_DAY = ['1', '2', '3', '4', '5'];
interface Saved { id: string; revision: number; /** What it may do by itself for this search: saving ends that. */ permission?: dealHolds.HoldPermission | null; /** A seller has said yes to one: saving doesn’t cancel that. */ agreed?: boolean }


/** Which of the server's fields each of the form's own is. */
const FIELD_OF = { query: 'query', kind: 'kind', category: 'category', must: 'must', condition: 'condition', way: 'handoff', by: 'by', radius: 'radius_miles', limit: 'limit_cents', priority: 'priority' };

function FindForm({ start, said: filled, saved, zone, repeat: firstRepeat, repeated, onDone, onReload }: { start: FindDraft; /** Filled in by what they said in the assistant. */ said?: string[]; saved: Saved | null; /** "Repeat this": its row, and what is saved of it. */ repeat: RepeatDraft; repeated: dealLearning.RepeatTerms | null; /** The clock at their home. */ zone: string | null; /** `allows`: what comes next is allowed on a page of its own. */ onDone: (id: string, allows: boolean) => void; onReload: () => void }) {
  const client = useQueryClient();
  const router = useRouter();
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState(start);
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ words: string; id?: string; paused?: boolean; stale?: boolean } | null>(null);
  /** The kind and the category the server understood last: the musts are that kind's. */
  const [understood, setUnderstood] = useState<{ kind: string | null; category: string | null }>({ kind: start.kind, category: start.category });
  const from = useSaid(filled, FIELD_OF);
  const change = (part: Partial<FindDraft>) => { setFailure(null); from.changed(part); setDraft((now) => ({ ...now, ...part })); };
  /** "Just mine" or "Our home's", once they touched it (11-household-search-contract.md, section 3). */
  const [whose, setWhose] = useState<homeSearches.Whose>();
  const shared = whose === undefined ? undefined : whose === 'home';
  /** Somebody at home looks for the same: asked once, and not while they type. */
  const [asking, setAsking] = useState<homeSearches.ExistingSearch | null>(null);
  const [apart, setApart] = useState(false);
  const heading_ = useRef<HTMLHeadingElement>(null);

  const list = useFactList({ category: understood.category ?? 'other', kind: understood.kind, text: '', enabled: !!understood.category }).data ?? null;
  const facts = list && list.kind === understood.kind ? list.facts : null;
  const wanted = Object.values(draft.must).some((value) => (typeof value === 'object' ? value.w || value.d || value.h : value));
  const must = facts ? mustsOf(draft, facts) : wanted && understood.kind ? null : [];
  const wrong = findWrong(draft);
  const learning = useLearning().on;
  const [again, setAgain] = useState(firstRepeat);
  /** It repeats: each time has its own end, a day by itself, and nobody at home shares it. */
  const repeating = learning && again.on;
  const readable = !Object.keys(wrong).length && !!must && !(repeating && Object.keys(repeatWrong(again)).length);
  const terms = findTerms(repeating ? { ...draft, by: '', until: '' } : draft, must ?? [], zone);
  const clock = repeating ? repeatTerms(again, zone, repeated) : null;
  const read = () => dealItems.previewFind(terms, saved, repeating ? undefined : shared, clock, from.left);
  const back = useReadBack(readable ? JSON.stringify([terms, saved, repeating ? null : shared, clock]) : null, read);
  const household = repeating ? null : back.read?.household;
  const existing = !saved && !apart && household?.existing && !household.existing.joined ? household.existing : null;
  const existingId = existing?.id;
  const { settled } = back;
  const askNow = () => { if (existing && settled) setAsking(existing); };
  useEffect(() => {
    const at = document.activeElement;
    const typing = at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && !['radio', 'checkbox'].includes(at.type));
    if (existingId && settled && !typing) askNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another one is found
  }, [existingId, settled]);
  const [kind, category] = [back.read?.terms.kind ?? null, back.read?.terms.category ?? null];
  const wordsKnown = !!back.read;
  useEffect(() => { if (wordsKnown) setUnderstood((now) => (now.kind === kind && now.category === category ? now : { kind, category })); }, [wordsKnown, kind, category]);

  const problems = back.read?.problems ?? [];
  const nothingYet = !draft.query.trim() && !draft.kind && !draft.category && !draft.searchId;
  /** What is missing is said once they tried to go on; what doesn't fit, at once. */
  const said = (field: string) => { const line = problems.find((problem) => problem.field === field)?.line; return line && (tried || ({ query: false, kind: false, target_cents: !!draft.aim.trim(), limit_cents: !!draft.limit.trim() } as Record<string, boolean>)[field] !== false) ? line : undefined; };
  const noHome = problems.some((problem) => problem.field === 'radius_miles');
  const shownFields = ['query', 'kind', 'limit_cents', 'radius_miles', 'by', 'until', 'must', 'target_cents', 'last_cents', 'same_day_cents'];
  const others = problems.filter((problem) => !shownFields.includes(problem.field ?? '') && !(repeating && /^repeat\./.test(problem.field ?? '')));
  const negotiating = negotiates(draft);
  /** What it may hold is allowed for one search: one that repeats has a new one each time. */
  const levels = (back.read?.levels ?? []).filter((one) => !repeating || one.id !== 'handle');
  const level = repeating && draft.level === 'handle' ? 'negotiate' : draft.level;
  const ends = saved?.permission && saved.permission.state !== 'none' ? saved.permission : null;
  /** "Handle everything" stands for both yeses on the next page; it needs a first offer to negotiate with. Once one is agreed on there is nothing left to allow, and the server's line says what becomes of that one. */
  const next = level === 'handle' ? levels.find((one) => one.id === 'handle')?.then ?? null : null;
  const allows = !!next && !saved?.agreed;
  /** Beside the button where saving is what changes it, and else under the choice: once. */
  const nextAtButton = !!next && !!ends && !!saved?.agreed;
  // The first offer comes from what such things were sold for, or they say it: then it stands among the rules.
  const first = useFirstOffer(draft.aim, negotiating && back.read && back.settled ? back.read.suggested?.target_cents ?? null : undefined, false, (aim) => change({ aim }));
  const openOffer = negotiating && first.asked;
  /** What, by when and how far: closed once it says what. */
  const [goal, setGoal] = useState(!start.query && !start.kind && !start.searchId && !start.category);
  const kinds = list?.kinds ?? [];
  const kindLabel = kinds.find((one) => one.kind === understood.kind)?.label ?? null;
  const count = must?.length ?? 0;
  const mustLine = back.read?.summary.find((row) => row.label === 'Must have')?.value;

  const begin = async () => {
    setTried(true);
    if (working || !readable || !back.settled || !back.read) return;
    if (existing) { askNow(); return; }
    if (!back.read.card_id) {
      if (problems.some((problem) => ['query', 'kind', 'by', 'until', 'radius_miles'].includes(problem.field ?? ''))) setGoal(true);
      toProblem('findItem');
      return;
    }
    setWorking('start'); setFailure(null);
    try {
      const fresh = Date.parse(back.read.expires_at ?? '') > Date.now() + 60_000 ? back.read : await read();
      if (!fresh.card_id || !samePermission(back.read, fresh)) { back.again(); setFailure({ words: 'What I may do has changed. Read it once more.' }); return; }
      const rule = await deals.startDeal(fresh.card_id);
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      savedChanged(client);
      if (whose === 'home' && rule.home_shared === false) toast.info('I’m looking. This is just yours: nobody else lives at this home on Pantopus.');
      else toast.success(repeating ? (saved ? 'Saved. It goes on with these.' : 'It repeats from now on. You say yes to each one.') : saved ? 'Saved. I’m looking with these from now on.' : negotiating ? 'I’m looking. You confirm before anything is bought.' : 'I’m looking. You choose and make every offer.');
      onDone(rule.id, allows);
    } catch (error) {
      const code = codeOf(error);
      if (hasRunOut(error)) back.again();
      setFailure({ words: isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED, id: code === 'DEAL_EXISTS' ? (error as { data?: { rule_id?: string } }).data?.rule_id : undefined, paused: code === 'PAUSED_ALL' || code === 'DEAL_LIMIT', stale: code === 'DEAL_CHANGED' });
    } finally {
      setWorking(null);
    }
  };
  /** Only an alert, as it is today: around where they look, with the words, the kind of thing and the price. */
  const saveOnly = async () => {
    if (working) return;
    if (draft.searchId) { toast.info('It stays an alert. I do nothing else with it.'); router.push(savedHref('searches')); return; }
    if (nothingYet) { setTried(true); setFailure({ words: 'Say what you’re looking for.' }); return; }
    setWorking('save'); setFailure(null);
    try {
      const place = (await location.resolveLocation())?.viewingLocation;
      if (place?.latitude == null || place.longitude == null) { setFailure({ words: 'Choose where you look first, in the Marketplace.' }); return; }
      const most = centsOf(draft.limit);
      const cat = draft.category ?? understood.category;
      await listings.createSavedSearch({ query: draft.query.trim(), filters: { ...(cat ? { category: cat as (typeof LISTING_CATEGORIES)[number]['key'] } : {}), ...(most ? { max_price: most / 100 } : {}) }, latitude: place.latitude, longitude: place.longitude, radius_miles: Number(draft.radius) || 10, notify: true });
      savedChanged(client);
      toast.success('Search saved. We’ll tell you when a match is posted.');
      router.push(savedHref('searches'));
    } catch (error) {
      setFailure({ words: isRefusal(error) ? reasonOf(error) : 'Couldn’t save this search. Try again.' });
    } finally {
      setWorking(null);
    }
  };
  const hint = (text: string | undefined) => (text ? <span data-problem>{text}</span> : undefined);
  /** What the level decides stands on the switch until they move it. */
  const asks = draft.ask ?? back.read?.terms.ask ?? negotiating;
  const used = learning && draft.way === 'either' && back.read?.uses?.some((one) => one.field === 'prefer') ? <UsedHere uses={back.read.uses} field="prefer" /> : null;
  const firstOffer = <FieldRow label="First offer" tag={first.from?.label} note={first.from?.line ?? 'What I’d offer first, with delivery.'} hint={hint(wrong.aim ?? said('target_cents'))}>{(id) => <Dollars id={id} value={draft.aim} placeholder="" onChange={(aim) => change({ aim })} testId="findItem.aim" />}</FieldRow>;
  const insideWrong = !!(wrong.last ?? wrong.sameDay ?? wrong.worthDelivery ?? wrong.worthToday ?? said('last_cents') ?? said('same_day_cents')) || (!openOffer && !!(wrong.aim ?? said('target_cents'))) || (repeating && !!Object.keys(repeatWrong(again)).length);
  const heading = back.read && !nothingYet ? back.read.title : 'What are you looking for?';
  if (asking) {
    return (
      <AlreadyLooking found={asking} onJoined={(id) => { void client.invalidateQueries({ queryKey: ['assistant'] }); router.replace(homeSearchPath(id)); }} onClose={() => router.replace(TAKEN_CARE_OF_PATH)}
        onSeparate={() => { setApart(true); setAsking(null); setTimeout(() => heading_.current?.focus(), 0); }} />
    );
  }
  return (
    <form className="space-y-4" data-testid="findItem" onSubmit={(event) => { event.preventDefault(); void begin(); }}>
      {noHome ? <InfoCard tone="warn" title="Add your home to search near it." line="The distance is counted from your home. Nobody sees it." testId="findItem.noHome"><Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link></InfoCard> : null}
      {!saved && household?.existing?.joined ? <JoinedAlready found={household.existing} /> : null}
      <Goal headingRef={heading_} title={heading} line={[`Within ${draft.radius || '?'} miles`, ...(!repeating && draft.by ? [`by ${momentText(fromField(draft.by, zone) ?? new Date())}`] : [])].join(' · ')} open={goal} onToggle={() => setGoal(!goal)} testId="findItem.goal">
        <FieldRow label="One of these" tag={from.tag('query')} note={draft.searchId ? 'From your saved search.' : undefined} hint={hint(said('query'))}>
          {(id) => <input id={id} type="text" autoComplete="off" maxLength={100} placeholder="Standing desk" value={draft.query} onChange={(event) => change({ query: event.target.value })} onBlur={askNow} className={`min-w-0 flex-1 basis-48 ${FIELD}`} data-testid="findItem.query" />}
        </FieldRow>
        <OpenRow label="Kind" value={kindLabel ?? (understood.category ? LISTING_CATEGORIES.find((one) => one.key === understood.category)?.label ?? 'Any' : 'Any')} hint={hint(said('kind'))} testId="findItem.kind">
          <div className={FIELDS}>
            <FieldRow label="Category">
              {(id) => <select id={id} value={draft.category ?? understood.category ?? ''} onChange={(event) => { const next = event.target.value || null; change({ category: next, kind: null }); setUnderstood({ kind: null, category: next }); }} className={`max-w-full ${FIELD}`} data-testid="findItem.category"><option value="">Any</option>{LISTING_CATEGORIES.map((one) => <option key={one.key} value={one.key}>{one.label}</option>)}</select>}
            </FieldRow>
            {kinds.length ? (
              <FieldRow label="Kind">
                {(id) => <select id={id} value={understood.kind ?? ''} onChange={(event) => { const next = event.target.value || null; change({ kind: next, category: understood.category }); setUnderstood({ ...understood, kind: next }); }} className={`max-w-full ${FIELD}`} data-testid="findItem.kindOf">{understood.kind ? null : <option value="">Any</option>}{kinds.map((one) => <option key={one.kind} value={one.kind}>{one.label}</option>)}</select>}
              </FieldRow>
            ) : null}
          </div>
          <Note>I look only among things of this kind.</Note>
        </OpenRow>
        {repeating ? null : <FieldRow label={`${draft.way === 'either' ? 'Pickup or delivery' : WAY_LABELS[draft.way]} by`} tag={from.tag('by')} note={draft.by ? undefined : 'Empty: no day in particular.'} hint={hint(said('by'))}>
          {(id) => <input id={id} type="datetime-local" value={draft.by} onChange={(event) => change({ by: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="findItem.by" />}
        </FieldRow>}
        <FieldRow label="Search within" tag={from.tag('radius_miles')} hint={hint(wrong.radius)}>
          {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" value={draft.radius} onChange={(event) => change({ radius: event.target.value.replace(/\D/g, '').slice(0, 2) })} className={`w-20 text-right ${FIELD}`} data-testid="findItem.radius" />miles</span>}
        </FieldRow>
        {repeating ? null : <FieldRow label="Stop looking" hint={hint(said('until'))}>
          {(id) => <input id={id} type="datetime-local" value={draft.until || toField(back.read?.terms.until, zone)} onChange={(event) => change({ until: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="findItem.until" />}
        </FieldRow>}
        <div className="px-3.5 empty:hidden"><ClockNote zone={zone} where="at your home" /></div>
      </Goal>
      {levels.length > 1 ? <><h2 id="find-item-level" className="sr-only">What can I do for you?</h2><Levels id="find-item-level" levels={levels} value={level} onChange={(next) => change({ level: next })} /></> : null}
      {next && !nextAtButton ? <Note testId="findItem.then">{next.line}</Note> : null}
      <Caption>Your rules</Caption>
      <div className={FIELDS}>
        <FieldRow label={draft.way === 'pickup' ? 'Max total' : 'Max total, delivered'} tag={from.tag('limit_cents')} note="Only you see it." hint={hint(wrong.limit ?? said('limit_cents'))}>
          {(id) => <Dollars id={id} value={draft.limit} onChange={(limit) => change({ limit })} testId="findItem.limit" />}
        </FieldRow>
        <OpenRow label="Must have" tag={from.tag('must')} value={count ? mustLine ?? `${count} ${count === 1 ? 'thing' : 'things'}` : 'Nothing in particular'} hint={hint(must === null && facts ? 'Check the numbers here.' : said('must'))} testId="findItem.must">
          {facts?.length ? <><Note>Only what a seller confirmed counts.{asks ? ' What a listing doesn’t say, I ask.' : ''}</Note><div className={FIELDS}><MustFields facts={facts} must={draft.must} onChange={(next) => change({ must: next })} /></div></> : <Note>{understood.kind ? 'Loading…' : 'Choose what kind of thing it is first.'}</Note>}
        </OpenRow>
        {openOffer ? firstOffer : null}
      </div>
      <Adjust title={negotiating ? undefined : 'Adjust preferences'} line={back.read?.adjust_line} wrong={(back.settled || !readable) && insideWrong}>
        <OneOf label="How do you want it?" options={(['delivery', 'pickup', 'either'] as const).map((value) => ({ value, label: WAY_LABELS[value] }))} value={draft.way} onChange={(way) => change({ way })} testId="findItem.way" />
        {learning && draft.way === 'either' ? (
          <FieldRow label="At the same price">
            {(id) => <select id={id} value={(draft.prefer === undefined ? back.read?.terms.prefer : draft.prefer) ?? ''} onChange={(event) => change({ prefer: (event.target.value || null) as FindDraft['prefer'], learned: draft.learned.filter((one) => one.field !== 'prefer') })} className={`max-w-full ${FIELD}`} data-testid="findItem.prefer"><option value="">Nothing first</option><option value="delivery">Delivery first</option><option value="pickup">Pickup first</option></select>}
          </FieldRow>
        ) : null}
        {used ? <div className="px-3.5 py-2.5">{used}</div> : null}
        <FieldRow label="Condition">
          {(id) => <select id={id} value={draft.condition} onChange={(event) => change({ condition: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="findItem.condition">{CONDITION_CHOICES.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
        </FieldRow>
        <FieldRow label="What matters most">
          {(id) => <select id={id} value={draft.priority} onChange={(event) => change({ priority: event.target.value as FindDraft['priority'] })} className={`max-w-full ${FIELD}`} data-testid="findItem.priority">{PRIORITIES.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
        </FieldRow>
        {draft.priority === 'best_value' ? (
          <OpenRow label="Worth to you" value={back.read?.summary.find((row) => row.label === 'Worth to you')?.value ?? 'Nothing extra'} hint={hint(wrong.worthDelivery ?? wrong.worthToday)} testId="findItem.worth">
            <Note>How much more it may cost and still come first. Never over your total, and nobody else reads it.</Note>
            {draft.way === 'either' ? <FieldRow label="More for delivery">{(id) => <Dollars id={id} value={draft.worthDelivery} onChange={(worthDelivery) => change({ worthDelivery })} testId="findItem.worthDelivery" />}</FieldRow> : null}
            <FieldRow label="More for having it today">{(id) => <Dollars id={id} value={draft.worthToday} onChange={(worthToday) => change({ worthToday })} testId="findItem.worthToday" />}</FieldRow>
          </OpenRow>
        ) : null}
        {negotiating ? (
          <>
            {openOffer ? null : firstOffer}
            <FieldRow label="Last offer" note="My second and last one. It can stay empty." hint={hint(wrong.last ?? said('last_cents'))}>{(id) => <Dollars id={id} value={draft.last} onChange={(last) => change({ last })} testId="findItem.last" />}</FieldRow>
            <FieldRow label="I’d offer more for the same day" note="Up to this much more to have it today. It can stay empty." hint={hint(wrong.sameDay ?? said('same_day_cents'))}>{(id) => <Dollars id={id} value={draft.sameDay} onChange={(sameDay) => change({ sameDay })} testId="findItem.sameDay" />}</FieldRow>
            <div className="p-3"><Choice on={draft.canLoad} title="I can load it" line="Then I may offer that, too." onChange={(canLoad) => change({ canLoad })} testId="findItem.canLoad" /></div>
            <FieldRow label="New sellers a day, at most">{(id) => <select id={id} value={draft.perDay} onChange={(event) => change({ perDay: event.target.value })} className={FIELD} data-testid="findItem.perDay">{PER_DAY.map((n) => <option key={n} value={n}>{n}</option>)}</select>}</FieldRow>
          </>
        ) : null}
        <div className="p-3"><Choice on={asks} title="Ask sellers what their listing doesn’t say" line="A seller reads the question, never who asked it." onChange={(ask) => change({ ask })} testId="findItem.ask" /></div>
        {learning && (!saved || repeating) ? <div className="p-3"><RepeatFields role="buyer" draft={again} always={!!saved} onChange={(part) => { setFailure(null); setAgain((now) => ({ ...now, ...part })); }} problems={problems} /></div> : null}
      </Adjust>
      {learning && back.read?.suggestion ? <SuggestionCard key={back.read.suggestion.seen} suggestion={back.read.suggestion} onStale={back.again} onAnswered={(answer) => { const way = back.read?.suggestion?.id.split(':').pop(); if (answer === 'once' && (way === 'delivery' || way === 'pickup')) change({ prefer: way, learned: [] }); else back.again(); }} /> : null}
      {household ? <WhoseSearch options={household.options} value={whose ?? household.choice} onChange={(next) => { setFailure(null); setWhose(next); }} /> : null}
      {back.read ? <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}><WhatYouGet lines={back.read.get} /><Permission words={back.read} more={[back.read.private_line]} ends={back.read.ends_line} /></div>
        : back.error ? (
          <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="findItem.unread">
            {codeOf(back.error) === 'DEAL_EXISTS' ? <Link href={dealPath(String((back.error as { data?: { rule_id?: string } }).data?.rule_id))} className={TEXT_BUTTON}>Open it</Link> : codeOf(back.error) === 'DEAL_LIMIT' ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : codeOf(back.error) === 'DEAL_CHANGED' ? <button type="button" onClick={onReload} className={TEXT_BUTTON} data-testid="findItem.reload">Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}
          </InfoCard>
        ) : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{readable ? 'Reading it back…' : must === null ? 'Loading what it can have…' : 'Check the amounts above first.'}</p>}
      {back.read?.linked_line ? <Note testId="findItem.linkedLine">{back.read.linked_line}</Note> : null}
      {others.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {tried && back.read && !back.read.card_id && !others.length ? <InfoCard tone="warn" title={problems[0]?.line ?? 'Something above isn’t right yet.'} status testId="findItem.problem" /> : null}
      {failure ? <InfoCard tone="warn" title={failure.words} status testId="findItem.failure">{failure.id ? <Link href={dealPath(failure.id)} className={TEXT_BUTTON}>Open it</Link> : failure.paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : failure.stale ? <button type="button" onClick={onReload} className={TEXT_BUTTON}>Show what’s saved</button> : null}</InfoCard> : null}
      {ends ? <InfoCard tone="warn" title="Saving ends what you allowed." line={`${ends.title}. ${nextAtButton ? next.line : saved?.agreed ? 'What the seller has said yes to stays reserved for you: then you reserve it yourself, or release it.' : `An offer I sent with it is withdrawn, unless its seller says yes first. ${level === 'handle' ? 'You can allow it again right after.' : 'After that I ask you before I agree to anything.'}`}`} testId="findItem.endsPermission" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <div className="space-y-1.5">
        <button type="submit" disabled={working !== null || offline || noHome || !readable || !back.settled} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="findItem.start">{working === 'start' ? 'Saving…' : saved ? 'Use these instructions' : repeating ? 'Start repeating' : 'Start looking'}</button>
        {saved || repeating ? null : <button type="button" onClick={() => { void saveOnly(); }} disabled={working !== null || offline} className={`w-full ${QUIET_BUTTON}`} data-testid="findItem.saveOnly">{working === 'save' ? 'Saving…' : 'Save search only'}</button>}
        {saved || repeating ? null : <p className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">{draft.searchId ? 'Then it stays the alert it is.' : 'An alert keeps the words, the kind of thing, the price and the distance. It doesn’t know what it must have, or by when.'}{(whose ?? household?.choice) === 'home' ? ' It’s just yours.' : ''}</p>}
      </div>
    </form>
  );
}

/** `id`: the search being changed. */
export default function FindItem({ id = null }: { id?: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const params = useSearchParams();
  const search = params.get('search');
  /** A quiet heads-up of theirs that is given to this search (08-private-matches-contract.md, section 4). */
  const watch = params.get('watch');
  const wantsRepeat = params.get('repeat') === '1';
  const allowed = useDealPage(useItemDeals(), pathname, '/app/marketplace');
  const [read, setRead] = useState<{ start: FindDraft; said?: string[]; saved: Saved | null; zone: string | null; repeat: RepeatDraft; repeated: dealLearning.RepeatTerms | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState<{ words: string; full: boolean } | null>(null);
  const [round, setRound] = useState(0);
  const { isOnline } = useOnlineStatus();
  // The connection is back: no tap is needed for that.
  useEffect(() => { if (isOnline && failed) setRound((n) => n + 1); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    setFailed(false); setRefused(null); setRead(null);
    (async () => {
      const now = id ? await dealItems.getItemDeal(id) : null;
      if (now && now.role !== 'buyer') { router.replace(dealPath(now.id)); return; }
      const handed = now || search || watch ? null : takeHanded();
      // "Repeat this" after something went well, or the one that repeats already.
      const kept = now || !wantsRepeat ? null : takeRepeat('buyer');
      // From a card in "Ask Pantopus": with everything it had.
      const asked = now || search || watch || kept ? null : takeAsked('buyer');
      const repeated = (now?.terms as { repeat?: dealLearning.RepeatTerms } | undefined)?.repeat ?? null;
      // What the server would fill in: its defaults, a saved search's own words, or what runs now. It gives no permission.
      const first = await dealItems.previewFind(now ? now.terms : search ? { saved_search_id: search } : watch ? { watch_id: watch } : kept?.terms ?? (asked?.terms as dealItems.BuyerTerms | undefined) ?? handed ?? {}, now ? { id: now.id, revision: now.revision } : null, undefined, repeated);
      const clock = first.terms.zone ?? null;
      if (current) setRead({ said: asked?.said, repeated, repeat: repeated ? repeatDraft(repeated, clock) : { ...(kept ? repeatDraft(kept.repeat, clock) : NO_REPEAT), on: wantsRepeat && !now }, zone: first.terms.zone ?? null, start: { ...findDraft(first.terms, !!now, first.terms.zone ?? null), ...(now?.permission && now.permission.state !== 'none' ? { level: 'handle' as const } : {}) }, saved: now ? { id: now.id, revision: now.revision, permission: now.permission, agreed: now.offers.some((offer) => ['accepted', 'completed'].includes(offer.status)) } : null });
    })().catch((error) => {
      if (!current) return;
      // It runs already: that one is what they mean.
      const same = codeOf(error) === 'DEAL_EXISTS' ? (error as { data?: { rule_id?: string } }).data?.rule_id : null;
      if (same) { toast.info('You already have this search.'); router.replace(dealPath(same)); return; }
      if (codeOf(error) === 'DEALS_OFF') void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] });
      if (['DEAL_LIMIT', 'SEARCH_NOT_FOUND', 'WATCH_NOT_FOUND', 'WATCH_TO_BORROW'].includes(codeOf(error) ?? '')) setRefused({ words: reasonOf(error), full: codeOf(error) === 'DEAL_LIMIT' }); else setFailed(true);
    });
    return () => { current = false; };
  }, [allowed, id, search, watch, wantsRepeat, round, router, client]);
  return (
    <PageFrame title={id ? 'Change search' : 'Buy with Pantopus'} back={id ? dealPath(id) : TAKEN_CARE_OF_PATH} testId="findItem.screen">
      {read ? <FindForm key={read.saved?.revision ?? 0} {...read} onDone={(rule, allows) => router.replace(allows ? allowPath(rule) : dealPath(rule))} onReload={() => setRound((n) => n + 1)} />
        : refused ? <InfoCard tone="plain" title={refused.words} status testId="findItem.refused"><Link href={refused.full ? TAKEN_CARE_OF_PATH : savedHref('searches')} className={TEXT_BUTTON}>{refused.full ? 'Open Taken care of' : 'Your saved searches'}</Link></InfoCard>
          : failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={false} onRetry={() => setRound((n) => n + 1)} testId="findItem.error" />
            : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
