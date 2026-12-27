'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Check, MessageSquare, Pencil, Repeat, ShoppingBag } from 'lucide-react';
import { dispatch as dispatchApi } from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { dispatchErrorText, dispatchKeys, putDispatch, putRefusalDispatch } from '@/lib/dispatch';
import { launchFeatures } from '@/lib/featureFlags';
import { BusinessFace } from './ScopeSummary';
import PeopleAsk, { CrewDayJoin, PARTS, WhenPicker, dayFromToday, windowOf } from './help/PeopleAsk';

// At most this many businesses hear about one ask (spec §4 2A: "the top 2–3"; the route takes 1–3).
const MAX_INVITES = 3;

type Window = 'any' | 'week' | 'two_weeks';
const WINDOWS: { key: Window; label: string; days: number | null }[] = [
  { key: 'any', label: 'Any time', days: null },
  { key: 'week', label: 'This week', days: 7 },
  { key: 'two_weeks', label: 'Next 2 weeks', days: 14 },
];

function windowFor(key: Window): dispatch.DispatchWindow | null {
  const choice = WINDOWS.find((w) => w.key === key);
  if (!choice?.days) return null;
  const start = new Date();
  const end = new Date(start.getTime() + choice.days * 24 * 60 * 60 * 1000);
  return { start_at: start.toISOString(), end_at: end.toISOString(), label: choice.label };
}

/** "You paid them $180.00 in Nov 2025" from the server's own text and date. */
function paidBeforeLine(c: dispatch.BusinessCandidate): string | null {
  const paid = c.paid_before;
  if (!paid?.last_paid_text) return null;
  const at = paid.last_paid_at ? new Date(paid.last_paid_at) : null;
  const when = at && Number.isFinite(at.getTime()) ? ` in ${at.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` : '';
  return `You paid them ${paid.last_paid_text}${when}${paid.job_title ? ` for ${paid.job_title.toLowerCase()}` : ''}`;
}

/**
 * The draft, before anything is sent (spec §4 2A steps 2–3): a shop that sells it (Wave D's own page), the business
 * this person paid before (one tap), or the 2–3 businesses the server suggests, for the person to approve. Nothing
 * reaches a business until they press Send. With nobody to suggest, a calm ask on Pulse instead of an empty list
 * (D2-INV-4), and "Post a task" while Open Gigs is on: paid help from people nearby is Gigs' (the founder, 2026-12-23).
 */
