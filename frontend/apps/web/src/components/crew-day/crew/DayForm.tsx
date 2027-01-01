'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Clock, Pencil, Plus, Trash2 } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { apiError, parseDollars } from '@/components/money/money';
import { OfferTerms } from '../Offers';
import DateLook from './DateLook';
import PackagePrices, { packageProblem, usePackagePrices, usesPackages } from './PackagePrices';
import { concernsTeam, RouteTeam, useRouteTeam } from './RouteTeam';
import KindMinutes, { hasOwn, inOrder, longest, wrongKind } from './KindMinutes';
import OfferPreview, { clock, previewForHomes } from './OfferPreview';
import { limitsLine, limitsOf, onlyPayouts, outside, usePilotDate } from './pilot';
import PriceFor from './PriceFor';
import SameWork, { askAgain } from './SameWork';
import { focusCondition, useTripConditions } from './TripConditions';
import WorthIt from './WorthIt';
import TaxSaid, { TAX_ASK, rateOf, taxOpen } from './TaxSaid';
import { Busy, Card, Choice, DollarInput, Field, Problem, Rows, StateCard, TextArea, TextInput, When, ENOUGH_WORK, privateTrip, publicMinimum, aboveFoot, besidePlus, crewButton, dollars, footBar, inputClass, quietButton, secondaryButton, toFirstMissing } from '../parts';

type Form = crewDays.CrewDayForm;
type Price = crewDays.CrewDayPriceInput;

const pad = (n: number) => String(n).padStart(2, '0');
const MINUTES_ASK = 'Say how many minutes one home takes, your way there included. A day never takes more homes than fit.';
/** A date some days from today, on this device's calendar. */
export const dayFromNow = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const REACH = [[200, 'Just this street'], [400, 'A few blocks'], [800, 'About half a mile']] as const;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export const blankForm = (service: string, included: string[]): Form => ({
  service, street_label: '', city: '', state: '', center: { latitude: 0, longitude: 0 }, radius_m: 400, service_date: '', window_start: '08:00', window_end: '14:00', capacity: 5, commitment: 'guaranteed', min_homes: 3,
  show_count: true, discoverable: false, minutes_per_home: null, busy: [], reply_hours: 24, tax_rate_bp: 0, included, excluded: ['Repairs need separate approval'], outside_only: true, prep_note: '', rain_date: null,
  price_options: [{ label: 'One story', price_cents: null, needs_look: false }, { label: 'Two stories', price_cents: null, needs_look: true }], add_ons: [],
});

type Route = NonNullable<crewDays.CrewDayPilot['next_route']>;
/** The form in the shape the pilot's next paid day has to have. */
const shaped = (form: Form, route: Route | null): Form => ({ ...form, ...(route?.commitment ? { commitment: route.commitment } : {}), ...(route?.capacity ? { capacity: route.capacity } : {}), ...(route?.min_homes ? { min_homes: route.min_homes } : {}) });
const hasShape = (form: Form, route: Route) => (!route.commitment || form.commitment === route.commitment) && (!route.capacity || form.capacity === route.capacity) && (!route.min_homes || form.min_homes === route.min_homes);

/** A form filled from what this crew keeps for its work. Nothing about a street or a date is in it. */
export const withTemplate = (form: Form, templates: crewDays.CrewDayTemplate[] = []): Form => {
  const kept = templates.find((one) => one.service === form.service);
  if (!kept) return form;
  const fresh = (list: Price[]) => list.map((o) => ({ ...o, id: undefined }));
  return { ...form, included: kept.included, excluded: kept.excluded, outside_only: kept.outside_only ?? form.outside_only, prep_note: kept.prep_note ?? '', tax_rate_bp: kept.tax_rate_bp ?? 0, capacity: kept.capacity ?? form.capacity,
    ...(kept.worth?.min_proceeds_cents ? { commitment: 'conditional', min_homes: null, show_count: false, decide_by: null } as const : {}),
    ...(kept.worth?.minutes ? { minutes_per_home: kept.minutes_per_home } : {}),
    radius_m: kept.radius_m ?? form.radius_m, price_options: kept.price_options.length ? (kept.worth?.packages ? kept.price_options : fresh(kept.price_options)) : form.price_options, add_ons: fresh(kept.add_ons) };
};

const pricesOf = ({ price_options, add_ons, included, excluded, tax_rate_bp, prep_note, outside_only }: Form) => ({ price_options, add_ons, included, excluded, tax_rate_bp, prep_note, outside_only });

