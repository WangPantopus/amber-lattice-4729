'use client';

import { useCalendarCheck } from './CalendarCheck';
import { useCrewAccess } from './useCrewAccess';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { besideRound, quietButton, secondaryButton } from '../parts';
import DayForm, { blankForm, dropKept, withTemplate } from './DayForm';

/** A day's saved form, to edit it or to start another like it (a repeat takes a new date and its hours, not its old jobs). */
const formOf = (day: crewDays.CrewDayDetail, repeat: boolean): crewDays.CrewDayForm => ({
  service: day.service, street_label: day.street_label, city: day.city, state: day.region, center: day.center, radius_m: day.radius_m, service_date: repeat ? '' : day.service_date, window_start: day.window_start, window_end: day.window_end,
  capacity: day.capacity, commitment: day.commitment, min_homes: day.min_homes ?? 3, show_count: day.show_count || day.commitment === 'guaranteed', discoverable: day.discoverable, minutes_per_home: day.minutes_per_home, busy: repeat ? [] : day.busy,
  reply_hours: day.reply_hours, tax_rate_bp: day.tax_rate_bp, not_taxed: day.not_taxed === true, included: day.included, excluded: day.excluded, outside_only: day.outside_only, prep_note: day.prep_note ?? '',
  price_options: day.price_options.map((o) => (repeat ? { ...o, id: undefined } : o)), add_ons: day.add_ons.map((o) => (repeat ? { ...o, id: undefined } : o)),
  rain_date: repeat || !day.rain_date ? null : { date: day.rain_date.date, window_start: day.rain_date.window_start, window_end: day.rain_date.window_end },
  ...(repeat ? {} : { decide_by: day.decide_by, booking_closes_at: day.booking_closes_at }),
});

/** What an offer to a street may say: its own place, service and visibility aren't the crew's to set. */
const OFFER_FIELDS = ['service_date', 'window_start', 'window_end', 'capacity', 'radius_m', 'commitment', 'min_homes', 'minutes_per_home', 'busy', 'price_options', 'add_ons', 'tax_rate_bp', 'included', 'excluded', 'outside_only', 'prep_note', 'rain_date'];

// Only the selected work, request and saved day form part of this editor's decision.
const listKey = (list: crewDays.CrewDayList, service: string, request: string | null) => JSON.stringify([
  list.readiness, list.fee_pct, list.limits, list.paid_routes, list.pilot?.next_route, list.usual_prices,
  list.services.find((one) => one.key === service), list.templates?.find((one) => one.service === service),
  request && list.requests.find((one) => one.id === request),
]);
const dayKey = (day: crewDays.CrewDayDetail | null, movesAlone: boolean) => day && JSON.stringify([
  day.id, day.business_user_id, day.status, day.can_edit, day.editable_fields, { ...formOf(day, false), ...(movesAlone ? { capacity: null, min_homes: null } : {}) },
  day.team, day.assigned_user_ids,
]);
const takesHomes = (day: crewDays.CrewDayDetail | null) => day?.status === 'open' || day?.status === 'in_progress';
/**
 * Whether somebody changed the day since this form was opened. The server's own mark says it, where both answers have one: it leaves out what moves by itself.
 * Without it the form's fields do. Once a day takes homes its number of homes follows the crew's calendar, so there it counts only if it was changed in this form too.
 */
const sameDay = (now: crewDays.CrewDayDetail | null, opened: crewDays.CrewDayDetail | null, homes: number | null | undefined) => {
  if (now?.form_version && opened?.form_version) return now.id === opened.id && now.form_version === opened.form_version;
  const movesAlone = takesHomes(opened) && homes === opened?.capacity;
  return dayKey(now, movesAlone) === dayKey(opened, movesAlone);
};
const changed = (message: string) => Object.assign(new Error(message), { code: 'CHANGED' });
const MAY_HAVE_ARRIVED = 'Your last save may have arrived. Load the new version to check.';