export default function DispatchPicker({ answer }: { answer: dispatch.DispatchDraftAnswer }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const value = answer.dispatch;
  const candidates = useMemo(() => (answer.candidates_preview ?? []).filter(dispatchApi.isBusinessCandidate), [answer]);
  const people = (answer.candidates_preview ?? []).find(dispatchApi.isPeopleCount) ?? null;
  const peopleAsk = !!people && people.eligible_count >= 3 && (answer.suggested_route === 'favor' || answer.suggested_route === 'individual_paid');
  const rebook = answer.suggested_route === 'direct_rebook' && candidates[0]?.paid_before ? candidates[0] : null;
  const crewGroup = answer.crew_day?.group_id ?? null;
  const crewBusiness = crewGroup ? answer.crew_day?.business?.id ?? null : null;
  // The business they used before stays in the list, so it can be compared beside the others; the crew of a Crew Day
  // they can join is never the second choice (it is the first).
  const others = useMemo(() => (crewBusiness ? candidates.filter((c) => c.business.id !== crewBusiness) : candidates), [candidates, crewBusiness]);
  const shop = answer.storefront_handoff?.username ? answer.storefront_handoff : null;
  const firstPicks = (): Set<string> => {
    const preselected = others.filter((c) => c.preselected).map((c) => c.business.id);
    // A rebook preselects only that business: asking others instead starts from it and the next ones.
    const base = preselected.length > 1 || !rebook ? preselected : others.map((c) => c.business.id);
    return new Set((base.length ? base : others.map((c) => c.business.id)).slice(0, MAX_INVITES));
  };
  const [picked, setPicked] = useState<Set<string>>(firstPicks);
  const [when, setWhen] = useState<Window>('any');
  // The list opens at once unless something better comes first: one-tap rebook, a shop, a Crew Day to join, people near you.
  const listFirst = !rebook && !shop && !crewGroup && !peopleAsk;
  const [showOthers, setShowOthers] = useState(listFirst);
  // A Crew Day (2B): one business, one set day, and homes near you may join the same visit.
  const [crewDay, setCrewDay] = useState(false);
  // A Crew Day is one day, 12 hours at most, within five days (2B.11): a home's card hold lasts seven.
  const [crewDayDate, setCrewDayDate] = useState(dayFromToday(1));
  const [crewPart, setCrewPart] = useState<(typeof PARTS)[number]['key']>('morning');
  const [editing, setEditing] = useState(false);
  const [summary, setSummary] = useState(value.scope?.summary ?? '');
  // Until the person changes something, the picks, the list and the words follow what the server answered (the page
  // can open from a cached copy before the whole draft answer arrives).
  const touched = useRef({ picks: false, list: false, summary: false });
  const candidatesKey = others.map((c) => c.business.id).join(',');
  useEffect(() => {
    if (!touched.current.picks) {
      setPicked(firstPicks());
    } else {
      // Drop any previously checked business that disappeared on refetch so the count and send payload stay in step.
      const valid = new Set(others.map((c) => c.business.id));
      setPicked((now) => {
        const kept = [...now].filter((id) => valid.has(id));
        return kept.length === now.size ? now : new Set(kept);
      });
    }
    if (!touched.current.list) setShowOthers(listFirst);
  // firstPicks reads the same candidates the key names.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidatesKey, listFirst]);
  useEffect(() => {
    if (!touched.current.summary) setSummary(value.scope?.summary ?? '');
  }, [value.scope?.summary]);
  const [busy, setBusy] = useState<'send' | 'rebook' | 'cancel' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const canRoute = value.actions?.route !== false;

  const toggle = (id: string) => {
    touched.current.picks = true;
    setProblem(null);
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_INVITES) next.add(id);
      return next;
    });
  };

  const send = async (ids: string[], kind: 'send' | 'rebook') => {
    if (busy || ids.length === 0) return;
    setBusy(kind);
    setProblem(null);
    try {
      const crewNow = crewDay && kind === 'send' && ids.length === 1;
      const wanted = crewNow ? windowOf(crewDayDate, PARTS.find((p) => p.key === crewPart) ?? PARTS[0]) : windowFor(when);
      const edited = summary.trim() && summary.trim() !== (value.scope?.summary ?? '').trim() ? { summary: summary.trim() } : null;
      const routed = await dispatchApi.route(value.id, {
        selected_business_ids: ids,
        ...(crewNow ? { crew_day: true } : {}),
        ...(edited ? { scope_edits: edited } : {}),
        ...(wanted ? { preferred_window: wanted } : {}),
      });
      putDispatch(queryClient, routed.dispatch);
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      setProblem(dispatchErrorText(e.code, e.message));
      if (e.code === 'CANDIDATE_NOT_ELIGIBLE') {
        // Read who can be asked again; the picks start over from that answer.
        touched.current.picks = false;
        void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
      }
    } finally {
      setBusy(null);
    }
  };

  const notNow = async () => {
    if (busy) return;
    setBusy('cancel');
    try {
      putDispatch(queryClient, (await dispatchApi.cancel(value.id)).dispatch);
      router.push('/app/today');
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(null);
    }
  };

  const askOnPulse = () => {
    try {
      sessionStorage.setItem('ai_post_draft', JSON.stringify({ content: answer.fallback?.text || value.scope?.summary || '', postType: 'ask_local' }));
    } catch {
      // Storage refused: the composer opens empty.
    }
    router.push('/app/feed?compose=1');
  };

  // Not for something to buy, nor for work a licence covers: a task like that takes bids only from licensed businesses. Words that name no kind of
  // work (`home_other`: "carry a couch upstairs") are asked of licensed businesses to be safe, and may well be a task.
  const taskFits = launchFeatures.openGigs && (!answer.license_required || answer.classification?.category === 'home_other') && answer.suggested_route !== 'wave_d_storefront';
  const postTaskRow = (
    <div>
      <p className="text-[13px] leading-[18px] text-app-text-secondary">Want to pay someone for it? Post a task and people nearby send offers.</p>
      <button type="button" data-testid="dispatch.postTask" onClick={() => postTask()}
        className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-app-border bg-app-surface px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover">
        Post a task
      </button>
    </div>
  );
  const postTask = () => {
    try {
      // The scrubbed summary, not the words as typed: a task is public.
      sessionStorage.setItem('task_words', value.scope?.summary || '');
    } catch {
      // Storage refused: the composer opens empty.
    }
    router.push('/app/gigs-v2/new');
  };

  const shopName = shop?.business?.name || 'this shop';
  const sendText = picked.size === 1 ? 'Send to 1 business' : `Send to ${picked.size} businesses`;

  return (
    <div className="space-y-4" data-testid="dispatch.picker">
      {canRoute ? <CrewDayJoin value={value} answer={answer} /> : null}
      {canRoute && peopleAsk ? <PeopleAsk value={value} answer={answer} /> : null}
      {canRoute && (peopleAsk || answer.crew_day?.group_id) && !showOthers && others.length > 0 ? (
        <button type="button" onClick={() => { touched.current.list = true; setShowOthers(true); }} className="block min-h-[44px] text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
          Or ask a business
        </button>
      ) : null}
      {shop ? (
        <section data-testid="dispatch.shop" className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><ShoppingBag aria-hidden className="h-4 w-4 text-app-business" />{`${shopName} has it`}</h3>
          {(shop.items ?? []).length > 0 ? (
            <ul className="mt-3 divide-y divide-app-border-subtle">
              {(shop.items ?? []).slice(0, 4).map((item) => (
                <li key={item.id}>
                  <Link href={item.deep_link || `/b/${encodeURIComponent(shop.username)}?item=${encodeURIComponent(item.id)}&order=1&source=dispatch`}
                    className="flex min-h-[44px] items-center gap-3 py-2.5 hover:bg-app-hover">
                    {item.image_url
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={item.image_url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                      : null}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-app-text">{item.name}</span>
                    {item.price_text ? <span className="text-sm font-semibold text-app-text">{item.price_text}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <Link href={shop.deep_link || `/b/${encodeURIComponent(shop.username)}?order=1&source=dispatch`} data-testid="dispatch.shop.open"
            className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700">
            {`Shop at ${shopName}`}
          </Link>
          {!showOthers && others.length > 0 && canRoute ? (
            <button type="button" onClick={() => { touched.current.list = true; setShowOthers(true); }} className="mt-2 block min-h-[44px] text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
              Ask for quotes instead
            </button>
          ) : null}
        </section>
      ) : null}

      {rebook && canRoute ? (
        <section data-testid="dispatch.rebook" className="rounded-2xl border border-primary-300 bg-primary-50 p-5 dark:border-primary-700 dark:bg-primary-900/20">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><Repeat aria-hidden className="h-4 w-4 text-primary-600" />Rebook someone you’ve used</h3>
          <div className="mt-3">
            <BusinessFace business={rebook.business} rating={rebook.rating} reviewCount={rebook.review_count} licensed={rebook.license_verified}
              distanceText={rebook.distance_text} extra={paidBeforeLine(rebook)} />
          </div>
          <button type="button" data-testid="dispatch.rebook.send" disabled={!!busy} onClick={() => void send([rebook.business.id], 'rebook')}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60 sm:w-auto">
            {busy === 'rebook' ? 'Sending…' : `Rebook ${rebook.business.name}`}
          </button>
          {!showOthers && others.length > 1 ? (
            <button type="button" onClick={() => { touched.current.list = true; setShowOthers(true); }} className="mt-2 block min-h-[44px] text-sm font-semibold text-primary-700 hover:underline sm:ml-4 sm:inline dark:text-primary-300">
              Get other quotes instead
            </button>
          ) : null}
        </section>
      ) : null}

      {(rebook || (showOthers && others.length > 0)) && canRoute ? (
        <section data-testid="dispatch.summary" className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[15px] font-bold text-app-text">What they’ll read</h3>
            {!editing ? (
              <button type="button" onClick={() => setEditing(true)} data-testid="dispatch.summary.edit"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-app-hover dark:text-primary-300">
                <Pencil aria-hidden className="h-3.5 w-3.5" /> Edit
              </button>
            ) : null}
          </div>
          {editing ? (
            <>
              <label htmlFor="dispatch-summary" className="sr-only">What they’ll read</label>
              <textarea id="dispatch-summary" data-testid="dispatch.summary.input" value={summary} maxLength={500} rows={3} onChange={(event) => { touched.current.summary = true; setSummary(event.target.value); }}
                className="mt-2 w-full resize-none rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-base text-app-text focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 md:text-sm" />
            </>
          ) : (
            <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-app-text">{summary || value.scope?.category_label}</p>
          )}
          <p className="mt-2 text-xs text-app-text-secondary">They see this, your area and the photos. Never your name or street until you pick a quote.</p>
        </section>
      ) : null}

      {showOthers && others.length > 0 && canRoute ? (
        <section data-testid="dispatch.businesses" aria-labelledby="dispatch-businesses" className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">
          <h3 id="dispatch-businesses" className="text-[15px] font-bold text-app-text">Who should quote?</h3>
          <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">{`Pick up to ${MAX_INVITES}. Only the ones you pick hear about it.`}</p>
          <ul className="mt-3 space-y-2">
            {others.map((c) => {
              const id = c.business.id;
              const on = picked.has(id);
              const full = !on && picked.size >= MAX_INVITES;
              return (
                <li key={id}>
                  <button type="button" role="checkbox" aria-checked={on} disabled={full || !!busy} onClick={() => toggle(id)}
                    data-testid={`dispatch.business.${id}`}
                    className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition disabled:opacity-50 ${on ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-900/20' : 'border-app-border hover:bg-app-hover'}`}>
                    <span className="min-w-0 flex-1">
                      <BusinessFace business={c.business} rating={c.rating} reviewCount={c.review_count} licensed={c.license_verified}
                        distanceText={c.distance_text} extra={paidBeforeLine(c)} />
                    </span>
                    <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border-strong'}`}>
                      {on ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className={crewDay && picked.size === 1 ? 'hidden' : 'mt-4'} role="group" aria-label="When">
            <p className="mb-2 text-[13px] font-semibold text-app-text">When</p>
            <div className="flex flex-wrap gap-2">
              {WINDOWS.map((w) => (
                <button key={w.key} type="button" aria-pressed={when === w.key} onClick={() => setWhen(w.key)}
                  className={`h-9 rounded-full border px-4 text-sm font-semibold transition ${when === w.key ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
                  {w.label}
                </button>
              ))}
            </div>
          </div>
          {picked.size === 1 ? (
            <label className="mt-4 flex items-start gap-2.5 text-[13px] text-app-text">
              <input type="checkbox" data-testid="dispatch.crewDay.start" checked={crewDay} onChange={(e) => setCrewDay(e.target.checked)} className="mt-0.5" />
              <span><span className="font-semibold">Make it a Crew Day.</span> Homes near you that need the same can join the same visit; each home gets its own quote.</span>
            </label>
          ) : null}
          {crewDay && picked.size === 1 ? (
            <div className="mt-3"><WhenPicker maxDays={5} day={crewDayDate} part={crewPart} onDay={setCrewDayDate} onPart={setCrewPart} /></div>
          ) : null}
          <button type="button" data-testid="dispatch.send" disabled={picked.size === 0 || !!busy} onClick={() => void send([...picked], 'send')}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
            {busy === 'send' ? 'Sending…' : picked.size === 0 ? 'Pick a business' : sendText}
          </button>
        </section>
      ) : null}


      {answer.fallback || (!shop && candidates.length === 0 && !peopleAsk && !answer.crew_day?.group_id) ? (
        <section data-testid="dispatch.pulseAsk" className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><MessageSquare aria-hidden className="h-4 w-4 text-primary-600" />Ask people near you</h3>
          <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">
            Pulse is the quickest way to find someone for this right now. You can change the words before it goes out.
          </p>
          {answer.fallback?.text ? <p className="mt-2 rounded-xl bg-app-surface-sunken px-3.5 py-2.5 text-sm text-app-text">{answer.fallback.text}</p> : null}
          <button type="button" data-testid="dispatch.pulseAsk.open" onClick={askOnPulse}
            className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700">
            Write it on Pulse
          </button>
          {taskFits ? <div className="mt-4 border-t border-app-border-subtle pt-3">{postTaskRow}</div> : null}
        </section>
      ) : canRoute && taskFits && !peopleAsk ? <section className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">{postTaskRow}</section> : null}

      {problem ? <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">{problem}</p> : null}
      {value.actions?.cancel ? (
        <button type="button" data-testid="dispatch.notNow" disabled={!!busy} onClick={() => void notNow()}
          className="min-h-[44px] w-full text-center text-sm font-semibold text-app-text-secondary hover:text-app-text disabled:opacity-50">
          {busy === 'cancel' ? 'One moment…' : 'Not now'}
        </button>
      ) : null}
    </div>
  );
}
