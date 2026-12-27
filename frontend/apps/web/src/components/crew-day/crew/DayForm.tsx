'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { apiError, parseDollars } from '@/components/money/money';
import BottomSheet from '@/components/ui/BottomSheet';
import OfferPreview from './OfferPreview';
import { Busy, Card, Choice, DollarInput, Field, Problem, TextArea, TextInput, crewButton, dollars, inputClass, secondaryButton } from '../parts';

type Form = crewDays.CrewDayForm;
type Price = crewDays.CrewDayPriceInput;

const pad = (n: number) => String(n).padStart(2, '0');
/** A date some days from today, on this device's calendar. */
export const dayFromNow = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const REACH = [[200, 'Just this street'], [400, 'A few blocks'], [800, 'About half a mile']] as const;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export const blankForm = (service: string, included: string[]): Form => ({
  service, street_label: '', city: '', state: '', center: { latitude: 0, longitude: 0 }, radius_m: 400, service_date: '', window_start: '08:00', window_end: '14:00', capacity: 5, commitment: 'guaranteed', min_homes: 3,
  show_count: true, discoverable: false, minutes_per_home: null, busy: [], reply_hours: 24, tax_rate_bp: 0, included, excluded: ['Repairs need separate approval'], outside_only: true, prep_note: '',
  price_options: [{ label: 'One story', price_cents: null, needs_look: false }, { label: 'Two stories', price_cents: null, needs_look: true }], add_ons: [],
});