/** New day (blank, for a request, a repeat, or what's left of a day), or a saved one to change. */
export default function DayEditor({ businessId, dayId = null }: { businessId: string; dayId?: string | null }) {
  const params = useSearchParams();
  return <Editor key={JSON.stringify([businessId, dayId, params.toString()])} businessId={businessId} dayId={dayId} />;
}

function Editor({ businessId, dayId }: { businessId: string; dayId: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const offerTo = params.get('offer');
  const [repeat, request, fill] = [params.get('repeat'), params.get('request') ?? offerTo, params.get('fill') === '1'];
  // The calendar names the day whose free time is being filled.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date') as string : '';
  const hour = (name: string, usual: string) => (date && /^\d{2}:\d{2}$/.test(params.get(name) ?? '') ? params.get(name) as string : usual);
  const [from0, to0] = [hour('from', '08:00'), hour('to', '14:00')];
  const calendar = useCalendarCheck([businessId, dayId, repeat, request, offerTo, date, from0, to0].join('|'));
  const [list, setList] = useState<crewDays.CrewDayList | null>(null);
  const [start, setStart] = useState<crewDays.CrewDayForm | null>(null);
  const [day, setDay] = useState<crewDays.CrewDayDetail | null>(null);
  const [problem, setProblem] = useState('');
  const [original, setOriginal] = useState<crewDays.CrewDayDetail | null>(null);
  const denied = useCallback(() => {
    setOriginal(null);
    setStart(null);
    setDay(null);
    setList(null);
    setProblem('You no longer have access to edit this day.');
  }, []);
  // Somebody else changed the day meanwhile: what is typed stands, and the new version comes only when asked for.
  const [behind, setBehind] = useState(false);
  // A save went out and no answer came: what is new on the day may be this very form.
  const unheard = useRef(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const told = useRef<HTMLParagraphElement>(null);
  // A whole new form came: start at its top, with the words that say so.
  useEffect(() => {
    if (!version) return;
    window.scrollTo({ top: 0 });
    told.current?.focus({ preventScroll: true });
  }, [version]);
  const { ask, revoke, current } = useCrewAccess(denied);
  const from = dayId ?? repeat;
  const read = useCallback(async () => {
    const noAccess = (): never => {
      revoke();
      throw new Error('Reload to check your access.');
    };
    // A transient failure in one request must not swallow the other request's later denial.
    const [found, saved] = await Promise.all([
      ask(() => crewDays.crewList(businessId)).then((list) => list?.can_edit === true ? list : noAccess()),
      from ? ask(() => crewDays.readDay(from)).then((day) =>
        day?.can_edit === true && day.id === from && day.business_user_id === businessId ? day : noAccess()) : null,
    ]);
    if (!current()) noAccess();
    return { found, saved };
  }, [ask, current, revoke, businessId, from]);
  const show = useCallback(({ found, saved }: Awaited<ReturnType<typeof read>>) => {
    if (request && !dayId && (!found.requests.some((r) => r.id === request) || (offerTo && request !== offerTo))) {
      setStart(null);
      setNotice('');
      setProblem('This request has changed. Return to Crew Days and check the street again.');
      return false;
    }
    setList(found);
    setOriginal(saved);
    if (saved) { setDay(dayId ? saved : null); setStart(formOf(saved, !dayId)); return true; }
    const asked = found.requests.find((r) => r.id === request);
    // A gap is for homes nearby that nobody told of it: they can find it, unless the crew picks otherwise in the form.
    const service = asked?.service ?? found.services[0].key;
    const blank = withTemplate(blankForm(service, found.services.find((s) => s.key === service)?.included ?? []), found.templates);
    setStart(asked ? { ...blank, street_label: asked.street_label, city: asked.city, state: asked.state, center: asked.center } : { ...blank, service_date: date, window_start: from0, window_end: to0, ...(fill ? { discoverable: true } : {}) });
    return true;
  }, [dayId, request, offerTo, date, from0, to0, fill]);
  useEffect(() => {
    let live = true;
    read().then((fresh) => { if (live && current()) show(fresh); }).catch((error) => {
      if (!live || !current()) return;
      setStart(null);
      setDay(null);
      setList(null);
      setProblem(apiError(error).message);
    });
    return () => { live = false; };
  }, [read, current, show]);
  // Read first: the form that stands gives way only to a version that has arrived.
  const loadNew = async () => {
    const fresh = await read();
    if (!show(fresh)) return;
    setBehind(false);
    unheard.current = false;
    setNotice('This is the version as it stands now. Check it before you save.');
    setVersion((n) => n + 1);
  };
  const before = async (service: string, homes: number | null | undefined, verify: () => Promise<void>) => {
    const { found, saved } = await read();
    if (!list || !sameDay(saved, original, unheard.current ? null : homes)) throw changed(unheard.current ? MAY_HAVE_ARRIVED : 'Somebody changed this day while you were typing. Nothing was saved.');
    if (request && !dayId && !found.requests.some((one) => one.id === request)) throw changed('This request changed while you were typing. Nothing was sent.');
    if (listKey(found, service, request) !== listKey(list, service, request)) {
      // Only what stands around the form is new: the next press is measured against that.
      setList(found);
      setNotice('');
      throw new Error(`${request && !dayId ? "Your usual prices, the terms or this street's request" : 'Your usual prices or the terms for Crew Days'} changed while you were typing. What you typed is still here. Check it, then press again.`);
    }
    await verify();
  };
  const saveDay = async (id: string, data: Parameters<typeof crewDays.editDay>[1]) => {
    try { return await ask(() => crewDays.editDay(id, data)); }
    catch (error) {
      const { status, code } = apiError(error);
      if (code === 'CHANGED' && data.form_version) {
        const named = Array.isArray((error as { data?: { fields?: unknown } })?.data?.fields);
        // Nobody touched the form: the day was only written in the same moment, so the same save goes through on another tap.
        if (!named) throw new Error(`The day was just being updated. ${unheard.current ? 'What you typed is still here.' : 'Nothing was saved, and what you typed is still here.'} Press Save again.`);
        if (unheard.current) throw changed(MAY_HAVE_ARRIVED);
      }
      if (status === undefined || status >= 500) unheard.current = true;
      throw error;
    }
  };
  const asked = dayId ? undefined : list?.requests.find((r) => r.id === request);
  const back = dayId ? `/app/businesses/${businessId}/crew-days/d/${dayId}` : businessTabHref(businessId, 'crew-days');
  // A new day, in this tab: what was typed for this street, repeat or gap, and for no other.
  const keepAs = dayId ? null : [businessId, repeat ?? request ?? (fill ? `fill${date}` : 'new'), ...(offerTo ? ['offer'] : [])].join('.');
  const isOpen = takesHomes(day);
  return (
    <div className={`mx-auto px-4 pt-4 ${isOpen ? 'max-w-2xl pb-4' : `max-w-5xl lg:pb-8 ${besideRound}`}`}>
      <Link href={back} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />{dayId ? 'Back to the day' : 'Crew Days'}</Link>
      <h1 className="mb-1 mt-1 text-2xl font-bold tracking-tight text-app-text">{dayId ? 'Edit this Crew Day' : fill ? 'Fill a gap' : repeat ? 'Repeat this route' : offerTo ? 'Make an offer' : 'Create a Crew Day'}</h1>
      <p className="mb-5 max-w-2xl text-sm leading-5 text-app-text-secondary">{isOpen ? 'The street, date and hours stay as homes agreed to them. To move the day, use Move for rain. Homes that reserved keep their prices.' : fill ? 'Offer homes nearby the time you have left that day. You come whoever books, and your other customers stay private.' : offerTo ? asked?.pool ? 'A day, its hours and your prices. Each home on the street says for itself whether it works.' : 'A day, its hours and your prices. Homes compare it with other offers, and each one decides alone.' : 'One street, one date, one invitation. Homes see the offer; each one books privately.'}</p>
      {notice && <p ref={told} tabIndex={-1} role="alert" className="mb-4 text-sm text-app-text outline-none">{notice}</p>}
      {asked && <p className="mb-5 max-w-2xl rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm leading-5 text-app-text-strong">{offerTo ? [asked.homes_text ? `${asked.homes_text} near ${asked.street_label} are interested` : `A home on ${asked.street_label} is interested`, asked.months_text ?? null, asked.fit_text ?? null, asked.note ? `They said: “${asked.note}”` : null].filter(Boolean).join('. ') : asked.setup_note}</p>}
      {problem && !start && <div className="space-y-3"><p role="alert" className="text-sm text-app-text">{problem}</p><Link href={back} className={secondaryButton}>Go back</Link></div>}
      {!start && !problem && <p role="status" className="text-sm text-app-text-secondary">Loading…</p>}
      {start && list && (
        <DayForm key={version} onDenied={revoke} onBehind={() => { setBehind(true); setNotice(''); }}
          onLoadNew={behind ? loadNew : undefined}
          onSaveTemplate={async (service, values, verify) => {
            await before(service, values.capacity, verify);
            const { template } = await ask(() => crewDays.saveTemplate(businessId, service, values));
            if (template?.service !== service) throw new Error('Check the saved template again.');
            setList({ ...list, templates: [...(list.templates ?? []).filter((item) => item.service !== service), template] });
            return template;
          }} initialTeam={day ? { team_id: day.team?.id, assigned_user_ids: day.assigned_user_ids, equipment_ids: day.team?.equipment.map((one) => one.id) } : undefined} businessId={businessId} dayId={dayId} start={start} list={list} editable={isOpen ? day?.editable_fields : offerTo ? OFFER_FIELDS : null} offering={offerTo ? asked?.street_label ?? 'this street' : null} pool={offerTo ? asked?.pool?.days ?? null : null} fill={fill} submitLabel={dayId ? 'Save changes' : offerTo ? 'Send this offer' : 'Open for booking'} draftLabel={dayId || offerTo ? undefined : 'Save as a draft'} saved={Boolean(dayId)} steps={!isOpen} keepAs={keepAs} nextRoute={dayId ? day?.pilot?.next_route ?? null : null}
          onSubmit={async (form, open, said, verify) => {
            if (offerTo) {
              const { service: _service, street_label: _street, city: _city, state: _state, center: _center, discoverable: _found, ...terms } = form;
              await before(form.service, form.capacity, verify);
              const { offer } = await ask(() => crewDays.sendOffer(offerTo, { ...terms, business_id: businessId, ...(asked?.pool ? { days: said.days } : { hours: said.hours }), ...(said.note ? { note: said.note } : {}) }));
              if (keepAs) dropKept(keepAs);
              router.replace(`/app/businesses/${businessId}/crew-days/offers/${offer.id}`);
              return;
            }
            if (dayId && day) {
              const keys = Object.keys(form) as (keyof crewDays.CrewDayForm)[];
              // The number of homes as it was opened may have moved by itself since: sent back untouched, it would count as the crew's own wish.
              const sent = keys.filter((key) => !(key === 'capacity' && isOpen && form.capacity === day.capacity));
              const changes = Object.fromEntries(sent.filter((key) => day.editable_fields.includes(key) || ['team_id', 'equipment_ids', 'assigned_user_ids'].includes(key)).map((key) => [key, form[key]]));
              await calendar.check(async (checked) => {
                await before(form.service, form.capacity, verify);
                return saveDay(dayId, { ...changes, ...checked, ...(day.form_version ? { form_version: day.form_version } : {}) });
              });
              router.replace(back);
              return;
            }
            const made = await calendar.check(async (checked) => {
              await before(form.service, form.capacity, verify);
              return ask(() => crewDays.createDay({ ...form, ...checked, business_id: businessId, open, ...(repeat ? { repeat_of: repeat } : {}), ...(request ? { request_id: request } : {}) }));
            });
            if (keepAs) dropKept(keepAs);
            router.replace(`/app/businesses/${businessId}/crew-days/d/${made.id}`);
          }} />
      )}
      {start && list && calendar.prompt}
    </div>
  );
}
