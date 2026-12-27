'use client';

// "Find work with Pantopus" (drawing 77A; 17-founder-review.md, 1.3 and 2.1): which jobs and when in the goal's own line, one level out of three, a few
// rules, the rest in one closed row, and the whole permission above the button. The defaults, the levels, the permission and the
// problems are the server's; nothing looks for work until "Start looking" is pressed. The same form changes a search. "Handle everything"
// is never chosen at first, and never carried into something that repeats (contract 09, section 3).

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { deals, type dealLearning } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useDealAgent, useLearning, useNegotiation } from '@/lib/takenCareOf';
import { previewAsking } from './adult';
import { useDealPage } from './guard';
import { DEAL_KEY } from './keys';
import Categories from './learn/Categories';
import { takeRepeat } from './learn/handed';
import RepeatFields from './learn/RepeatFields';
import { NO_REPEAT, repeatDraft, repeatTerms, repeatWrong, type RepeatDraft } from './learn/repeat';
import SuggestionCard from './learn/SuggestionCard';
import UsedHere from './learn/Uses';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OpenRow, SheetButtons, Stepper, centsOf, toProblem } from './parts';
import { useMe } from '@/lib/me';
import { forgetWayBack } from '@/components/verify/wayBack';
import { dropDraft, readDraft, saveDraft } from './drafts';
import { FIND_WORK_PATH, dealPath } from './paths';
import Permission, { Levels, samePermission, useReadBack } from './Permission';
import { takeAsked } from './asked';
import { Adjust, Goal, WhatYouGet, useFirstOffer, useSaid } from './sheet';
import { fromField, toField } from './times';
import WindowFields, { windowText, windowsProblem } from './WindowFields';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, hasRunOut, isRefusal, reasonOf } from './words';

/** The allowance the search starts from. */
const TRIP_MINUTES = 30;

/** As typed. */
interface Search {
  categories: string[]; radius: string; windows: deals.WorkWindow[]; rate: string;
  /** Off: travel isn't counted. */
  estimates: boolean; trip: string; perMile: string; buffer: string;
  /** "2027-01-08": the last day. */
  until: string;
  level: deals.Level;
  /** By the hour, after the fee, travel and costs: the first offer and the last one. */
  aim: string; least: string;
  /** What they do and bring: Pantopus promises nothing else. */
  covers: string[]; setup: string; starts: boolean; perDay: string;
  /** With "Handle everything": how many jobs at most. */
  mostJobs: number;
  /** Which fields came from a remembered preference. */
  learned: deals.Learned[];
}
const PER_DAY = ['1', '2', '3', '4', '5'];
const dollars = (cents: number | null | undefined) => (cents ? String(cents / 100) : '');
/** Their travel is off when both of its numbers are none: a search is never without a trip by accident. */
const typed = (terms: deals.HelperTerms, saved: boolean): Search => ({
  categories: terms.categories, radius: String(terms.radius_miles), windows: terms.windows, rate: terms.min_net_cents_per_hour ? String(terms.min_net_cents_per_hour / 100) : '',
  estimates: !saved || terms.trip_minutes > 0 || terms.cents_per_mile > 0, trip: String(terms.trip_minutes || TRIP_MINUTES), perMile: terms.cents_per_mile ? (terms.cents_per_mile / 100).toFixed(2) : '', buffer: String(terms.buffer_minutes), until: toField(terms.until).slice(0, 10),
  level: saved && terms.auto ? 'handle' : terms.level === 'negotiate' ? 'negotiate' : 'assist', aim: dollars(terms.target_cents_per_hour), least: dollars(terms.last_cents_per_hour), covers: terms.covers ?? [], setup: String(terms.other_minutes ?? 0), starts: terms.start_talks ?? true, perDay: String(terms.per_day ?? 3),
  mostJobs: terms.auto?.most_jobs ?? 1, learned: terms.learned ?? [],
});
/** `was`: the end as it is saved; only another day changes it. */
const termsOf = (search: Search, was: string | null): deals.HelperTerms => ({
  ...(search.learned.length ? { learned: search.learned } : {}),
  // Left out with the first level: what they do and bring is asked only where something is promised for them.
  ...(search.level === 'assist' ? { level: 'assist' as const } : {
    level: search.level, ...(search.level === 'handle' ? { auto: { most_jobs: search.mostJobs } } : {}),
    target_cents_per_hour: search.aim.trim() ? centsOf(search.aim) : null, last_cents_per_hour: search.least.trim() && (search.aim.trim() || search.level === 'negotiate') ? centsOf(search.least) : null, covers: search.covers, other_minutes: Number(search.setup) || 0, start_talks: search.starts, per_day: Number(search.perDay) || 3,
  }),
  categories: search.categories, radius_miles: Number(search.radius) || 0, windows: search.windows, min_net_cents_per_hour: search.rate.trim() ? centsOf(search.rate) : null,
  trip_minutes: search.estimates ? Number(search.trip) || 0 : 0, cents_per_mile: search.estimates ? Math.round((Number(search.perMile) || 0) * 100) : 0, buffer_minutes: Number(search.buffer) || 0,
  until: was && toField(was).slice(0, 10) === search.until ? was : fromField(`${search.until}T21:00`)?.toISOString() ?? null,
});