/** Lines a person adds and removes ("What's included"). */
export function Lines({ label, hint, values, onChange, max, placeholder, disabled }: { label: string; hint?: string; values: string[]; onChange: (values: string[]) => void; max: number; placeholder: string; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}><legend className="text-sm font-semibold text-app-text">{label}</legend>{hint && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{hint}</p>}
      {values.map((value, i) => <div key={i} className="flex gap-2"><TextInput aria-label={`${label} ${i + 1}`} value={value} maxLength={120} placeholder={placeholder} onChange={(e) => onChange(values.map((v, j) => (j === i ? e.target.value : v)))} />
        <button type="button" aria-label={`Remove ${value || `line ${i + 1}`}`} className="grid h-12 w-12 flex-none place-items-center rounded-xl border border-app-border-strong text-app-text-secondary hover:bg-app-hover" onClick={() => onChange(values.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" aria-hidden /></button></div>)}
      {values.length < max && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => onChange([...values, ''])}><Plus className="h-4 w-4" aria-hidden />Add a line</button>}
    </fieldset>
  );
}

/** What the crew keeps of a total, as the server takes its fee: a percent of the price before tax,
 * rounded down. */
export const keeps = (total: number, taxBp: number, feePct: number) => { const net = taxBp > 0 ? Math.round((total * 10000) / (10000 + taxBp)) : total; return total - Math.floor((net * Math.round(feePct * 100)) / 10000); };

export function PriceRow({ price, usual, onChange, onRemove, kind, index, keep, asks = true, untaxed = false }: { /** The crew said that this work isn't taxed. */ untaxed?: boolean; /** Whether the crew can say here that a catalog service is the same work: on a day, not on a template. */ asks?: boolean; keep: (cents: number) => number | null; price: Price; usual: crewDays.CrewDayList['usual_prices']; onChange: (price: Price) => void; onRemove: (() => void) | null; kind: string; index: number }) {
  // A saving is only ever shown against the crew's own published price for the same work.
  const higher = price.price_cents === null ? [] : usual.filter((item) => item.price_cents > (price.price_cents ?? 0) || item.id === price.usual_item_id);
  const against = higher.find((item) => item.id === price.usual_item_id);
  const kept = price.price_cents ? keep(price.price_cents) : null;
  return (
    <div className="space-y-3 rounded-xl border border-app-border p-3">
      <div className="grid grid-cols-[1fr_auto] gap-3 sm:grid-cols-[1fr_9rem_auto]">
        <TextInput className="col-span-2 sm:col-span-1" aria-label={`${kind} ${index + 1}, name`} value={price.label} maxLength={60} placeholder={kind === 'Home' ? 'One story' : 'Gutter guards'} onChange={(e) => onChange({ ...askAgain(price), label: e.target.value })} />
        {price.needs_look ? <span className="grid h-12 place-items-center rounded-xl bg-app-surface-sunken px-3 text-sm font-medium text-app-text-secondary">Private quote</span>
          : <DollarInput aria-label={`${kind} ${index + 1}, total with tax`} cents={price.price_cents} parse={parseDollars} placeholder="176" onCents={(cents) => onChange({ ...askAgain(price), price_cents: cents })} />}
        {onRemove && <button type="button" aria-label={`Remove ${price.label || kind}`} className="grid h-12 w-12 place-items-center rounded-xl border border-app-border-strong text-app-text-secondary hover:bg-app-hover" onClick={onRemove}><Trash2 className="h-4 w-4" aria-hidden /></button>}
      </div>
      {!price.needs_look && price.price_cents && kept !== null ? <p className="text-sm leading-5 text-app-text-secondary">You keep <strong className="font-semibold text-app-text">{dollars(kept)}</strong></p> : null}
      <Choice crew type="checkbox" checked={price.needs_look} onChange={() => onChange({ ...price, needs_look: !price.needs_look, price_cents: null, usual_item_id: undefined })} title="I look at each one and send a private quote" />
      {kind === 'Home' && !price.needs_look && higher.length > 0 && (
        <Field label="Show a saving against" hint="Only your own catalog price for the same work.">{(p) => <select {...p} className={inputClass} value={price.usual_item_id ?? ''} onChange={(e) => onChange({ ...askAgain(price), usual_item_id: e.target.value || undefined })}><option value="">Don&apos;t show a saving</option>{higher.map((item) => <option key={item.id} value={item.id}>{item.name}, {dollars(item.price_cents)}</option>)}</select>}</Field>
      )}
      {asks && kind === 'Home' && !price.needs_look && against && <SameWork item={against} price={price} untaxed={untaxed} onChange={onChange} />}
      {asks && !price.needs_look && price.id && price.usual_item_id && !against && price.usual && <p className="text-sm leading-5 text-app-text-secondary">{price.usual.text}</p>}
    </div>
  );
}

type StepKey = 'work' | 'prices' | 'preview';
const STEPS: [StepKey, string, string][] = [['work', 'Work and time', ''], ['prices', 'Prices', '#prices'], ['preview', 'Preview', '#preview']];

/** The date to offer if it rains: never held, so what else is on the calendar that day is said here. */
function RainDate({ businessId, dayId, form, onChange, said, wrong, query }: { query: crewDays.CrewJobQuery; businessId: string; dayId: string | null; form: Form; onChange: (rain: Form['rain_date']) => void; /** What the server says of this date. */ said: crewDays.CrewDayPilotDate | null; wrong: ReturnType<typeof outside> }) {
  const rain = form.rain_date ?? null;
  const after = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const [jobs, setJobs] = useState<{ date: string; what: string[] } | null>(null);
  const [from, to] = [rain?.window_start ?? form.window_start, rain?.window_end ?? form.window_end];
  const rainOn = rain?.date ?? '';
  useEffect(() => {
    if (!businessId || !/^\d{4}-\d{2}-\d{2}$/.test(rainOn)) return undefined;
    let live = true;
    crewDays.crewJobs(businessId, rainOn, { ...query, day: dayId, rainFor: form.service_date }).then((r) => { if (live) setJobs({ date: rainOn, what: r.jobs.filter((job) => !job.other_team && job.id !== dayId && job.start < to && job.end > from).map((job) => `${job.what}, ${job.time_text}`) }); }).catch(() => {});
    return () => { live = false; };
  }, [businessId, dayId, rainOn, from, to, query, form.service_date]);
  const known = jobs?.date === rainOn ? jobs.what : null;
  return (
    <Card title="Rain date"><div className="space-y-4">
      <Choice crew type="checkbox" checked={Boolean(rain)} disabled={!form.service_date} onChange={() => onChange(rain ? null : { date: after(form.service_date, 1), window_start: form.window_start, window_end: form.window_end })} title="Offer a rain date" detail={form.service_date ? 'Each home chooses it or cancels free.' : 'Pick the date of the day first.'} />
      {rain && (
        <>
          <Field label="Rain date" error={wrong.rain_date} hint={said?.note ?? undefined}>{(p) => <TextInput {...p} type="date" min={after(form.service_date, 1)} max={after(form.service_date, 14)} value={rain.date} onChange={(e) => onChange({ ...rain, date: e.target.value })} />}</Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Rain date, from" error={wrong.rain_hours}>{(p) => <TextInput {...p} type="time" step={900} value={from} onChange={(e) => onChange({ ...rain, window_start: e.target.value })} />}</Field>
            <Field label="Rain date, until" error={wrong.rain_hours}>{(p) => <TextInput {...p} type="time" step={900} value={to} onChange={(e) => onChange({ ...rain, window_end: e.target.value })} />}</Field>
          </div>
          <DateLook query={query} businessId={businessId} date={rain.date} from={from} to={to} day={dayId} />
          {businessId && known && <p role="status" className={`flex gap-2 rounded-xl p-3 text-sm leading-5 text-app-text ${known.length ? 'bg-app-warning-bg' : 'bg-app-surface-sunken'}`}><Clock className={`mt-0.5 h-4 w-4 flex-none ${known.length ? 'text-app-warning' : 'text-app-text-secondary'}`} aria-hidden />{known.length ? `You have other work then: ${[...new Set(known)].join('; ')}.` : "Nothing is on your calendar then, but the time isn't held for you. We check again before you offer it."}</p>}
        </>
      )}
    </div></Card>
  );
}

/** One of a few numbers, as buttons. */
export function Pills({ legend, hint, error, name, values, value, onPick }: { legend: string; hint?: ReactNode; /** Why the picked one was refused. */ error?: string | null; name: string; values: number[]; value: number; onPick: (value: number) => void }) {
  return (
    <fieldset data-missing={error ? 'true' : undefined}><legend className="mb-1.5 text-sm font-semibold text-app-text">{legend}</legend>
      <div className="flex flex-wrap gap-2">{values.map((n) => (
        <label key={n} className={`grid min-h-11 min-w-12 cursor-pointer place-items-center rounded-full border px-4 text-[0.9375rem] font-semibold tabular-nums focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-app-business ${n === value ? 'border-app-business bg-app-business-solid text-white' : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`}>
          <input type="radio" name={name} className="sr-only" checked={n === value} onChange={() => onPick(n)} />{n}</label>))}</div>
      {error ? <p role="alert" className="mt-1.5 text-[0.8125rem] leading-5 text-app-error">{error}</p> : hint && <p className="mt-1.5 text-[0.8125rem] leading-5 text-app-text-secondary">{hint}</p>}
    </fieldset>
  );
}

/** Something already filled in, said in a line and opened to change. */
function Folded({ title, line, open, onToggle, children }: { title: string; line: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <Card>
      <button type="button" aria-expanded={open} onClick={onToggle} className="-m-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl p-2 text-left hover:bg-app-hover">
        <span className="min-w-0 flex-1"><span className="block text-base font-bold leading-6 text-app-text">{title}</span>{!open && <span className="block text-sm leading-5 text-app-text-secondary">{line}</span>}</span>
        <span className="flex flex-none items-center gap-1.5 text-sm font-semibold text-app-business">{open ? <ChevronDown className="h-4 w-4 rotate-180" aria-hidden /> : <Pencil className="h-4 w-4" aria-hidden />}{open ? 'Close' : 'Edit'}</span>
      </button>
      {open && <div className="mt-4 space-y-5">{children}</div>}
    </Card>
  );
}

// What a crew typed on a new day, for this tab only and a day at most: a reload in between loses nothing.
const KEPT = 'pantopus.crew-day-form.';
const KEPT_MS = 24 * 60 * 60 * 1000;
interface Kept { form: Form; tax: string; useTime: boolean; note?: string; hours?: number; days?: number; cost?: number | null; at: number }
const readKept = (key: string): Kept | null => {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(KEPT + key) || 'null') as Kept | null;
    return kept?.form && !privateTrip(kept.form) && !['team_id', 'equipment_ids', 'assigned_user_ids', 'accepts_itself', 'calendar_checked'].some((key) => Object.hasOwn(kept.form, key)) && Date.now() - kept.at < KEPT_MS ? kept : null;
  } catch { return null; }
};
export const dropKept = (key: string) => { try { window.sessionStorage.removeItem(KEPT + key); } catch { /* Nothing was kept. */ } };

/**
 * The form a Crew Day is made and changed with. A new day takes three steps (work and time, prices, preview), each a place
 * the browser's Back returns to. An open day, and one Pantopus sets up, is one page: `editable` names the fields an open day
 * may still change (null: all of them). `fill` starts from the other jobs of the date, as hours, so only the time left is
 * offered.
 */