/** Lines a person adds and removes ("What's included"). */
function Lines({ label, hint, values, onChange, max, placeholder, disabled }: { label: string; hint?: string; values: string[]; onChange: (values: string[]) => void; max: number; placeholder: string; disabled?: boolean }) {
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

function PriceRow({ price, usual, onChange, onRemove, kind, index, keep }: { keep: (cents: number) => number; price: Price; usual: crewDays.CrewDayList['usual_prices']; onChange: (price: Price) => void; onRemove: (() => void) | null; kind: string; index: number }) {
  // A saving is only ever shown against the crew's own published price for the same work.
  const higher = price.price_cents === null ? [] : usual.filter((item) => item.price_cents > (price.price_cents ?? 0));
  return (
    <div className="space-y-3 rounded-xl border border-app-border p-3">
      <div className="grid grid-cols-[1fr_auto] gap-3 sm:grid-cols-[1fr_9rem_auto]">
        <TextInput className="col-span-2 sm:col-span-1" aria-label={`${kind} ${index + 1}, name`} value={price.label} maxLength={60} placeholder={kind === 'Home' ? 'One story' : 'Gutter guards'} onChange={(e) => onChange({ ...price, label: e.target.value })} />
        {price.needs_look ? <span className="grid h-12 place-items-center rounded-xl bg-app-surface-sunken px-3 text-sm font-medium text-app-text-secondary">Private quote</span>
          : <DollarInput aria-label={`${kind} ${index + 1}, total with tax`} cents={price.price_cents} parse={parseDollars} placeholder="176" onCents={(cents) => onChange({ ...price, price_cents: cents })} />}
        {onRemove && <button type="button" aria-label={`Remove ${price.label || kind}`} className="grid h-12 w-12 place-items-center rounded-xl border border-app-border-strong text-app-text-secondary hover:bg-app-hover" onClick={onRemove}><Trash2 className="h-4 w-4" aria-hidden /></button>}
      </div>
      {!price.needs_look && price.price_cents ? <p className="text-sm leading-5 text-app-text-secondary">You keep <strong className="font-semibold text-app-text">{dollars(keep(price.price_cents))}</strong></p> : null}
      <Choice type="checkbox" checked={price.needs_look} onChange={() => onChange({ ...price, needs_look: !price.needs_look, price_cents: null, usual_item_id: undefined })} title="I look at each one and send a private quote" />
      {kind === 'Home' && !price.needs_look && higher.length > 0 && (
        <Field label="Show a saving against" hint="Only your own catalog price for the same work.">{(p) => <select {...p} className={inputClass} value={price.usual_item_id ?? ''} onChange={(e) => onChange({ ...price, usual_item_id: e.target.value || undefined })}><option value="">Don&apos;t show a saving</option>{higher.map((item) => <option key={item.id} value={item.id}>{item.name}, {dollars(item.price_cents)}</option>)}</select>}</Field>
      )}
    </div>
  );
}

/**
 * The form a Crew Day is made and changed with. `editable`: the fields an open day may still change (null: all of them).
 * `fill` starts from the other jobs of the date, as hours, so only the time left is offered.
 */
export default function DayForm({ businessId, start, list, editable = null, fill = false, submitLabel, draftLabel, onSubmit, pantopus = false, preview = false }: {
  businessId: string; start: Form; list: Pick<crewDays.CrewDayList, 'services' | 'usual_prices' | 'fee_pct' | 'limits'>; editable?: string[] | null; fill?: boolean; submitLabel: string; draftLabel?: string;
  onSubmit: (form: Form, open: boolean) => Promise<void>; pantopus?: boolean;
  /** Shows the invitation as homes will see it before it is sent. */
  preview?: boolean;
}) {
  const [form, setForm] = useState(start);
  const [typed, setTyped] = useState(start.street_label ? `${start.street_label}, ${start.city}` : '');
  const [jobs, setJobs] = useState<{ id: string; what: string; start: string; end: string; time_text: string }[] | null>(null);
  const [useTime, setUseTime] = useState(fill || start.busy.length > 0 || start.minutes_per_home !== null);
  const [tax, setTax] = useState(start.tax_rate_bp ? String(start.tax_rate_bp / 100) : '');
  const [busy, setBusy] = useState<'open' | 'draft' | null>(null);
  const [problem, setProblem] = useState('');
  const can = (field: string) => !editable || editable.includes(field);
  const set = (change: Partial<Form>) => setForm((now) => ({ ...now, ...change }));
  const { service_date: date } = form;

  useEffect(() => {
    if (!useTime || !date || pantopus) { setJobs(null); return undefined; }
    let live = true;
    crewDays.crewJobs(businessId, date).then((r) => {
      if (!live) return;
      setJobs(r.jobs);
      setForm((now) => (now.busy.length ? now : { ...now, busy: r.jobs.map(({ start: from, end }) => ({ start: from, end })), minutes_per_home: now.minutes_per_home ?? 45 }));
    }).catch(() => { if (live) setJobs([]); });
    return () => { live = false; };
  }, [businessId, date, useTime, pantopus]);

  // What fits, to say as they type; the server has the last word.
  const fits = useMemo(() => {
    if (!useTime || !form.minutes_per_home) return null;
    const [from, to] = [minutes(form.window_start), minutes(form.window_end)];
    const taken = [...form.busy].sort((a, b) => a.start.localeCompare(b.start)).reduce((sum, job) => sum + Math.max(0, Math.min(to, minutes(job.end)) - Math.max(from, minutes(job.start))), 0);
    return Math.max(0, Math.floor((to - from - taken) / form.minutes_per_home));
  }, [useTime, form.minutes_per_home, form.window_start, form.window_end, form.busy]);
  const service = list.services.find((s) => s.key === form.service);
  const max = list.limits.capacity;

  const rate = tax.trim() === '' ? 0 : Math.round(Number(tax) * 100);
  const keep = (cents: number) => keeps(cents, Number.isFinite(rate) ? rate : 0, list.fee_pct);
  const [looking, setLooking] = useState(false);

  const submit = async (open: boolean, seen = false) => {
    if (busy) return;
    setProblem('');
    if (!form.street_label.trim() || !form.center.latitude) { setProblem('Pick an address on the street from the list, so homes nearby can find their price.'); return; }
    if (!form.service_date) { setProblem('Pick the date.'); return; }
    if (!Number.isFinite(rate)) { setProblem('Enter the sales tax as a percent, like 8.7.'); return; }
    if (open && preview && !seen) {
      if (!form.price_options.some((o) => o.label.trim() && (o.needs_look || o.price_cents))) { setProblem('Set at least one price.'); return; }
      setLooking(true);
      return;
    }
    setBusy(open ? 'open' : 'draft');
    try {
      await onSubmit({ ...form, tax_rate_bp: rate, busy: useTime ? form.busy : [], minutes_per_home: useTime ? form.minutes_per_home : null, included: form.included.map((v) => v.trim()).filter(Boolean), excluded: form.excluded.map((v) => v.trim()).filter(Boolean),
        ...(form.commitment === 'guaranteed' ? { show_count: false } : {}) }, open);
    } catch (error) {
      setProblem(apiError(error).message);
      setLooking(false);
      setBusy(null);
    }
  };

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(true); }}>
      {can('service') && (
        <Card title="The work"><div className="space-y-4">
          <Field label="Service">{(p) => <select {...p} className={inputClass} value={form.service} onChange={(e) => { const next = list.services.find((s) => s.key === e.target.value); set({ service: e.target.value, ...(service && JSON.stringify(form.included) === JSON.stringify(service.included) ? { included: next?.included ?? [] } : {}) }); }}>{list.services.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>}</Field>
        </div></Card>
      )}
      {can('service_date') && (
        <Card title="Where and when"><div className="space-y-4">
          <Field label="Any address on the street" hint={form.center.latitude ? `Homes will see "${form.street_label}, ${form.city}", never this address.` : 'It sets the middle of the area. Homes see only the street and city.'}>
            {(p) => <AddressAutocomplete id={p.id} value={typed} streetOnly quietUntilTyped hintText={null} inputClassName={inputClass} placeholder="1410 Maple Street" onChange={(v) => { setTyped(v); }}
              onSelectNormalized={(n) => { setTyped(n.address); set({ street_label: n.address.replace(/^\s*\d+\S*\s+/, '').split(',')[0], city: n.city, state: n.state, center: { latitude: n.latitude ?? 0, longitude: n.longitude ?? 0 } }); }} />}
          </Field>
          <Field label="How far you'll go">{(p) => <select {...p} className={inputClass} value={form.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })}>{REACH.map(([m, label]) => <option key={m} value={m}>{label}</option>)}{!REACH.some(([m]) => m === form.radius_m) && <option value={form.radius_m}>{form.radius_m} meters</option>}</select>}</Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date">{(p) => <TextInput {...p} type="date" min={dayFromNow(0)} max={dayFromNow(list.limits.horizon_days)} value={form.service_date} onChange={(e) => set({ service_date: e.target.value, busy: [], decide_by: null, booking_closes_at: null })} />}</Field>
            <Field label="From">{(p) => <TextInput {...p} type="time" step={900} value={form.window_start} onChange={(e) => set({ window_start: e.target.value, decide_by: null, booking_closes_at: null })} />}</Field>
            <Field label="Until">{(p) => <TextInput {...p} type="time" step={900} value={form.window_end} onChange={(e) => set({ window_end: e.target.value })} />}</Field>
          </div>
          {!pantopus && <Choice type="checkbox" checked={useTime} onChange={() => { setUseTime(!useTime); if (useTime) set({ busy: [], minutes_per_home: null }); }} title="I have other work that day" detail="Offer only the time that's left. Homes never see your other jobs." />}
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
              <Field label="Minutes for one home" hint={fits === null ? undefined : fits > 0 ? `${fits} ${fits === 1 ? 'home fits' : 'homes fit'} in the time left.` : 'No home fits in the time left.'}>{(p) => <TextInput {...p} type="number" min={10} max={600} step={5} value={form.minutes_per_home ?? ''} onChange={(e) => set({ minutes_per_home: e.target.value ? Number(e.target.value) : null })} />}</Field>
            </div>
          )}
        </div></Card>
      )}
      {can('capacity') && (
        <Card title="Homes"><div className="space-y-4">
          <Field label="How many homes can you do?" hint={`Up to ${max}. A full route offers a waitlist.`}>{(p) => <select {...p} className={inputClass} value={form.capacity} onChange={(e) => set({ capacity: Number(e.target.value), min_homes: Math.min(form.min_homes ?? 2, Number(e.target.value)) })}>{Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}{fits !== null && n > fits ? ' (more than fits)' : ''}</option>)}</select>}</Field>
          {can('commitment') && (
            <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">When does it go ahead?</legend>
              <Choice name="crew-day-commitment" checked={form.commitment === 'guaranteed'} onChange={() => set({ commitment: 'guaranteed' })} title="Guaranteed" detail="You come whoever books. Best when you have a job nearby." />
              <Choice name="crew-day-commitment" checked={form.commitment === 'conditional'} disabled={form.capacity < 2} onChange={() => set({ commitment: 'conditional', min_homes: Math.max(2, Math.min(form.min_homes ?? 3, form.capacity)) })} title="Only with enough homes" detail="It confirms by itself at your minimum. You can confirm sooner at the same prices. If it falls short, nobody pays." /></fieldset>
          )}
          {form.commitment === 'conditional' && can('min_homes') && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Homes you need">{(p) => <select {...p} className={inputClass} value={form.min_homes ?? 2} onChange={(e) => set({ min_homes: Number(e.target.value) })}>{Array.from({ length: form.capacity - 1 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}</option>)}</select>}</Field>
              <Field label="Decide by" hint="At least two days before. Empty: a week before.">{(p) => <TextInput {...p} type="date" min={dayFromNow(0)} max={form.service_date || undefined} value={form.decide_by ? form.decide_by.slice(0, 10) : ''} onChange={(e) => set({ decide_by: e.target.value ? new Date(`${e.target.value}T18:00:00`).toISOString() : null })} />}</Field>
            </div>
          )}
          {form.commitment === 'conditional' && can('show_count') && <Choice type="checkbox" checked={form.show_count} onChange={() => set({ show_count: !form.show_count })} title="Show how many homes have joined" detail="A number on the invitation, never who or which homes." />}
        </div></Card>
      )}
      <Card title="Prices"><div className="space-y-4">
        <p className="text-sm leading-5 text-app-text-secondary">Totals homes pay, tax included. Pantopus keeps {list.fee_pct}% of the price before tax, card processing included. The price stays the same if someone cancels.</p>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Kinds of homes</legend>
          {form.price_options.map((price, i) => <PriceRow key={price.id ?? i} keep={keep} kind="Home" index={i} price={price} usual={list.usual_prices} onChange={(next) => set({ price_options: form.price_options.map((o, j) => (j === i ? next : o)) })} onRemove={form.price_options.length > 1 ? () => set({ price_options: form.price_options.filter((_, j) => j !== i) }) : null} />)}
          {form.price_options.length < 6 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => set({ price_options: [...form.price_options, { label: '', price_cents: null, needs_look: false }] })}><Plus className="h-4 w-4" aria-hidden />Add a kind of home</button>}</fieldset>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Extras</legend>
          {form.add_ons.map((price, i) => <PriceRow key={price.id ?? i} keep={keep} kind="Extra" index={i} price={price} usual={[]} onChange={(next) => set({ add_ons: form.add_ons.map((o, j) => (j === i ? next : o)) })} onRemove={() => set({ add_ons: form.add_ons.filter((_, j) => j !== i) })} />)}
          {form.add_ons.length < 4 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => set({ add_ons: [...form.add_ons, { label: '', price_cents: null, needs_look: true }] })}><Plus className="h-4 w-4" aria-hidden />Add an extra</button>}</fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {can('tax_rate_bp') && <Field label="Sales tax inside these prices, %" hint="Leave empty if this work isn't taxed. You report and pay it.">{(p) => <TextInput {...p} inputMode="decimal" value={tax} placeholder="0" onChange={(e) => setTax(e.target.value)} />}</Field>}
          <Field label="Answer quotes within">{(p) => <select {...p} className={inputClass} value={form.reply_hours} onChange={(e) => set({ reply_hours: Number(e.target.value) })}>{[4, 12, 24, 48, 72].concat([4, 12, 24, 48, 72].includes(form.reply_hours) ? [] : [form.reply_hours]).map((h) => <option key={h} value={h}>{h} hours</option>)}</select>}</Field>
        </div>
      </div></Card>
      <Card title="What homes should know"><div className="space-y-5">
        <Lines label="What's included" values={form.included} max={6} placeholder="Clear gutters and flush downspouts" onChange={(included) => set({ included })} />
        <Lines label="What's extra" values={form.excluded} max={4} placeholder="Repairs need separate approval" onChange={(excluded) => set({ excluded })} />
        <Field label="Before the visit (optional)" hint="Shown before they book. Don't ask for gate codes here: homes add those privately after booking.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={form.prep_note} placeholder="Please leave the side gate accessible." onChange={(e) => set({ prep_note: e.target.value })} />}</Field>
        <Choice type="checkbox" checked={form.outside_only} onChange={() => set({ outside_only: !form.outside_only })} title="The work is all outside" detail="We tell homes they don't need to be there." />
      </div></Card>
      <Card title="Who can find it"><div className="space-y-2">
        <Choice name="crew-day-visibility" checked={!form.discoverable} onChange={() => set({ discoverable: false })} title="Only people with the link" detail="You share the link or a printed card." />
        <Choice name="crew-day-visibility" checked={form.discoverable} onChange={() => set({ discoverable: true })} title="Also people nearby on Pantopus" detail="It shows on your page and to homes inside the area." />
      </div></Card>
      <p className="text-sm leading-5 text-app-text-secondary">Homes can cancel free any time before you start the work. Their card is held 24 to 48 hours before, and charged after they&apos;ve seen the work.</p>
      <Problem>{problem}</Problem>
      <div className="flex flex-col gap-2.5 sm:flex-row-reverse">
        <button type="submit" className={crewButton} disabled={busy !== null}><Busy on={busy === 'open'}>{preview ? 'See what homes will see' : submitLabel}</Busy></button>
        {draftLabel && <button type="button" className={secondaryButton} disabled={busy !== null} onClick={() => void submit(false)}><Busy on={busy === 'draft'}>{draftLabel}</Busy></button>}
      </div>
      <BottomSheet open={looking} onClose={() => setLooking(false)} title="What homes will see" subhead={pantopus ? undefined : 'Nobody sees it until you open it.'} tall>
        <div className="space-y-5 pb-4">
          <OfferPreview feePct={list.fee_pct} offer={{ ...form, service_label: service?.label ?? form.service, tax_rate_bp: rate, crew_name: null, date_text: null, window_text: null, decide_by_text: null, prep_note: form.prep_note || null, min_homes: form.min_homes ?? null }} />
          <button type="button" className={crewButton} disabled={busy !== null} onClick={() => void submit(true, true)}><Busy on={busy === 'open'}>{submitLabel}</Busy></button>
          <button type="button" className={secondaryButton} disabled={busy !== null} onClick={() => setLooking(false)}>Keep editing</button>
        </div>
      </BottomSheet>
    </form>
  );
}