function Availability({ id, search, onSave, onBack }: { id: string; search: Search; onSave: (windows: deals.WorkWindow[], until: string) => void; onBack: () => void }) {
  const [windows, setWindows] = useState(search.windows);
  const [until, setUntil] = useState(search.until);
  const wrong = windowsProblem(windows, 'Say when you’re available.') ?? (!until ? 'Choose the last day.' : null);
  return (
    <form className="space-y-4" data-testid="availability" onSubmit={(event) => { event.preventDefault(); /* The form behind the sheet hears it too: saving the times must never start the search. */ event.stopPropagation(); if (!wrong) onSave(windows, until); }}>
      <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">When can you work?</h2>
      <WindowFields windows={windows} onChange={setWindows} added={{ days: [], from: '18:00', to: '21:00' }} testId="availability" />
      <div className={FIELDS}>
        <FieldRow label="Search ends">{(field) => <input id={field} type="date" value={until} onChange={(event) => setUntil(event.target.value)} className={FIELD} data-testid="availability.until" />}</FieldRow>
      </div>
      {wrong ? <InfoCard tone="warn" title={wrong} status /> : null}
      <SheetButtons>
        <button type="submit" disabled={!!wrong} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="availability.save">Save</button>
        <button type="button" onClick={onBack} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </SheetButtons>
    </form>
  );
}

const number = (text: string, most: number) => /^\d+$/.test(text) && Number(text) <= most;

/** Which of the server's fields each of the form's own is. */
const FIELD_OF = { categories: 'categories', radius: 'radius_miles', windows: 'windows', rate: 'min_net_cents_per_hour' };

/** What somebody had typed when they left to get verified: on this device alone, and once. */
interface KeptSearch { revision: number; search: Search; again: RepeatDraft }
const keptName = (id: string | null) => `work.${id ?? 'new'}`;