export default function DayForm({ businessId, source, tripEditable = false, hideMinimum = false, dayId = null, start: given, list, editable = null, fill = false, submitLabel, draftLabel, onSubmit: save, onDenied, onRefresh, onSaveTemplate, initialTeam = {}, pantopus = false, saved = false, steps = false, keepAs = null, offering = null, pool = null, nextRoute = null }: {
  /** The street is a pool: the offer stands for days, homes say yes for themselves, and the crew opens its day when it likes. */ pool?: { least: number; usual: number } | null;
  /** For a saved draft: what the pilot's next paid day has to be. A new day finds it in `list`. */ nextRoute?: Route | null;
  onRefresh?: (message: string) => void;
  onSaveTemplate?: (service: string, data: Parameters<typeof crewDays.saveTemplate>[2], verify: () => Promise<void>) => Promise<crewDays.CrewDayTemplate>;
  source?: crewDays.CrewDayPrivateTrip; tripEditable?: boolean;
  hideMinimum?: boolean; initialTeam?: crewDays.CrewDayAssignment; onDenied?: () => void;
  /** The saved day this form is for. */ dayId?: string | null;
  businessId: string; start: Form; list: Pick<crewDays.CrewDayList, 'services' | 'usual_prices' | 'limits'> & { /** What Pantopus keeps from a customer new to the crew. Null: whoever fills this in doesn't know the crew's rate. */ fee_pct: number | null } & Partial<Pick<crewDays.CrewDayList, 'hold_texts' | 'readiness' | 'paid_routes' | 'templates' | 'pilot' | 'can_edit' | 'worth_controls'>>; editable?: string[] | null; fill?: boolean; submitLabel: string; draftLabel?: string;
  onSubmit: (form: Form, open: boolean, said: { note: string; hours: number; days: number }, verify: () => Promise<void>) => Promise<void>; pantopus?: boolean; /** A day that is there already: what it still needs is asked when it opens. */ saved?: boolean;
  /** The street these terms are an offer to: its place and service are its own, and sending opens nothing. */ offering?: string | null;
  steps?: boolean; /** Keeps what is typed in this tab under this name. */ keepAs?: string | null;
}) {
  const [kept] = useState(() => (keepAs ? readKept(keepAs) : null));
  const start = kept?.form ?? given;
  // What the first paid days keep to: said at each field, and asked for when it opens. A draft may be any day.
  const pilot = pantopus ? null : limitsOf(list.pilot);
  // A new day begins with the hours it may have.
  const first = saved || offering ? null : pilot?.next_route ?? null;
  const [form, setForm] = useState(() => (kept ? start : shaped(pilot && !saved && !given.street_label && given.window_start === '08:00' && given.window_end === '14:00' ? { ...start, window_start: pilot.from, window_end: pilot.to } : start, first)));
  const date0 = form.service_date;
  // The pilot's next paid day has a shape of its own: a new form begins with it, and it is said above the form. What was typed before stays.
  const [route, setRoute] = useState(offering ? null : nextRoute ?? first);
  const pilotDay = usePilotDate(businessId, date0, { on: Boolean(pilot), day: dayId });
  const rainDay = usePilotDate(businessId, form.rain_date?.date ?? '', { on: Boolean(pilot && form.service_date), day: dayId, rainFor: form.service_date });
  const wrong = outside(pilot, form, pilotDay, rainDay);
  // The hours a picked date begins with, as long as nobody has put in their own.
  const begun = useRef({ from: form.window_start, to: form.window_end });
  // Before that answer, or without one, the hours known for that time of the year.
  const usual = date0 ? pilot?.hours?.find((one) => (!one.first || one.first <= date0) && (!one.last || date0 <= one.last)) : undefined;
  const [opens, closes] = pilotDay ? [pilotDay.ok ? pilotDay.from : null, pilotDay.ok ? pilotDay.to : null] : [usual?.from ?? null, usual?.to ?? null];
  useEffect(() => {
    if (!opens || !closes || saved) return;
    const was = begun.current;
    begun.current = { from: opens, to: closes };
    setForm((now) => (now.window_start === was.from && now.window_end === was.to ? { ...now, window_start: opens, window_end: closes } : now));
  }, [opens, closes, saved]);
  const [typed, setTyped] = useState(start.street_label ? `${start.street_label}, ${start.city}` : '');
  const [askTeam, setAskTeam] = useState(false);
  const assigning = !pantopus && (!editable || Boolean(offering) || askTeam);
  const crew = useRouteTeam(assigning ? businessId : null, initialTeam, Boolean(offering));
  const selected = JSON.stringify(crew.assignment);
  const query = useMemo<crewDays.CrewJobQuery>(() => ({
    ...JSON.parse(selected) as crewDays.CrewDayAssignment,
    ...(assigning ? { service: form.service, radius_m: form.radius_m, ...(form.street_label ? form.center : {}) } : {}),
  }), [selected, assigning, form.service, form.center, form.street_label, form.radius_m]);
  const reaches = crew.team && crew.page
    ? crew.page.reaches.filter((item) => item.needs_yes ? crew.team?.far.allowed : item.meters <= (crew.team?.reach_m ?? 0)).map(({ meters, label }) => [meters, label] as const)
    : REACH;
  const outsideTeam = crew.team && !reaches.some(([m]) => m === form.radius_m) ? 'Pick a distance this team covers.' : null;
  const [jobs, setJobs] = useState<crewDays.CrewJob[] | null>(null);
  const [otherTeams, setOtherTeams] = useState<crewDays.CrewJob[]>([]);
  const automatic = useRef<Form['busy'] | null>(null);
  // While the pilot runs, its crews say how long one home takes, for a day and for an offer: always asked, not only beside other work.
  const asksMinutes = Boolean(pilot || crew.teams.length);
  const [useTime, setUseTime] = useState(kept?.useTime ?? (fill || start.busy.length > 0 || (!asksMinutes && start.minutes_per_home !== null)));
  const [tax, setTax] = useState(kept?.tax ?? (start.tax_rate_bp ? String(start.tax_rate_bp / 100) : ''));
  const [busy, setBusy] = useState<'open' | 'draft' | null>(null);
  const [problem, setProblem] = useState('');
  // The server's sentence about one of these two, shown beside it.
  const [refused, setRefused] = useState<{ field: string; text: string } | null>(null);
  const [pressed, setPressed] = useState(false);
  const [step, setStep] = useState<StepKey>('work');
  const [note, setNote] = useState(kept?.note ?? '');
  const [hours, setHours] = useState(kept?.hours ?? 24);
  const [days, setDays] = useState(kept?.days ?? pool?.usual ?? 14);
  // What a stop costs this crew, for the estimate on this page alone: it is never sent.
  const [cost, setCost] = useState<number | null>(kept?.cost ?? null);
  // The first day the server would take, once it refused a nearer one.
  const [earliest, setEarliest] = useState<string | null>(null);
  const [templated, setTemplated] = useState<'' | 'saving' | 'saved'>('');
  const [folds, setFolds] = useState({ trip: !(start.street_label && start.service_date), know: false, find: false });
  const fold = (key: keyof typeof folds) => setFolds((now) => ({ ...now, [key]: !now[key] }));
  const box = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLOListElement>(null);
  const can = (field: string) => !editable || editable.includes(field);
  const set = (change: Partial<Form>) => { setProblem(''); setRefused(null); setEarliest(null); setTemplated(''); setForm((now) => ({ ...now, ...change })); };
  const packages = usePackagePrices(pantopus ? '' : businessId, form.service);
  const packaged = usesPackages(form.price_options);
  const setPrices = (price_options: Price[]) => set(inOrder(price_options));
  const { service_date: date } = form;
  // How long one home takes this crew: as its template says, or a fair start.
  const ownMinutes = list.templates?.find((one) => one.service === form.service)?.minutes_per_home ?? null;
  const usualMinutes = ownMinutes ?? (asksMinutes ? null : 45);
  // Asked of a pilot crew: only what it said itself before is filled in.
  useEffect(() => { if (asksMinutes && ownMinutes) setForm((now) => (now.minutes_per_home ? now : { ...now, minutes_per_home: ownMinutes })); }, [asksMinutes, ownMinutes]);
  const touched = useRef(false);
  useEffect(() => {
    if (!keepAs) return;
    if (!touched.current) { touched.current = true; return; }
    try { window.sessionStorage.setItem(KEPT + keepAs, JSON.stringify({ form, tax, useTime, note, hours, days, cost, at: Date.now() } satisfies Kept)); } catch { /* It still works on this page. */ }
  }, [keepAs, form, tax, useTime, note, hours, days, cost]);

  useEffect(() => {
    setJobs(null);
    setOtherTeams([]);
    if (!(useTime || asksMinutes) || !date || pantopus || crew.loading || crew.why) return undefined;
    let live = true;
    crewDays.crewJobs(businessId, date, { ...query, day: dayId }).then((r) => {
      if (!live) return;
      // An open day stands on the calendar itself: it isn't another job.
      const others = r.jobs.filter((job) => job.id !== dayId && !job.other_team);
      setOtherTeams(r.jobs.filter((job) => job.id !== dayId && job.other_team));
      setJobs(others);
      if (useTime) {
        const before = automatic.current;
        const proposed = others.map(({ start, end }) => ({ start, end }));
        automatic.current = proposed;
        // Keep any hours the crew typed itself when the team changes.
        setForm((now) => now.busy.length && now.busy !== before ? now : { ...now, busy: proposed, minutes_per_home: now.minutes_per_home ?? usualMinutes });
      }
    }).catch(() => { if (live) setJobs([]); });
    return () => { live = false; };
  }, [businessId, dayId, date, useTime, asksMinutes, pantopus, usualMinutes, query, crew.loading, crew.why]);

  // What else takes that day's time. A pilot crew is one team, so its calendar counts also where it lists nothing here.
  const taken = useMemo(() => [...(useTime ? form.busy : []), ...(asksMinutes ? jobs ?? [] : [])], [useTime, asksMinutes, form.busy, jobs]);
  // The server's own number for an open day can be longer than its longest kind: a home reserved one that is gone since, and counts with it until it leaves.
  const stays = !can('minutes_per_home') && hasOwn(start.price_options) && (start.minutes_per_home ?? 0) > (longest(start.price_options) ?? 0) ? start.minutes_per_home ?? 0 : 0;
  const counts = Math.max(form.minutes_per_home ?? 0, stays);
  // What fits, to say as they type; the server has the last word.
  const fits = useMemo(() => {
    if (!(packaged || useTime || asksMinutes) || !counts) return null;
    const to = minutes(form.window_end);
    let [homes, at] = [0, minutes(form.window_start)];
    // Each free stretch by itself: what is left of two is never added up.
    for (const job of [...taken].sort((a, b) => a.start.localeCompare(b.start))) {
      homes += Math.max(0, Math.floor((Math.min(to, minutes(job.start)) - at) / counts));
      at = Math.max(at, minutes(job.end));
    }
    return homes + Math.max(0, Math.floor((to - at) / counts));
  }, [packaged, useTime, asksMinutes, counts, form.window_start, form.window_end, taken]);
  const inTime = taken.length > 0 ? 'in the time left' : 'in these hours';
  // Filling a gap: as many homes as fit in the time that is left, until the crew picks a number itself.
  const ownHomes = useRef(!fill || Boolean(kept) || saved || Boolean(first?.capacity));
  const usualHomes = useRef(start.capacity);
  // A number the crew picked, also before a reload, is its own: no template replaces it.
  const pickedHomes = useRef(Boolean(kept) || saved);
  useEffect(() => { if (!ownHomes.current && date && fits !== null) setForm((now) => ({ ...now, capacity: Math.max(1, Math.min(fits, usualHomes.current)) })); }, [fits, date]);
  const service = list.services.find((s) => s.key === form.service);
  const max = list.limits.capacity;
  const [tripSource, setTripSource] = useState(source);
  const editableTrip = tripEditable && !pantopus;
  const trip = useTripConditions({ list, form, service: form.service, source: editableTrip ? tripSource : undefined, editable: editableTrip });
  const [withHomes, setWithHomes] = useState(Boolean(source?.worth?.min_proceeds_cents && start.min_homes));
  const homesNeeded = form.commitment !== 'conditional' || (trip.proceeds && !withHomes) ? null : form.min_homes ?? 2;
  const [preference, setPreference] = useState<string | null>(null);
  const offerKey = offering && step === 'preview' && trip.controls?.accepts_itself
    ? JSON.stringify([offering, form, trip.draft, withHomes, crew.version, tax, note, hours, days, useTime]) : null;
  if (preference && preference !== offerKey) setPreference(null);
  const automaticChoice = Boolean(offerKey && preference === offerKey);
  const available = () => {
    let from = minutes(form.window_start);
    const to = minutes(form.window_end);
    let free = 0;
    for (const job of [...taken].sort((a, b) => a.start.localeCompare(b.start))) {
      free += Math.max(0, Math.min(to, minutes(job.start)) - from);
      from = Math.max(from, minutes(job.end));
    }
    return free + Math.max(0, to - from);
  };

  const typedRate = rateOf(tax);
  const rateOk = typedRate !== null;
  const rate = typedRate ?? 0;
  const said = { rate: tax, none: form.not_taxed === true };
  // Asked before anything goes out. A draft waits for it, and what Pantopus prepares is for the crew to say.
  const taxAsked = !pantopus && !saved && can('tax_rate_bp') && taxOpen(said);
  const feePct = list.fee_pct;
  const keep = (cents: number) => (feePct === null ? null : keeps(cents, rateOk ? rate : 0, feePct));
  const noStreet = !form.street_label.trim() || !form.center.latitude;
  // An open day keeps the minutes it opened with.
  /** Each kind with its own minutes, where they are asked: beside the day's number, or on an open day beside its prices. */
  const kindsAsked = can('minutes_per_home') ? useTime || asksMinutes : !pantopus && can('price_options') && Boolean(form.minutes_per_home || hasOwn(form.price_options));
  const kindWrong = !packaged && kindsAsked ? wrongKind(form.price_options) : null;
  const minutesWrong = kindWrong ? kindWrong.text : packaged || !asksMinutes || !can('minutes_per_home') ? null : !form.minutes_per_home ? MINUTES_ASK : form.minutes_per_home < 10 || form.minutes_per_home > 600 ? 'Between 10 and 600 minutes for one home.' : null;
  const noPrice = !form.price_options.some((o) => o.label.trim() && (o.needs_look || o.price_cents));

  /** What a step still needs, in words; null when it is complete. */
  const missingIn = (key: StepKey): string | null => {
    if (key === 'work') {
      if (crew.why) return crew.why;
      if (outsideTeam) return outsideTeam;
      if (noStreet) return 'Pick an address on the street from the list, so homes nearby can find their price.';
      if (!form.service_date) return 'Pick the date.';
      if (form.window_end <= form.window_start) return 'The day has to end after it starts.';
      if (minutesWrong) return minutesWrong;
      if (form.rain_date && !form.rain_date.date) return 'Pick the rain date, or leave it out.';
      return null;
    }
    const incomplete = packageProblem(form.price_options, packages);
    if (incomplete) return incomplete;
    if (noPrice) return 'Set at least one price.';
    const half = [...form.price_options, ...form.add_ons].find((o) => !o.needs_look && !o.price_cents);
    if (half) return `Set a price for ${half.label.trim() ? `"${half.label.trim()}"` : 'every line'}, or choose to look at each one.`;
    if (!rateOk) return 'Enter the sales tax as a percent from 0 to 15, like 8.7.';
    const condition = trip.problem(available());
    if (condition) return condition;
    if (trip.proceeds && form.commitment !== 'conditional') return 'Choose a separate trip for a minimum, or clear the amount.';
    if (homesNeeded !== null && (homesNeeded < 2 || homesNeeded > form.capacity)) return 'Choose how many homes you need within your capacity.';
    if (trip.worth.max_stops && homesNeeded && trip.worth.max_stops < homesNeeded) return 'Allow enough stops for your minimum number of homes.';
    if (trip.worth.minutes && (!(packaged || useTime || asksMinutes) || !form.minutes_per_home || form.minutes_per_home * (homesNeeded ?? 1) > trip.worth.minutes))
      return 'Check the minutes per home and allow enough time for the trip.';
    return null;
  };
  const goTo = (key: StepKey) => {
    setProblem('');
    setPressed(false);
    if (key !== 'work') setFolds((now) => ({ ...now, trip: false }));
    setStep(key);
    window.history.pushState(window.history.state, '', `${window.location.pathname}${window.location.search}${STEPS.find(([k]) => k === key)?.[2] ?? ''}`);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    if (!steps) return undefined;
    const back = () => { setProblem(''); setPressed(false); setStep(STEPS.find(([, , hash]) => hash && hash === window.location.hash)?.[0] ?? 'work'); };
    // Opened again at a later step: the first one shows what was kept, and leads on.
    if (window.location.hash) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [steps]);

  const stop = (why: string) => {
    setProblem(why);
    setPressed(true);
    if (missingIn('work')) setFolds((now) => ({ ...now, trip: true }));
    setTimeout(() => toFirstMissing(box.current), 0);
  };
  const snapshot = JSON.stringify([form, trip.draft, withHomes, automaticChoice, crew.version, tax, note, hours, days, step, useTime]);
  const latest = useRef<string | null>(null);
  useLayoutEffect(() => {
    latest.current = snapshot;
    return () => { latest.current = null; };
  }, [snapshot]);
  const verify = async () => {
    await crew.verify();
    if (latest.current !== snapshot) throw new Error('Check your latest choices before saving.');
  };
  const refusedWrite = (error: unknown) => {
    const { status, code, message } = apiError(error);
    if (status === 401 || status === 403 || status === 404 || status === 410) onDenied?.();
    else if (code === 'WORTH_UNAVAILABLE' || code === 'CHANGED' || code === 'NOT_EDITABLE') onRefresh?.(message);
  };
  const onSubmit = async (data: Form, open: boolean, note: Parameters<typeof save>[2]) => {
    try { await save({ ...data, ...crew.assignment }, open, note, verify); }
    catch (error) {
      setPreference(null);
      refusedWrite(error);
      crew.refused(error);
      if (concernsTeam(error)) {
        if (apiError(error).code === 'TEAM_NEEDED') setAskTeam(true);
        if (steps && step !== 'work') goTo('work');
        setFolds((now) => ({ ...now, trip: true }));
      }
      throw error;
    }
  };
  const submit = async (open: boolean) => {
    if (busy || templated === 'saving') return;
    if (crew.why) {
      if (steps && step !== 'work') goTo('work');
      stop(crew.why);
      return;
    }
    setProblem('');
    // Only what would be refused on opening: an offer or a draft can still be changed.
    // What the next paid day has to be may have changed since this page opened. A crew whose papers are still to be checked goes there first.
    if (open && !saved && route && list.readiness?.documents_verified) {
      setBusy('open');
      const now = await crewDays.crewList(businessId).then((r) => r.pilot?.next_route ?? null).catch(() => null);
      setBusy(null);
      setRoute(now);
      if (now && (!now.open || !hasShape(form, now))) {
        // To the step where it is set: the number of homes stands with the prices.
        const at: StepKey = (now.commitment && form.commitment !== now.commitment) || (now.min_homes && form.min_homes !== now.min_homes) ? 'work' : 'prices';
        if (now.open && steps && step !== at) goTo(at);
        stop(`${now.text ?? 'The next paid day has to look different.'}${now.open ? ' Change the day, or keep it as a draft.' : ''}`);
        return;
      }
    }
    if (open && !saved && !offering && !list.readiness?.missing.length && Object.keys(wrong).length > 0) {
      if (step !== 'work' && steps) goTo('work');
      setFolds((now) => ({ ...now, trip: true }));
      stop(`${Object.values(wrong)[0]} You can also keep this as a draft.`);
      return;
    }
    const why = missingIn('work') ?? missingIn('prices') ?? (open && taxAsked ? TAX_ASK : null);
    if (why) { if (steps && step === 'preview' && !missingIn('work')) goTo('prices'); stop(why); return; }
    setBusy(open ? 'open' : 'draft');
    try {
      // Minutes that aren't asked here any more go: null takes a kind's own away.
      const price_options = packaged || kindsAsked || !hasOwn(trip.options) ? trip.options : trip.options.map((price) => ({ ...price, minutes: null }));
      const conditions = automaticChoice ? { worth: { ...trip.worth, accepts_itself: true } } : trip.data;
      await onSubmit({ ...form, ...conditions, price_options, tax_rate_bp: rate, ...(pantopus ? {} : { not_taxed: said.none && rate === 0 }), busy: useTime ? form.busy : [], minutes_per_home: packaged || useTime || asksMinutes ? form.minutes_per_home : null, included: form.included.map((v) => v.trim()).filter(Boolean), excluded: form.excluded.map((v) => v.trim()).filter(Boolean),
        ...(trip.proceeds ? { min_homes: homesNeeded, decide_by: null, show_count: false }
          : form.commitment === 'guaranteed' ? { show_count: false } : { min_homes: homesNeeded }) }, open, { note: note.trim(), hours, days });
    } catch (error) {
      setEarliest((error as { data?: { earliest_date?: string } })?.data?.earliest_date ?? null);
      setBusy(null);
      const field = (error as { data?: { field?: string } })?.data?.field;
      if (field === 'worth' || field?.startsWith('worth.')) {
        if (steps && step !== 'prices') goTo('prices');
        stop(apiError(error).message);
        focusCondition(field);
        return;
      }
      const ofKind = /^price_options\.\d+\.minutes$/.test(field ?? '');
      if (packaged && field?.startsWith('price_options')) {
        if (steps && step !== 'prices') goTo('prices');
        stop(apiError(error).message);
        return;
      }
      if (field && (ofKind || ((field === 'capacity' || field === 'minutes_per_home') && can(field)))) {
        const at: StepKey = field === 'capacity' ? 'prices' : 'work';
        if (steps && step !== at) goTo(at);
        if (field !== 'capacity') setFolds((now) => ({ ...now, trip: true }));
        setRefused({ field, text: apiError(error).message });
        setTimeout(() => toFirstMissing(box.current), 0);
        return;
      }
      setProblem(apiError(error).message);
    }
  };
  const press = () => {
    if (!steps || step === 'preview') { void submit(true); return; }
    const why = missingIn(step) ?? (step === 'prices' && taxAsked ? TAX_ASK : null);
    if (why) { stop(why); return; }
    goTo(step === 'work' ? 'prices' : 'preview');
  };

  // ── The parts ──
  const serviceField = can('service') && (
    <>
          <Field label="Service" error={wrong.service}>{(p) => <select {...p} className={inputClass} value={form.service} onChange={(e) => { const next = list.services.find((s) => s.key === e.target.value);
            if (saved && source && privateTrip(source)) {
              setProblem('Clear the private conditions and save before switching services.');
              return;
            }
            setWithHomes(false);
            const nextTemplate = list.templates?.find((item) => item.service === next?.key);
            // How long a home takes was said of the other work.
            const itsMinutes = asksMinutes ? { minutes_per_home: list.templates?.find((one) => one.service === e.target.value)?.minutes_per_home ?? null } : {};
            // Another kind of work starts from its own template, as long as nothing was priced by hand yet.
            if (next && ((nextTemplate && privateTrip(nextTemplate)) || packaged || (list.templates?.length && JSON.stringify(form.price_options) === JSON.stringify(start.price_options)))) {
              const own = withTemplate({ ...form, ...pricesOf(blankForm(next.key, next.included)), service: next.key, not_taxed: false, ...itsMinutes }, list.templates);
              if (pickedHomes.current) own.capacity = form.capacity;
              else if (!ownHomes.current) {
                usualHomes.current = own.capacity;
                if (form.service_date && fits !== null) own.capacity = Math.max(1, Math.min(fits, own.capacity));
              }
              // A trip that needs three homes has room for three.
              if (own.commitment === 'conditional') own.capacity = Math.max(own.min_homes ?? 2, own.capacity);
              // What the pilot's next day must be comes before both.
              Object.assign(own, shaped(own, saved ? null : route));
              setTax(own.tax_rate_bp ? String(own.tax_rate_bp / 100) : '');
              setTripSource(nextTemplate);
              trip.reset(nextTemplate, own.price_options);
              set(own);
              return;
            }
            setTripSource(undefined);
            trip.reset(undefined, []);
            // Which homes a price is for was said in the last work's own questions, and so was what it is compared with.
            set({ service: e.target.value, not_taxed: false, ...itsMinutes, price_options: form.price_options.map(({ takes: _takes, usual_item_id: _usual, minutes: _minutes, ...one }) => askAgain(one)), ...(service && JSON.stringify(form.included) === JSON.stringify(service.included) ? { included: next?.included ?? [] } : {}) }); }}>{list.services.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>}</Field>
    </>
  );
  const calendar = asksMinutes && !useTime && jobs?.length ? ` On your calendar: ${[...new Set(jobs.map((job) => `${job.what}, ${job.time_text}`))].join('; ')}.` : '';
  const fitsText = fits === null ? '' : fits > 0 ? `${fits} ${fits === 1 ? 'home fits' : 'homes fit'} ${inTime}.` : `No home fits ${inTime}.`;
  const refusedKind = Number(/^price_options\.(\d+)\.minutes$/.exec(refused?.field ?? '')?.[1] ?? -1);
  const mixed = `${fitsText || (counts ? '' : 'Fill in each kind to see how many homes fit.')}${counts ? ` Until a day can mix short and long homes, each one counts as ${counts} minutes.` : ''}${calendar}`.trim();
  const kinds = !packaged && kindsAsked && <KindMinutes prices={form.price_options} day={form.minutes_per_home} wrong={refusedKind >= 0 ? { index: refusedKind, text: refused?.text ?? '' } : pressed ? kindWrong : null} note={mixed} onChange={setPrices} />;
  const minutesField = !packaged && (
    <div className="space-y-3">
      {/* With a number for each kind the day's own is the longest of them, and no field. */}
      {hasOwn(form.price_options) ? <p className="text-sm leading-5 text-app-text"><strong className="font-semibold">Minutes for one home.</strong> Your way there included, so a day never takes more homes than fit.{refused?.field === 'minutes_per_home' && <span role="alert" className="block text-app-error">{refused.text}</span>}</p> : (
        <Field label="Minutes for one home" error={refused?.field === 'minutes_per_home' ? refused.text : pressed ? minutesWrong : null}
          hint={asksMinutes ? `Your way there included, so a day never takes more homes than fit.${fitsText && ` ${fitsText}`}${calendar}` : fitsText || undefined}>
          {(p) => <TextInput {...p} type="number" inputMode="numeric" min={10} max={600} step={5} value={form.minutes_per_home ?? ''} onChange={(e) => set({ minutes_per_home: e.target.value ? Number(e.target.value) : null })} />}
        </Field>
      )}
      {kinds}
    </div>
  );
  const tripFields = (
    <>
          {can('street_label') && <div data-missing={pressed && noStreet ? 'true' : undefined}><Field label="Any address on the street" error={pressed && noStreet ? 'Pick an address from the list. Homes see only the street and city.' : null} hint={form.center.latitude ? `Homes will see "${form.street_label}, ${form.city}", never this address.` : 'It sets the middle of the area. Homes see only the street and city.'}>
            {(p) => <AddressAutocomplete id={p.id} value={typed} streetOnly quietUntilTyped hintText={null} inputClassName={inputClass} placeholder="1410 Maple Street" onChange={(v) => { setTyped(v); }}
              onSelectNormalized={(n) => { setTyped(n.address); set({ street_label: n.address.replace(/^\s*\d+\S*\s+/, '').split(',')[0], city: n.city, state: n.state, center: { latitude: n.latitude ?? 0, longitude: n.longitude ?? 0 } }); }} />}
          </Field></div>}
          {assigning && <RouteTeam route={crew} pressed={pressed} change={() => setProblem('')} />}
          {otherTeams.length > 0 && <div className="text-sm text-app-text-muted">
            <p>Other teams on this date</p>
            {otherTeams.map((job) => <p key={job.id}>{job.team_name ?? job.what}, {job.time_text}</p>)}
          </div>}
          {pilot && <p className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text-strong">{limitsLine(pilot)}</p>}
          <Field label="How far you'll go" error={outsideTeam ?? wrong.radius_m}>{(p) => <select {...p} className={inputClass} value={form.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })}>{reaches.filter(([m]) => !pilot || m <= pilot.max_radius_m || m === form.radius_m).map(([m, label]) => <option key={m} value={m}>{label}</option>)}{!reaches.some(([m]) => m === form.radius_m) && <option value={form.radius_m}>{form.radius_m} meters</option>}</select>}</Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date" error={pressed && !form.service_date ? 'Pick the date.' : wrong.service_date} hint={pilotDay?.note ?? undefined}>{(p) => <TextInput {...p} type="date" min={dayFromNow(0)} max={dayFromNow(list.limits.horizon_days)} value={form.service_date} onChange={(e) => set({ service_date: e.target.value, busy: [], decide_by: null, booking_closes_at: null, rain_date: null })} />}</Field>
            <Field label="From" error={wrong.hours}>{(p) => <TextInput {...p} type="time" step={900} value={form.window_start} onChange={(e) => set({ window_start: e.target.value, decide_by: null, booking_closes_at: null })} />}</Field>
            <Field label="Until" error={wrong.hours}>{(p) => <TextInput {...p} type="time" step={900} value={form.window_end} onChange={(e) => set({ window_end: e.target.value })} />}</Field>
          </div>
          <DateLook query={query} businessId={businessId} date={date0} from={form.window_start} to={form.window_end} day={dayId} />
          {asksMinutes && can('minutes_per_home') && minutesField}
          {!pantopus && <Choice crew type="checkbox" checked={useTime} onChange={() => { setUseTime(!useTime); if (useTime) set({ busy: [], ...(asksMinutes || packaged ? {} : { minutes_per_home: null }) }); }} title="I have other work that day" detail="Offer only the time that's left. Homes never see your other jobs." />}
          {useTime && !pantopus && (
            <div className="space-y-3 rounded-xl bg-app-surface-sunken p-3">
              {!date && <p className="text-sm text-app-text-secondary">Pick the date to see your other jobs.</p>}
              {date && jobs && <p className="text-sm leading-5 text-app-text-secondary">{jobs.length ? `On your calendar: ${[...new Set(jobs.map((job) => `${job.what}, ${job.time_text}`))].join('; ')}.` : 'Nothing is on your Pantopus calendar that day. Add the hours you\'re busy.'}</p>}
              {form.busy.map((job, i) => (
                <div key={i} className="flex items-center gap-2 [&>input]:min-w-0 [&>input]:flex-1 [&>input]:px-2"><TextInput type="time" aria-label={`Other job ${i + 1} starts`} value={job.start} onChange={(e) => set({ busy: form.busy.map((b, j) => (j === i ? { ...b, start: e.target.value } : b)) })} /><span className="text-sm text-app-text-secondary">to</span>
                  <TextInput type="time" aria-label={`Other job ${i + 1} ends`} value={job.end} onChange={(e) => set({ busy: form.busy.map((b, j) => (j === i ? { ...b, end: e.target.value } : b)) })} />
                  <button type="button" aria-label={`Remove other job ${i + 1}`} className="grid h-12 w-12 flex-none place-items-center rounded-xl border border-app-border-strong bg-app-surface text-app-text-secondary" onClick={() => set({ busy: form.busy.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden /></button></div>
              ))}
              {form.busy.length < 8 && date && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => set({ busy: [...form.busy, { start: form.window_start, end: '10:00' }] })}><Plus className="h-4 w-4" aria-hidden />Add busy hours</button>}
              {!asksMinutes && minutesField}
            </div>
          )}
    </>
  );
  // Around jobs it has anyway the crew comes whoever books, so that isn't asked.
  // A gap is a trip the crew makes anyway. Only when the pilot asks for a minimum is it said and shown.
  const privateTemplate = list.templates?.some((one) => one.service === form.service && privateTrip(one));
  const privateConditions = hideMinimum || privateTemplate || privateTrip(form) || trip.active || automaticChoice;
  const publicCount = privateConditions ? null : publicMinimum(form);
  const tripText = publicCount === null ? ENOUGH_WORK : `Goes ahead with ${publicCount} homes`;
  const commitment = can('commitment') && (!fill || form.commitment === 'conditional') && (
    <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Are you already coming here?</legend>
      <Choice crew name="crew-day-commitment" checked={form.commitment === 'guaranteed'} onChange={() => set({ commitment: 'guaranteed' })} title="Yes, I have a job nearby" detail="You come whoever books. One home is enough." />
      <Choice crew name="crew-day-commitment" checked={form.commitment === 'conditional'} onChange={() => { const homes = Math.max(2, Math.min(form.min_homes ?? 3, max)); set({ commitment: 'conditional', min_homes: homes, capacity: Math.max(homes, form.capacity) }); }} title="No, it's a separate trip" detail="It goes ahead only with enough homes. If it falls short, nobody pays." /></fieldset>
  );
  const minimum = form.commitment === 'conditional' && can('min_homes') && (!trip.proceeds || withHomes) && (
    <Card title="How many homes make it worth the trip?"><div className="space-y-4">
      {can('min_homes') && <>
        <Pills legend="Homes you need" name="crew-day-minimum" values={Array.from({ length: max - 1 }, (_, i) => i + 2)} value={form.min_homes ?? 2} onPick={(n) => set({ min_homes: n, capacity: Math.max(n, form.capacity) })} hint={privateConditions ? 'Only the scheduled check of card holds can confirm this day.' : 'You can confirm early at the same prices.'} />
        {!trip.proceeds && can('decide_by') && <Field label="Decide by" hint="At least two days before. Empty: a week before.">{(p) => <TextInput {...p} type="date" min={dayFromNow(0)} max={form.service_date || undefined} value={form.decide_by ? form.decide_by.slice(0, 10) : ''} onChange={(e) => set({ decide_by: e.target.value ? new Date(`${e.target.value}T18:00:00`).toISOString() : null })} />}</Field>}
      </>}
    </div></Card>
  );
  const tripFieldsPrivate = trip.fields && <div className="space-y-3">
    {trip.fields}
    {trip.proceeds && (form.commitment === 'conditional' ? <>
      <Choice crew type="checkbox" checked={withHomes} onChange={() => {
        setWithHomes(!withHomes);
        if (!withHomes && !form.min_homes) set({ min_homes: 2, capacity: Math.max(2, form.capacity) });
      }} title="Also require a minimum number of homes" detail="Both minimums must be met." />
      {withHomes && <Pills legend="Homes you need" name="trip-minimum" values={Array.from({ length: max - 1 }, (_, i) => i + 2)}
        value={homesNeeded ?? 2} onPick={(n) => set({ min_homes: n, capacity: Math.max(n, form.capacity) })} />}
    </> : <button type="button" className={secondaryButton} onClick={() => set({ commitment: 'conditional' })}>Make this a separate trip</button>)}
  </div>;
  const capacity = can('capacity') && (
    <Pills legend="Maximum homes" name="crew-day-capacity" values={Array.from({ length: max }, (_, i) => i + 1).filter((n) => form.commitment !== 'conditional' || !can('min_homes') || homesNeeded === null || n >= homesNeeded)} value={form.capacity} onPick={(n) => { ownHomes.current = true; pickedHomes.current = true; set({ capacity: n }); }} error={refused?.field === 'capacity' ? refused.text : null}
      hint={fits !== null && form.capacity > fits ? <span className="text-app-error">{fits > 0 ? `Only ${fits} ${fits === 1 ? 'fits' : 'fit'} ${inTime}.` : `No home fits ${inTime}.`}</span> : 'When the route is full, homes can join a waitlist.'} />
  );
  const rain = can('rain_date') && <RainDate query={query} businessId={businessId} dayId={dayId ?? null} form={form} said={rainDay} wrong={wrong} onChange={(next) => set({ rain_date: next })} />;
  const priceIntro = <p className="text-sm leading-5 text-app-text-secondary">Totals homes pay, tax included. {feePct === null ? 'The crew sees what it keeps before it says yes.' : `From a customer new to you, Pantopus keeps ${feePct}% of the price before tax and pays the card's fee. What you keep is worked out from that. One who paid you before has another rate.`} The price stays the same if someone cancels.</p>;
  const priceRows = (
    <>
        <PackagePrices key={form.service} setup={packages} prices={form.price_options} onChange={(price_options) => set({ price_options, minutes_per_home: longest(price_options) })} keep={keep}>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Kinds of homes</legend>
          {form.price_options.map((price, i) => <div key={price.id ?? i} className="space-y-2"><PriceRow keep={keep} kind="Home" index={i} price={price} untaxed={said.none} usual={list.usual_prices} onChange={(next) => setPrices(form.price_options.map((o, j) => (j === i ? next : o)))} onRemove={form.price_options.length > 1 ? () => setPrices(form.price_options.filter((_, j) => j !== i)) : null} /><PriceFor service={form.service} index={i} price={price} onChange={(takes) => set({ price_options: form.price_options.map((one, k) => (k === i ? { ...one, takes } : one)) })} /></div>)}
          {form.price_options.length < 6 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => setPrices([...form.price_options, { label: '', price_cents: null, needs_look: false }])}><Plus className="h-4 w-4" aria-hidden />Add a kind of home</button>}</fieldset>
        </PackagePrices>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Extras</legend>
          {form.add_ons.map((price, i) => <PriceRow key={price.id ?? i} keep={keep} kind="Extra" index={i} price={price} usual={[]} onChange={(next) => set({ add_ons: form.add_ons.map((o, j) => (j === i ? next : o)) })} onRemove={() => set({ add_ons: form.add_ons.filter((_, j) => j !== i) })} />)}
          {form.add_ons.length < 4 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => set({ add_ons: [...form.add_ons, { label: '', price_cents: null, needs_look: true }] })}><Plus className="h-4 w-4" aria-hidden />Add an extra</button>}</fieldset>
        {!privateConditions && !pantopus && businessId && <WorthIt businessId={businessId} form={form} taxBp={rateOf(tax) ?? 0} onPrices={(price_options) => set({ price_options })} />}
    </>
  );
  const taxAndReply = (
        <div className="space-y-4">
          {can('tax_rate_bp') && (pantopus ? <Field label="Sales tax inside these prices, %" hint="Leave it empty and the crew says it when it approves the day.">{(p) => <TextInput {...p} inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} />}</Field>
            : <TaxSaid tax={said} asked={pressed} onTax={(next) => { setTax(next.rate); set({ not_taxed: next.none }); }} />)}
          {!offering && <Field label="Answer quotes within">{(p) => <select {...p} className={inputClass} value={form.reply_hours} onChange={(e) => set({ reply_hours: Number(e.target.value) })}>{[4, 12, 24, 48, 72].concat([4, 12, 24, 48, 72].includes(form.reply_hours) ? [] : [form.reply_hours]).map((h) => <option key={h} value={h}>{h} hours</option>)}</select>}</Field>}
        </div>
  );
  const know = (
    <>
        <Lines label="What's included" values={form.included} max={6} placeholder="Clear gutters and flush downspouts" onChange={(included) => set({ included })} />
        <Lines label="What's extra" values={form.excluded} max={4} placeholder="Repairs need separate approval" onChange={(excluded) => set({ excluded })} />
        <Field label="Before the visit (optional)" hint="Shown before they book. Don't ask for gate codes here: homes add those privately after booking.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={form.prep_note} placeholder="Please leave the side gate accessible." onChange={(e) => set({ prep_note: e.target.value })} />}</Field>
        <Choice crew type="checkbox" checked={form.outside_only} onChange={() => set({ outside_only: !form.outside_only })} title="The work is all outside" detail="We tell homes they don't need to be there." />
    </>
  );
  const find = (
    <div className="space-y-2">
        <Choice crew name="crew-day-visibility" checked={!form.discoverable} onChange={() => set({ discoverable: false })} title="Only people with the link" detail="You share the link or a printed card." />
        <Choice crew name="crew-day-visibility" checked={form.discoverable} onChange={() => set({ discoverable: true })} title="Also people nearby on Pantopus" detail="It shows on your page and to homes inside the area." />
    </div>
  );
  // Pantopus fills this in without the crew's page, whose words these are otherwise; a crew's page without them comes from a server where the older hours are right.
  const cancelLine = <p className="text-sm leading-5 text-app-text-secondary">Homes can cancel free any time before you start the work. {list.hold_texts ? `${list.hold_texts[form.commitment]} They're charged after the home has seen the work.` : pantopus ? `Their card is held ${form.commitment === 'conditional' ? '36 hours before the visit at the earliest, and not before the trip can go ahead' : '24 hours before the visit, or right away if they book later'}. They're charged after they've seen the work.` : "Their card is held 24 to 48 hours before, and charged after they've seen the work."}</p>;
  const draft = draftLabel && <button type="button" className={secondaryButton} disabled={busy !== null} onClick={() => void submit(false)}><Busy on={busy === 'draft'}>{draftLabel}</Busy></button>;

  if (!steps) {
    return (
      <form ref={box} noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); press(); }}>
        {serviceField && <Card title="The work">{serviceField}</Card>}
        {assigning && !can('service_date') && <Card title="Who goes"><RouteTeam route={crew} pressed={pressed} change={() => setProblem('')} /></Card>}
        {can('service_date') && <Card title="Where and when"><div className="space-y-4">{tripFields}</div></Card>}
        {commitment}
        {minimum}
        {rain}
        {capacity && <Card>{capacity}</Card>}
        <Card title="Prices"><div className="space-y-4">{priceIntro}{priceRows}{!can('minutes_per_home') && kinds}{taxAndReply}</div></Card>
        <Card title="What homes should know"><div className="space-y-5">{know}</div></Card>
        <Card title="Who can find it">{find}</Card>
        {cancelLine}
        <Problem>{problem}</Problem>
        <div className="flex flex-col gap-2.5 sm:flex-row-reverse"><button type="submit" className={crewButton} disabled={busy !== null}><Busy on={busy === 'open'}>{submitLabel}</Busy></button>{draft}</div>
      </form>
    );
  }

  const canReplaceTemplate = !privateTemplate || (!!trip.controls && Object.prototype.hasOwnProperty.call(trip.data, 'worth'));
  const saveAsTemplate = async () => {
    if (!canReplaceTemplate || !onSaveTemplate || busy || templated === 'saving') return;
    const why = missingIn('prices');
    if (why) { stop(why); return; }
    setTemplated('saving');
    const { add_ons, included, excluded, outside_only, prep_note, capacity: homes, radius_m, minutes_per_home } = form;
    try {
      const savedTemplate = await onSaveTemplate(form.service, { ...trip.data, price_options: trip.options, add_ons, included: included.map((v) => v.trim()).filter(Boolean), excluded: excluded.map((v) => v.trim()).filter(Boolean), outside_only, prep_note, tax_rate_bp: rate, capacity: homes, radius_m, minutes_per_home: minutes_per_home ?? list.templates?.find((one) => one.service === form.service)?.minutes_per_home ?? null }, verify);
      if (!trip.matches(savedTemplate)) { onRefresh?.('Check the saved template before making another change.'); return; }
      setTemplated('saved');
    } catch (error) { refusedWrite(error); setProblem(apiError(error).message); setTemplated(''); }
  };
  const template = onSaveTemplate && list.templates && canReplaceTemplate && (templated === 'saved' ? <p role="status" className="text-sm font-medium leading-5 text-app-success">Saved. New {service?.label.toLowerCase()} days start from it.</p>
    : <button type="button" className={`${quietButton} -ml-3 !text-app-business`} disabled={templated === 'saving'} onClick={() => void saveAsTemplate()}><Busy on={templated === 'saving'}>{list.templates.some((one) => one.service === form.service) ? 'Update my template with this' : 'Keep this as my template'}</Busy></button>);
  const short = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const homesThatFit = Math.min(form.capacity, fits ?? form.capacity);
  // Set aside first: the sales tax inside a price was never the crew's.
  const taxIn = (total: number) => (rateOk && rate > 0 ? total - Math.round((total * 10000) / (10000 + rate)) : 0);
  const leaves = (total: number) => (keep(total) ?? 0) - taxIn(total) - (cost ?? 0);
  const signed = (cents: number) => (cents < 0 ? `−${dollars(-cents)}` : dollars(cents));
  const priced = form.price_options.filter((o) => o.label.trim() && !o.needs_look && o.price_cents);
  // In a pool a crew may offer before it can be paid: homes read that booking isn't open yet.
  const blocked = !(pool && onlyPayouts(list.readiness)) && list.readiness && (!list.readiness.ready || (offering && !(list.readiness.can_offer ?? list.readiness.documents_verified)));
  const paused = !offering && list.paid_routes && !list.paid_routes.open ? list.paid_routes.text : null;
  const columns = 'flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8';
  const side = 'contents lg:sticky lg:top-20 lg:block lg:space-y-5';
  const foot = (label: string, extra: ReactNode = null) => (
    <div className={`${footBar} ${besidePlus} space-y-2.5`}>
      <Problem>{problem}</Problem>
      {earliest && <button type="button" className={secondaryButton} onClick={() => {
        // Hours or a rain date set for the other day have to be looked at again; otherwise only the date changes.
        const again = useTime || Boolean(form.rain_date);
        set({ service_date: earliest, busy: [], rain_date: null });
        if (again) goTo('work');
      }}>Use {short(earliest)}</button>}
      <button type="submit" className={crewButton} disabled={busy !== null}><Busy on={busy === 'open'}>{label}</Busy></button>
      {extra}
    </div>
  );
  return (
    <form ref={box} noValidate className={aboveFoot} onSubmit={(e) => { e.preventDefault(); press(); }}>
      <ol ref={heading} tabIndex={-1} aria-label="Steps" className="mb-5 grid max-w-2xl grid-cols-3 gap-2 outline-none">
        {STEPS.map(([key, label], i) => { const at = STEPS.findIndex(([k]) => k === step); const tone = `flex min-h-11 w-full items-start border-t-4 pt-1.5 text-left text-[0.8125rem] leading-5 ${i <= at ? 'border-app-business' : 'border-app-border-strong'} ${i === at ? 'font-semibold text-app-business' : 'text-app-text-secondary'}`;
          return <li key={key} aria-current={i === at ? 'step' : undefined}>{i < at ? <button type="button" className={`${tone} hover:text-app-text`} onClick={() => goTo(key)}>{i + 1}. {label}</button> : <span className={tone}>{i + 1}. {label}</span>}</li>; })}
      </ol>
      {step === 'work' && (
        <div className={columns}>
          <div className="space-y-5">
            {route?.text && <p className={`rounded-xl p-3 text-sm font-medium leading-5 text-app-text ${route.open ? 'bg-app-business-bg' : 'bg-app-warning-bg'}`}>{route.text}</p>}
            {folds.trip ? <Card title="Your trip"><div className="space-y-4">{serviceField}{tripFields}</div></Card> : (
              <Card title="Your trip">
                <p className="text-[0.9375rem] font-semibold leading-6 text-app-text">{form.street_label}, {form.city}. {form.service_date ? `${short(form.service_date)}, ${clock(form.window_start)} to ${clock(form.window_end)}.` : ''}</p>
                <p className="mt-1 text-sm leading-5 text-app-text-secondary">{service?.label}. {REACH.find(([m]) => m === form.radius_m)?.[1] ?? `${form.radius_m} meters`}.{fitsText && ` ${fitsText}`}</p>
<div className="mt-3 space-y-2 empty:hidden"><DateLook query={query} businessId={businessId} date={date0} from={form.window_start} to={form.window_end} day={dayId} /></div>
                {assigning && <RouteTeam route={crew} pressed={pressed} change={() => setProblem('')} />}
                <button type="button" className={`${quietButton} -ml-3 mt-1 !text-app-business`} onClick={() => fold('trip')}><Pencil className="h-4 w-4" aria-hidden />Edit</button>
              </Card>
            )}
          </div>
          <div className={side}>{commitment}{minimum}{rain}{foot('Next: prices')}</div>
        </div>
      )}
      {step === 'prices' && (
        <div className={columns}>
          <Card title="Prices"><div className="space-y-4">{priceIntro}{priceRows}{taxAndReply}{tripFieldsPrivate}{template}</div></Card>
          <div className={side}>
            {fits !== null && <StateCard tone={fits > 0 ? 'good' : 'warn'} title={fits > 0 ? `${fits} ${fits === 1 ? 'home fits' : 'homes fit'}` : 'No home fits'} body={fits > 0 ? `At ${counts} minutes for ${packaged ? 'the longest package' : 'each one'}, ${inTime}.` : 'Change the hours or the minutes for one home.'} />}
            <Card>{capacity}</Card>
            <Folded title="What homes should know" line={[form.included.filter((v) => v.trim()).join(', ') || 'Nothing listed as included', form.prep_note.trim() ? 'with a note' : ''].filter(Boolean).join(', ')} open={folds.know} onToggle={() => fold('know')}>{know}</Folded>
            {can('discoverable') && <Folded title="Who can find it" line={form.discoverable ? 'Anyone with the link, and people nearby on Pantopus.' : 'Only people with the link.'} open={folds.find} onToggle={() => fold('find')}>{find}</Folded>}
            {foot('Next: preview', pressed && taxAsked ? draft : null)}
          </div>
        </div>
      )}
      {step === 'preview' && (
        <div className={columns}>
          <Card title="What homes will see">
            {offering ? <div className="space-y-3"><When>{form.service_date ? `${short(form.service_date)}, ${clock(form.window_start)} to ${clock(form.window_end)}` : 'No date yet'}</When>
              <OfferTerms offer={{ price_options: form.price_options.filter((o) => o.label.trim()).map(({ label, price_cents, needs_look }, i) => ({ label, price_cents, needs_look, id: String(i) })), add_ons: form.add_ons.filter((o) => o.label.trim()).map(({ label, price_cents, needs_look }, i) => ({ label, price_cents, needs_look, id: String(i) })), needs_text: form.commitment === 'guaranteed' ? 'Comes for one home' : tripText, included: form.included.filter((v) => v.trim()), excluded: form.excluded.filter((v) => v.trim()), outside_only: form.outside_only, prep_note: form.prep_note || null,
                rain_date: form.rain_date ? { date: form.rain_date.date, window_start: form.rain_date.window_start ?? form.window_start, window_end: form.rain_date.window_end ?? form.window_end, date_text: short(form.rain_date.date), window_text: `${clock(form.rain_date.window_start ?? form.window_start)} to ${clock(form.rain_date.window_end ?? form.window_end)}` } : null }} />
              {note.trim() && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{note.trim()}”</p>}</div>
            : <OfferPreview picture offer={previewForHomes({ ...form, service_label: service?.label ?? form.service, tax_rate_bp: rateOk ? rate : 0, crew_name: null, date_text: null, window_text: null, decide_by_text: null, prep_note: form.prep_note || null, min_homes: publicCount })} feePct={null} />}
          </Card>
          <div className={side}>
            {blocked && offering && <StateCard tone="warn" title="Not ready to send offers yet" body={list.readiness?.offer_text ?? 'Publish your page, set up payouts and have Pantopus check your documents first.'} />}
            {blocked && !offering && <StateCard tone="warn" title="Not ready to open yet" body={`${list.readiness?.missing.includes('publish_page') ? 'Publish your page' : ''}${(list.readiness?.missing.length ?? 0) > 1 ? ' and set up payouts' : list.readiness?.missing.includes('set_up_payouts') ? 'Set up payouts' : ''} first. Keep this as a draft and open it then.`} />}
            {!blocked && paused && <StateCard tone="neutral" title="Paid bookings aren't open right now" body={paused} />}
            {offering && !blocked && <StateCard tone="info" title={`An offer to ${offering}`} body={pool ? "It opens nothing and doesn't block your calendar. Each home says for itself whether it works. You read when several do, and open your day when you like. Other crews never see it." : "It opens nothing and doesn't block your calendar. If a home picks it, you check your calendar and say yes or no. Other crews never see it."} />}
            {offerKey && <Card title="Your private preference">
              <Choice crew type="checkbox" checked={automaticChoice} onChange={() => setPreference(automaticChoice ? null : offerKey)}
                title="Allow automatic acceptance for this offer only" detail="This saves a preference. You still have to check the calendar and confirm the offer yourself." />
            </Card>}
            {offering && <Card title="With your offer"><div className="space-y-4">
              <Field label="A note to the homes (optional)" hint="Phone numbers and email addresses are taken out.">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="We're on the next street that morning." />}</Field>
              <Field label={pool ? 'How long your offer stands' : 'It lasts'}>{(p) => <select {...p} className={inputClass} value={pool ? days : hours} onChange={(e) => (pool ? setDays : setHours)(Number(e.target.value))}>{pool ? [...new Set([pool.usual, 10, 7, 5, pool.least])].filter((n) => n >= pool.least && n <= pool.usual).sort((a, b) => b - a).map((n) => <option key={n} value={n}>{n} days</option>) : [24, 18, 12].map((n) => <option key={n} value={n}>{n} hours</option>)}</select>}</Field></div></Card>}
            {!offering && !blocked && !paused && list.readiness?.documents_verified === false && <StateCard tone="info" title="Pantopus looks at it first" body="We check a crew's first days until its documents are verified. Homes can book once we've opened it." />}
            {!privateConditions && priced.length > 0 && feePct !== null && <Card title="Only you see this"><Rows rows={[...priced.map((o) => ({ label: `You keep, ${o.label}`, value: dollars(keep(o.price_cents ?? 0) ?? 0) })), ...(rate > 0 && rateOk ? [{ label: `Sales tax to set aside, ${priced[0].label}`, value: `−${dollars(taxIn(priced[0].price_cents ?? 0))}` }] : []), ...(cost ? [{ label: 'Your cost for each stop', value: `−${dollars(cost)}` }] : []),
              ...(homesThatFit > 0 ? [{ label: <>{homesThatFit === 1 ? 'If one home books' : `If ${homesThatFit} homes book`}<span className="block text-[0.8125rem] font-normal text-app-text-secondary">{priced[0].label}{cost ? ', after your costs' : ', before your costs'}</span></>, value: signed(homesThatFit * leaves(priced[0].price_cents ?? 0)), strong: true }] : []),
              ...(homesThatFit > 1 && form.commitment === 'guaranteed' ? [{ label: 'If only one books', value: signed(leaves(priced[0].price_cents ?? 0)) }] : [])]} />
              <div className="mt-3"><Field label="What one stop costs you (optional)" hint="Labor, fuel, dumping. It stays on this page.">{(p) => <DollarInput {...p} cents={cost} parse={parseDollars} placeholder="85" onCents={setCost} />}</Field></div><p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">For customers new to you, after Pantopus&apos;s {feePct}%. Pantopus pays the card&apos;s fee. Customers who paid you before have another rate. {rate > 0 ? 'Sales tax is still inside what you keep for each home, yours to report and pay.' : said.none ? 'You said that this work isn\'t taxed.' : 'You report and pay any tax.'} Your other jobs are never on the invitation.</p></Card>}
            <Card title={offering ? 'The trip' : 'This day'}><Rows rows={[{ label: 'Goes ahead', value: form.commitment === 'guaranteed' ? 'Whoever books' : tripText }, { label: 'Maximum homes', value: form.capacity }, ...(offering ? [] : [{ label: 'Found by', value: form.discoverable ? 'Link and people nearby' : 'Link only' }])]} /></Card>
            {cancelLine}
            {blocked && offering ? null : blocked || paused ? (
              <div className={`${footBar} ${besidePlus} space-y-2.5`}><Problem>{problem}</Problem><button type="button" className={crewButton} disabled={busy !== null} onClick={() => void submit(false)}><Busy on={busy === 'draft'}>{draftLabel ?? 'Save as a draft'}</Busy></button></div>
            ) : foot(submitLabel, draft)}
          </div>
        </div>
      )}
    </form>
  );
}