function SearchForm({ user, start: read, said: filled, uses, suggestion, repeat: firstRepeat, repeated, saved, home, levels, most, onDone, onReload }: { user: string | null; /** Filled in by what they said in the assistant. */ said?: string[]; uses: dealLearning.Used[]; suggestion: dealLearning.Suggestion | null; /** "Repeat this": its row, and what is saved of it. */ repeat: RepeatDraft; repeated: (dealLearning.RepeatTerms & { zone?: string }) | null; /** How many jobs "Handle everything" may be for. */ most: number; onReload: () => void; levels: deals.LevelChoice[] | null; start: Search; saved: { id: string; revision: number; until: string | null } | null; /** Without one there is nothing to search near. */ home: boolean; onDone: (id: string) => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const name = keptName(saved?.id ?? null);
  const revision = saved?.revision ?? 0;
  const [kept] = useState(() => { const was = user ? readDraft<KeptSearch>(name, user)?.data : null; return was?.revision === revision ? was : null; });
  useEffect(() => { dropDraft(name); forgetWayBack(); }, [name]);
  const start = kept?.search ?? read;
  const [typedNow, setSearch] = useState(start);
  // With its switch off there is only the one way to be helped.
  const negotiation = useNegotiation().on;
  const learning = useLearning().on;
  const [again, setAgain] = useState(kept?.again ?? firstRepeat);
  const repeating = learning && again.on;
  // It repeats: such a yes as "Handle everything" is for one search, so it falls back to the one before it.
  const level: deals.Level = !negotiation && typedNow.level === 'negotiate' ? 'assist' : repeating && typedNow.level === 'handle' ? (typedNow.aim.trim() ? 'negotiate' : 'assist') : typedNow.level;
  const search: Search = { ...typedNow, level };
  const handling = level === 'handle';
  /** It speaks or agrees for them: then it has to know what they do and bring. */
  const negotiating = level !== 'assist';
  /** Which jobs, how far and when: closed once it says something. */
  const [goal, setGoal] = useState(!start.categories.length);
  const [tried, setTried] = useState(false);
  const [when, setWhen] = useState(false);
  const [problems, setProblems] = useState<deals.DealProblem[]>([]);
  const [failure, setFailure] = useState<{ words: string; id?: string; stale?: boolean; paused?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const from = useSaid(filled, FIELD_OF);
  const change = (part: Partial<Search>) => { setProblems([]); setFailure(null); from.changed(part); setSearch((now) => ({ ...now, ...part })); };
  const said = (...fields: string[]) => problems.find((problem) => fields.includes(problem.field ?? ''))?.line;
  /** What can't be read as it is typed. What the server says about the rest stands at the same fields, and doesn't stop another try. */
  const bad = {
    radius: !number(search.radius, 50) || Number(search.radius) < 1 ? 'From 1 to 50 miles.' : undefined,
    rate: search.rate.trim() && (centsOf(search.rate) === null || (centsOf(search.rate) as number) > 100000) ? 'Check this amount.' : undefined,
    trip: search.estimates && !number(search.trip, 480) ? 'Up to 480 minutes.' : undefined,
    perMile: search.estimates && !(Number(search.perMile || '0') >= 0 && Number(search.perMile || '0') <= 10) ? 'Up to $10 a mile.' : undefined,
    buffer: !number(search.buffer, 480) ? 'Up to 480 minutes.' : undefined,
    aim: negotiating && search.aim.trim() && centsOf(search.aim) === null ? 'Check this amount.' : undefined, least: negotiating && search.least.trim() && centsOf(search.least) === null ? 'Check this amount.' : undefined,
    setup: negotiating && !number(search.setup, 480) ? 'Up to 480 minutes.' : undefined,
  };
  const wrong = {
    radius: bad.radius ?? said('radius_miles'), rate: bad.rate ?? said('min_net_cents_per_hour'), trip: bad.trip ?? said('trip_minutes'), perMile: bad.perMile ?? said('cents_per_mile'), buffer: bad.buffer ?? said('buffer_minutes'),
    aim: bad.aim, least: bad.least, setup: bad.setup ?? (negotiating ? said('other_minutes') : undefined),
  };
  const readable = !Object.values(bad).some(Boolean) && !(repeating && Object.keys(repeatWrong(again)).length);
  // Read back as it is written: what it may do stands above the button, and only that can be turned on.
  const terms = termsOf(search, saved?.until ?? null);
  const clock = repeating ? repeatTerms(again, repeated?.zone ?? null, repeated) : null;
  const back = useReadBack(readable ? JSON.stringify([terms, saved, clock]) : null, () => deals.previewSearch(terms, saved, clock, from.left));
  const options = back.read?.covers_options ?? [];
  const covered = options.flatMap((group) => group.items).filter((item) => search.covers.includes(item.key)).map((item) => item.label);
  const live = (field: string, filled: boolean) => (tried || filled ? back.read?.problems.find((problem) => problem.field === field)?.line : undefined) ?? said(field);
  // The first offer comes from the typical price, or they say it: then it stands among the rules.
  const first = useFirstOffer(search.aim, level === 'negotiate' && back.read && back.settled ? back.read.suggested?.target_cents_per_hour ?? null : undefined, level === 'handle', (aim) => change({ aim }));
  const asking = level === 'negotiate' && first.asked;
  const last = fromField(`${search.until}T21:00`);
  const others = problems.filter((problem) => !['categories', 'radius_miles', 'windows', 'until', 'min_net_cents_per_hour', 'trip_minutes', 'cents_per_mile', 'buffer_minutes', ...(negotiating ? ['target_cents_per_hour', 'last_cents_per_hour', 'other_minutes', 'covers'] : []), ...(handling ? ['auto'] : [])].includes(problem.field ?? ''));
  const find = async () => {
    if (working || !readable) return;
    setTried(true);
    if (!search.categories.length) { setGoal(true); setProblems([{ field: 'categories', line: 'Choose at least one kind of job.' }]); toProblem('findWork'); return; }
    setWorking(true); setProblems([]); setFailure(null);
    try {
      const shown = back.settled ? back.read : null;
      const preview = shown?.card_id && Date.parse(shown.expires_at ?? '') > Date.now() + 60_000 ? shown : await previewAsking(() => deals.previewSearch(terms, saved, clock, from.left));
      if (preview.card_id && !samePermission(back.read, preview)) { back.again(); setFailure({ words: 'What I may do has changed. Read it once more.' }); return; }
      if (!preview.card_id) {
        setProblems(preview.problems);
        if (preview.problems.some((problem) => ['categories', 'radius_miles', 'windows', 'until'].includes(problem.field ?? ''))) setGoal(true);
        toProblem('findWork');
        return;
      }
      const rule = await deals.startDeal(preview.card_id);
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      toast.success(repeating ? (saved ? 'Saved. It goes on with these.' : 'It repeats from now on. You say yes to each job.') : saved ? 'Saved. I’m looking with these from now on.' : handling ? 'I’m looking. I say yes only inside what you allowed.' : negotiating ? 'I’m looking. You send every bid yourself.' : 'I’m looking. You choose which jobs to apply for.');
      onDone(rule.id);
    } catch (error) {
      if (hasRunOut(error)) back.again();
      setFailure({ words: reasonOf(error), id: codeOf(error) === 'DEAL_EXISTS' ? (error as { data?: { rule_id?: string } }).data?.rule_id : undefined, stale: codeOf(error) === 'DEAL_CHANGED', paused: codeOf(error) === 'PAUSED_ALL' });
    } finally {
      setWorking(false);
    }
  };
  const small = (label: string, key: 'radius' | 'trip' | 'buffer' | 'setup', unit: string, hint?: string, off = false) => (
    <FieldRow label={label} hint={hint}>
      {(field) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={field} inputMode="numeric" autoComplete="off" disabled={off} value={search[key]} aria-describedby={`${field}-unit`} onChange={(event) => change({ [key]: event.target.value.replace(/\D/g, '').slice(0, 3) })} className={`w-20 text-right disabled:opacity-60 ${FIELD}`} data-testid={`findWork.${key}`} /><span id={`${field}-unit`}>{unit}</span></span>}
    </FieldRow>
  );
  const hourly = (label: string, key: 'aim' | 'least', note: string, hint?: string, tag?: string, off = false) => (
    <FieldRow label={label} tag={tag} note={note} hint={hint ? <span data-problem>{hint}</span> : undefined}>
      {(field) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><span aria-hidden>$</span><input id={field} inputMode="decimal" autoComplete="off" disabled={off} placeholder={key === 'aim' && !handling ? '' : 'None'} value={off ? '' : search[key]} aria-describedby={`${field}-unit`} onChange={(event) => change({ [key]: event.target.value.replace(/[^\d.]/g, '').slice(0, 7) })} className={`w-20 text-right ${FIELD}`} data-testid={`findWork.${key}`} /><span id={`${field}-unit`}>/ hour</span></span>}
    </FieldRow>
  );
  /** With "Handle everything" a last offer counts only after a first one of their own. */
  const noFirst = handling && !search.aim.trim();
  const coversRow = (
    <OpenRow long label="What I do and bring" value={covered.length ? covered.join(' · ') : 'Choose'} hint={live('covers', false) ? <span data-problem>{live('covers', false)}</span> : undefined} testId="findWork.covers">
      {options.length ? <Note>I never promise anything you don’t tick.</Note> : <Note>{search.categories.length ? back.error ? 'It can’t be loaded right now.' : back.settled ? 'These kinds of jobs have no list. I only say what the task says.' : 'Loading…' : 'Choose what kinds of jobs first.'}</Note>}
      {options.map((group) => (
        <div key={group.category} role="group" aria-label={group.category} className="space-y-2">
          <Caption>{group.category}</Caption>
          {group.items.map((item) => <Choice key={item.key} on={search.covers.includes(item.key)} title={item.label} onChange={(on) => change({ covers: on ? [...search.covers, item.key] : search.covers.filter((key) => key !== item.key) })} testId={`findWork.covers.${item.key}`} />)}
        </div>
      ))}
    </OpenRow>
  );
  const firstOffer = hourly('First offer', 'aim', first.from?.line ?? (handling ? 'It can stay empty: then I only say yes to posted prices.' : 'By the hour, after the fee, travel and costs.'), wrong.aim ?? live('target_cents_per_hour', !!search.aim.trim()), first.from?.label);
  const insideWrong = !!(wrong.trip ?? wrong.perMile ?? wrong.buffer ?? wrong.setup ?? wrong.least) || (!asking && !!(wrong.aim ?? (negotiating ? live('target_cents_per_hour', !!search.aim.trim()) : undefined))) || (handling && !!live('trip_minutes', false));
  const shownSuggestion = learning ? back.read?.suggestion ?? suggestion : null;
  const payout = [...problems, ...(back.read?.problems ?? [])].some((problem) => problem.code === 'payout_onboarding_required');
  const unverified = !!back.read?.problems.some((problem) => problem.field === 'auto' && problem.blocked?.needs?.length);
  const offered = (back.read?.levels ?? levels ?? []).filter((one) => (negotiation || one.id !== 'negotiate') && !(repeating && one.id === 'handle'));
  return (
    <form className="space-y-4" data-testid="findWork" onSubmit={(event) => { event.preventDefault(); void find(); }}>
      {home ? null : <InfoCard tone="warn" title="Add your home to search near it." line="The distance is counted from your home. Nobody sees it." testId="findWork.noHome"><Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link></InfoCard>}
      <Goal title={search.categories.join(' · ') || 'Which jobs fit?'} line={[...search.windows.map((one) => windowText(one)), `within ${search.radius || '?'} miles`, ...(last && !repeating ? [`until ${last.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`] : [])].join(' · ')} open={goal} onToggle={() => setGoal(!goal)} testId="findWork.goal">
        <Categories value={search.categories} onChange={(categories) => change({ categories, learned: search.learned.filter((one) => one.field !== 'categories') })} hint={said('categories')} open={!start.categories.length} testId="findWork.categories" />
        {search.learned.some((one) => one.field === 'categories') ? <div className="px-3.5 py-2.5"><UsedHere uses={back.read?.uses ?? uses} field="categories" /></div> : null}
        {small('Within', 'radius', 'miles', wrong.radius)}
        <button type="button" onClick={() => setWhen(true)} className="flex min-h-[60px] w-full flex-wrap items-center justify-between gap-x-4 px-3.5 py-2 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500" data-testid="findWork.available">
          <span className="text-[15px] text-app-text">When you can work</span>
          <span className="flex items-center gap-1 text-right text-[15px] font-semibold text-app-text"><span>{search.windows.map((one, i) => <span key={i} className="block">{windowText(one)}</span>)}</span><ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" strokeWidth={2.25} /></span>
        </button>
        {said('windows', 'until') ? <p role="alert" className="px-3.5 py-2 text-[14px] font-semibold text-app-warning" data-testid="findWork.whenProblem">{said('windows', 'until')}</p> : null}
      </Goal>
      {offered.length > 1 ? <><h2 id="find-work-level" className="sr-only">What can I do for you?</h2><Levels id="find-work-level" levels={offered} value={level} onChange={(next) => change({ level: next })} verify={{ back: saved ? `${dealPath(saved.id)}/edit` : FIND_WORK_PATH, onLeave: () => { if (user) saveDraft<KeptSearch>(name, user, { revision, search: typedNow, again }); } }} /></> : null}
      <Caption>Your rules</Caption>
      <div className={FIELDS}>
        <FieldRow label="Minimum net rate" tag={from.tag('min_net_cents_per_hour')} note="After the fee, travel and costs. Only you see it." hint={wrong.rate ?? (handling && live('min_net_cents_per_hour', false) ? <span data-problem>{live('min_net_cents_per_hour', false)}</span> : undefined)}>
          {(field) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><span aria-hidden>$</span><input id={field} inputMode="decimal" autoComplete="off" placeholder="None" value={search.rate} aria-describedby={`${field}-unit`} onChange={(event) => change({ rate: event.target.value.replace(/[^\d.]/g, '').slice(0, 7) })} className={`w-20 text-right ${FIELD}`} data-testid="findWork.rate" /><span id={`${field}-unit`}>/ hour</span></span>}
        </FieldRow>
        {handling ? <FieldRow label="Jobs, at most">{(field) => <Stepper id={field} value={search.mostJobs} most={most} name="jobs" onChange={(mostJobs) => change({ mostJobs })} testId="findWork.mostJobs" />}</FieldRow> : null}
        {negotiating ? coversRow : null}
        {asking ? firstOffer : null}
      </div>
      <Adjust title={negotiating ? undefined : 'Adjust travel'} line={back.read?.adjust_line} wrong={(back.settled || !readable) && insideWrong}>
        {negotiating ? (
          <>
            {asking ? null : firstOffer}
            {hourly('Last offer', 'least', noFirst ? 'Only with a first offer: then I negotiate too.' : 'My second and last one. It can stay empty.', noFirst ? undefined : wrong.least ?? live('last_cents_per_hour', !!search.least.trim()), undefined, noFirst)}
            {small('Setup and disposal time', 'setup', 'min', wrong.setup)}
          </>
        ) : null}
        <div className="p-3"><Choice on={search.estimates} title="Count my travel" line={`Start with twice the straight-line distance.${handling ? '' : ' You can edit the trip before you bid.'}`} onChange={(estimates) => change({ estimates })} testId="findWork.estimates" /></div>
        {small('Round-trip time allowance', 'trip', 'min', wrong.trip ?? (handling ? live('trip_minutes', false) : undefined), !search.estimates)}
        <FieldRow label="Cost per mile" hint={wrong.perMile}>
          {(field) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><span aria-hidden>$</span><input id={field} inputMode="decimal" autoComplete="off" placeholder="None" disabled={!search.estimates} value={search.perMile} onChange={(event) => change({ perMile: event.target.value.replace(/[^\d.]/g, '').slice(0, 5) })} className={`w-20 text-right disabled:opacity-60 ${FIELD}`} data-testid="findWork.perMile" /></span>}
        </FieldRow>
        {small('Time between jobs', 'buffer', 'min', wrong.buffer)}
        {negotiating ? (
          <>
            <div className="p-3"><Choice on={search.starts} title="Start discussions for me" line={search.starts ? undefined : 'Off: I only find jobs.'} onChange={(starts) => change({ starts })} testId="findWork.starts" /></div>
            {search.starts ? (
              <FieldRow label="New discussions a day, at most">
                {(field) => <select id={field} value={search.perDay} onChange={(event) => change({ perDay: event.target.value })} className={FIELD} data-testid="findWork.perDay">{PER_DAY.map((n) => <option key={n} value={n}>{n}</option>)}</select>}
              </FieldRow>
            ) : null}
          </>
        ) : null}
      </Adjust>
      {learning && (!saved || repeating) ? <RepeatFields role="helper" draft={again} always={!!saved} onChange={(part) => { setFailure(null); setProblems([]); setAgain((now) => ({ ...now, ...part })); }} problems={[...problems, ...(back.read?.problems ?? [])]} /> : null}
      {shownSuggestion ? <SuggestionCard key={shownSuggestion.seen} suggestion={shownSuggestion} onStale={back.again} onAnswered={(answer) => { const kind = shownSuggestion.id.split(':').pop(); if (answer !== 'no' && kind && !search.categories.includes(kind)) change({ categories: [...search.categories, kind] }); }} /> : null}
      {/* Without both verified, the card in the place of the choice says it. */}
      {handling && live('auto', true) && !unverified ? <InfoCard tone="warn" title={String(live('auto', true))} status testId="findWork.autoProblem">{payout ? <Link href="/app/settings/payments" className={TEXT_BUTTON}>Open your Wallet</Link> : null}</InfoCard> : null}
      {back.read ? (
        <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}>
          <WhatYouGet lines={back.read.get} />
          <Permission words={back.read} ends={back.read.ends_line} mark={(line) => !!back.read?.terms.auto && /^Say yes /.test(line)} />
        </div>
      ) : back.error ? <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="findWork.unread">{codeOf(back.error) === 'DEAL_EXISTS' ? <Link href={dealPath(String((back.error as { data?: { rule_id?: string } }).data?.rule_id))} className={TEXT_BUTTON}>Open it</Link> : codeOf(back.error) === 'DEAL_LIMIT' ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : codeOf(back.error) === 'DEAL_CHANGED' ? <button type="button" onClick={onReload} className={TEXT_BUTTON} data-testid="findWork.reloadUnread">Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
        : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{readable ? 'Reading them back…' : 'Check the amounts above first.'}</p>}
      {others.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {failure ? <InfoCard tone="warn" title={failure.words} status testId="findWork.failure">{failure.id ? <Link href={dealPath(failure.id)} className={TEXT_BUTTON}>Open it</Link> : failure.paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : failure.stale ? <button type="button" onClick={onReload} className={TEXT_BUTTON} data-testid="findWork.reload">Show what’s saved</button> : null}</InfoCard> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <button type="submit" disabled={working || offline || !home || !readable || !back.settled} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="findWork.find">{working ? 'Saving…' : saved ? 'Use these instructions' : repeating ? 'Start repeating' : 'Start looking'}</button>
      <DecisionSheet onClose={() => setWhen(false)} opened={when ? { kind: 'other', name: 'availability', body: (id) => <Availability id={id} search={search} onBack={() => setWhen(false)} onSave={(windows, until) => { change({ windows, until }); setWhen(false); }} /> } : null} />
    </form>
  );
}

/** `id`: the search being changed. */
export default function FindWork({ id = null }: { id?: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const wantsRepeat = useSearchParams().get('repeat') === '1';
  const allowed = useDealPage(useDealAgent(), pathname, '/app/gigs');
  const [read, setRead] = useState<{ start: Search; said?: string[]; saved: { id: string; revision: number; until: string | null } | null; home: boolean; levels: deals.LevelChoice[] | null; most: number; uses: dealLearning.Used[]; suggestion: dealLearning.Suggestion | null; repeat: RepeatDraft; repeated: dealLearning.RepeatTerms | null } | null>(null);
  const me = useMe();
  const [failed, setFailed] = useState(false);
  /** As many as there can be: one has to end before a search can be written. */
  const [full, setFull] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const { isOnline } = useOnlineStatus();
  // The connection is back: no tap is needed for that.
  useEffect(() => { if (isOnline && failed) setRound((n) => n + 1); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    setFailed(false); setFull(null);
    (async () => {
      const now = id ? await deals.getDeal(id) : null;
      if (now && now.role !== 'helper') { router.replace(dealPath(now.id)); return; }
      // What the server would fill in: its defaults, or what is saved. It gives no permission.
      const repeated = (now?.terms as { repeat?: dealLearning.RepeatTerms } | undefined)?.repeat ?? null;
      const kept = now || !wantsRepeat ? null : takeRepeat('helper');
      const asked = now || kept ? null : takeAsked('helper');
      const first = await deals.previewSearch(now ? now.terms : ((kept ?? asked)?.terms as Partial<deals.HelperTerms> | undefined) ?? {}, now ? { id: now.id, revision: now.revision } : null, repeated);
      if (current) setRead({ said: asked?.said, start: typed(first.terms, !!now), saved: now ? { id: now.id, revision: now.revision, until: now.terms.until } : null, home: !first.problems.some((problem) => problem.field === 'radius_miles'), levels: first.levels ?? null, most: first.automatic?.most ?? 1, uses: first.uses ?? [], suggestion: first.suggestion ?? null, repeated, repeat: repeated ? repeatDraft(repeated, repeated.zone ?? null) : { ...(kept ? repeatDraft(kept.repeat, null) : NO_REPEAT), on: wantsRepeat && !now } });
    })().catch((error) => {
      if (!current) return;
      if (codeOf(error) === 'DEALS_OFF') void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] });
      if (codeOf(error) === 'DEAL_LIMIT') setFull(reasonOf(error)); else setFailed(true);
    });
    return () => { current = false; };
  }, [allowed, id, wantsRepeat, round, router, client]);
  return (
    <PageFrame title={id ? 'Change search' : 'Find work with Pantopus'} back={id ? dealPath(id) : TAKEN_CARE_OF_PATH} testId="findWork.screen">
      {read && !me.isLoading ? <SearchForm key={read.saved?.revision ?? 0} {...read} user={me.data?.id ?? null} onDone={(rule) => router.replace(dealPath(rule))} onReload={() => { setRead(null); setRound((n) => n + 1); }} />
        : full ? <InfoCard tone="plain" title={full} status testId="findWork.full"><Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link></InfoCard>
        : failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={false} onRetry={() => setRound((n) => n + 1)} testId="findWork.error" />
          : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}

