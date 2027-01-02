'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Plus } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { NotMine } from '../lostTap';
import { useShown } from '../newest';
import { Busy, Card, Choice, Field, Problem, TextArea, TextInput, aboveFoot, besidePlus, besideRound, crewButton, dollars, footBar, inputClass, quietButton, secondaryButton } from '../parts';
import { Lines, Pills, PriceRow, REACH, blankForm, keeps } from './DayForm';
import PackagePrices, { packageProblem, usePackagePrices, usesPackages } from './PackagePrices';
import KindMinutes, { hasOwn, inOrder, longest, wrongKind } from './KindMinutes';
import { rateOf } from './TaxSaid';
import { CLOSED, ReloadButton, closedText } from './closedPage';
import { useCrewAccess } from './useCrewAccess';

type Input = crewDays.CrewDayTemplateInput;
const inputOf = (from: Input): Input => ({ price_options: from.price_options, add_ons: from.add_ons, included: from.included, excluded: from.excluded, outside_only: from.outside_only, prep_note: from.prep_note ?? '', tax_rate_bp: from.tax_rate_bp ?? 0, capacity: from.capacity, radius_m: from.radius_m, minutes_per_home: from.minutes_per_home ?? null });

// Typed and not saved yet, for this tab only: leaving and coming back loses nothing.
const draftKey = (businessId: string, service: string) => `pantopus.crew-day-template.${businessId}.${service}`;
const readDraft = (key: string): { form: Input; tax: string } | null => { try { return JSON.parse(window.sessionStorage.getItem(key) || 'null'); } catch { return null; } };

/** What a crew keeps for one kind of work. Nothing about a street, a date or a home belongs here. */
function TemplateForm({ businessId, service, list, ask, current, onClosed, onDone }: Pick<ReturnType<typeof useCrewAccess>, 'ask' | 'current'> & { /** Refused for good: this form goes with the page, which says why. */ onClosed: (error: unknown) => void; businessId: string; service: crewDays.CrewDayList['services'][number]; list: crewDays.CrewDayList; onDone: () => void }) {
  const kept = list.templates?.find((one) => one.service === service.key);
  const key = draftKey(businessId, service.key);
  const [draft] = useState(() => readDraft(key));
  const [form, setForm] = useState<Input>(() => draft?.form ?? inputOf(kept ?? blankForm(service.key, service.included)));
  const [tax, setTax] = useState(draft?.tax ?? (form.tax_rate_bp ? String(form.tax_rate_bp / 100) : ''));
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current) { touched.current = true; return; }
    try { window.sessionStorage.setItem(key, JSON.stringify({ form, tax })); } catch { /* It still works on this page. */ }
  }, [key, form, tax]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Input>) => { setProblem(''); setForm((now) => ({ ...now, ...change })); };
  const packages = usePackagePrices(businessId, service.key);
  const packaged = usesPackages(form.price_options);
  const setPrices = (price_options: Input['price_options']) => set(inOrder(price_options));
  const kindWrong = packaged ? null : wrongKind(form.price_options);
  const typedRate = rateOf(tax);
  const rateOk = typedRate !== null;
  const rate = typedRate ?? 0;
  const keep = (cents: number) => keeps(cents, rateOk ? rate : 0, list.fee_pct);
  const swap = <T,>(values: T[], at: number, next: T) => values.map((value, i) => (i === at ? next : value));
  const save = async () => {
    if (busy) return;
    const incomplete = packageProblem(form.price_options, packages);
    if (incomplete) { setProblem(incomplete); return; }
    const half = [...form.price_options, ...form.add_ons].find((o) => !o.label.trim() || (!o.needs_look && !o.price_cents));
    if (half) { setProblem(half.label.trim() ? `Set a price for "${half.label.trim()}", or choose to look at each one.` : 'Give every price a name, or remove the line.'); return; }
    if (kindWrong) { setProblem(kindWrong.text); return; }
    if (!rateOk) { setProblem('Enter the sales tax as a percent from 0 to 15, like 8.7.'); return; }
    setBusy(true);
    const lines = (values: string[]) => values.map((v) => v.trim()).filter(Boolean);
    try {
      await ask(() => crewDays.saveTemplate(businessId, service.key, { ...form, tax_rate_bp: rate, included: lines(form.included), excluded: lines(form.excluded) }), isServerBehind);
      try { window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ }
      toast.success('Template saved');
      onDone();
    } catch (error) { if (!current()) { onClosed(error); return; } setProblem(apiError(error).message); setBusy(false); }
  };
  return (
    <form noValidate className={`${aboveFoot} flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Card title="Prices"><div className="space-y-4">
        <p className="text-sm leading-5 text-app-text-secondary">Totals homes pay, tax included. You can change them on any day. What you keep is for a customer new to you.</p>
        <PackagePrices key={service.key} setup={packages} prices={form.price_options} onChange={(price_options) => set({ price_options, minutes_per_home: longest(price_options) })} keep={keep}>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Kinds of homes</legend>
          {form.price_options.map((price, i) => <PriceRow key={i} asks={false} keep={keep} kind="Home" index={i} price={price} usual={list.usual_prices} onChange={(next) => setPrices(swap(form.price_options, i, next))} onRemove={form.price_options.length > 1 ? () => setPrices(form.price_options.filter((_, j) => j !== i)) : null} />)}
          {form.price_options.length < 6 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => setPrices([...form.price_options, { label: '', price_cents: null, needs_look: false }])}><Plus className="h-4 w-4" aria-hidden />Add a kind of home</button>}</fieldset>
        </PackagePrices>
        <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold text-app-text">Extras</legend>
          {form.add_ons.map((price, i) => <PriceRow key={i} keep={keep} kind="Extra" index={i} price={price} usual={[]} onChange={(next) => set({ add_ons: swap(form.add_ons, i, next) })} onRemove={() => set({ add_ons: form.add_ons.filter((_, j) => j !== i) })} />)}
          {form.add_ons.length < 4 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => set({ add_ons: [...form.add_ons, { label: '', price_cents: null, needs_look: true }] })}><Plus className="h-4 w-4" aria-hidden />Add an extra</button>}</fieldset>
        <Field label="Sales tax inside these prices, %" hint="You can leave it empty. Each day and each offer asks you for it.">{(p) => <TextInput {...p} inputMode="decimal" value={tax} onChange={(e) => { setProblem(''); setTax(e.target.value); }} />}</Field>
      </div></Card>
      <div className="contents lg:block lg:space-y-5">
        <Card title="The trip"><div className="space-y-4">
          <Pills legend="Maximum homes" name="crew-day-template-capacity" values={Array.from({ length: list.limits.capacity }, (_, i) => i + 1)} value={form.capacity} onPick={(capacity) => set({ capacity })} />
          <Field label="How far you'll go">{(p) => <select {...p} className={inputClass} value={form.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })}>{REACH.map(([m, label]) => <option key={m} value={m}>{label}</option>)}{!REACH.some(([m]) => m === form.radius_m) && <option value={form.radius_m}>{form.radius_m} meters</option>}</select>}</Field>
          {!packaged && !hasOwn(form.price_options) && <Field label="Minutes for one home (optional)">{(p) => <TextInput {...p} type="number" min={10} max={600} step={5} value={form.minutes_per_home ?? ''} onChange={(e) => set({ minutes_per_home: e.target.value ? Number(e.target.value) : null })} />}</Field>}
          {!packaged && (form.minutes_per_home || hasOwn(form.price_options)) && <KindMinutes prices={form.price_options} day={form.minutes_per_home} wrong={problem && kindWrong ? kindWrong : null} note={form.minutes_per_home ? `Until a day can mix short and long homes, each one counts as ${form.minutes_per_home} minutes.` : undefined} onChange={setPrices} />}
        </div></Card>
        <Card title="What homes should know"><div className="space-y-5">
          <Lines label="What's included" values={form.included} max={6} placeholder="Clear gutters and flush downspouts" onChange={(included) => set({ included })} />
          <Lines label="What's extra" values={form.excluded} max={4} placeholder="Repairs need separate approval" onChange={(excluded) => set({ excluded })} />
          <Field label="Before the visit (optional)" hint="The same words go to every street. Leave out anything about one home.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={form.prep_note ?? ''} placeholder="Please leave the side gate accessible." onChange={(e) => set({ prep_note: e.target.value })} />}</Field>
          <Choice crew type="checkbox" checked={form.outside_only} onChange={() => set({ outside_only: !form.outside_only })} title="The work is all outside" detail="We tell homes they don't need to be there." />
        </div></Card>
        <div className={`${footBar} ${besidePlus} space-y-2.5`}><Problem>{problem}</Problem><button type="submit" className={crewButton} disabled={busy}><Busy on={busy}>Save this template</Busy></button></div>
      </div>
    </form>
  );
}

/** One template for each kind of work. A new day and an offer start from it. */
export default function TemplatesPage({ businessId }: { businessId: string }) {
  const [list, setList, begin] = useShown<crewDays.CrewDayList | null>(null);
  const [problem, setProblem] = useState('');
  const router = useRouter();
  const editing = useSearchParams().get('work');
  const heading = useRef<HTMLHeadingElement>(null);
  const came = useRef(editing);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Refused, out of the business, or somebody else signed in: the prices go, and only opening the page again starts over.
  const [closed, setClosed] = useState(false);
  const denied = useCallback(() => { setClosed(true); setList(null); setRemoving(null); setProblem(CLOSED); }, [setList]);
  const { ask, current } = useCrewAccess(denied);
  const failed = useCallback((error: unknown) => { if (!(error instanceof NotMine)) setProblem(apiError(error).message); }, []);
  const load = useCallback(() => {
    if (!current()) return;
    setProblem('');
    const turn = begin();
    ask(() => crewDays.crewList(businessId), isServerBehind).then(turn.show).catch((error) => { if (!current() || turn.wanted()) failed(error); });
  }, [businessId, ask, current, begin, failed]);
  // Read again when somebody comes back. A form that is open keeps what was typed: it took the list's prices when it opened.
  useEffect(() => {
    load();
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [load]);
  const home = `/app/businesses/${businessId}/crew-days/templates`;
  const show = (key: string | null) => router.push(key ? `${home}?work=${key}` : home);
  useEffect(() => { if (came.current === editing) return; came.current = editing; window.scrollTo({ top: 0 }); heading.current?.focus({ preventScroll: true }); }, [editing]);
  const service = list?.services.find((one) => one.key === editing);
  const templates = list?.templates ?? [];
  const name = (key: string) => list?.services.find((one) => one.key === key)?.label ?? key;
  const without = (list?.services ?? []).filter((one) => !templates.some((kept) => kept.service === one.key));
  const back = service ? <button type="button" className={`${quietButton} -ml-3`} onClick={() => show(null)}><ArrowLeft className="h-4 w-4" aria-hidden />Templates</button>
    : <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  return (
    <div className={`mx-auto px-4 py-4 ${service ? `max-w-5xl ${besideRound}` : 'max-w-2xl'}`}>
      {back}
      <h1 ref={heading} tabIndex={-1} className="outline-none mb-1 mt-1 text-2xl font-bold tracking-tight text-app-text">{service ? service.label : 'Templates'}</h1>
      <p className="mb-5 max-w-2xl text-sm leading-5 text-app-text-secondary">{service ? 'New days and offers for this work start from here. Days that are already open don\'t change.' : 'Your prices and what\'s included, kept for each kind of work. New days and offers start from them.'}</p>
      {!list && (problem ? <div className="space-y-3"><Problem>{closed ? closedText(problem) : problem}</Problem>{closed ? <ReloadButton /> : <button type="button" className={secondaryButton} onClick={load}>Try again</button>}</div> : <p role="status" className="text-sm text-app-text-secondary">Loading your templates…</p>)}
      {list && !list.can_edit && <p className="text-sm leading-5 text-app-text-secondary">Only owners and editors keep templates.</p>}
      {list?.can_edit && !list.templates && <p className="text-sm leading-5 text-app-text-secondary">Templates aren&apos;t open yet. Try again in a while.</p>}
      {list?.can_edit && list.templates && (service ? <TemplateForm key={service.key} businessId={businessId} service={service} list={list} ask={ask} current={current} onClosed={failed} onDone={() => { load(); show(null); }} /> : (
        <div className="space-y-3">
          <Problem>{problem}</Problem>
          {templates.map((kept) => (
            <Card key={kept.service}><p className="font-semibold leading-6 text-app-text">{name(kept.service)}</p>
              <p className="text-sm leading-5 text-app-text-secondary">{kept.price_options.map((o) => `${o.label} ${o.needs_look || !o.price_cents ? 'by private quote' : dollars(o.price_cents)}`).join(', ')}. Up to {kept.capacity} {kept.capacity === 1 ? 'home' : 'homes'}.</p>
              <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} aria-label={`Edit the template for ${name(kept.service)}`} onClick={() => show(kept.service)}>Edit</button><button type="button" className={quietButton} aria-label={`Remove the template for ${name(kept.service)}`} onClick={() => setRemoving(kept.service)}>Remove</button></div></Card>
          ))}
          {without.length > 0 && <Card title={templates.length ? 'Add one for other work' : 'Start with the work you do most'}>
            <div className="flex flex-wrap gap-2">{without.map((one) => <button key={one.key} type="button" className={`${secondaryButton} !w-auto`} onClick={() => show(one.key)}><Plus className="h-4 w-4" aria-hidden />{one.label}</button>)}</div></Card>}
        </div>
      ))}
      <BottomSheet open={removing !== null} onClose={() => setRemoving(null)} title="Remove this template?">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">Days and offers you already made keep their prices.</p>
          <button type="button" className={crewButton} disabled={busy} onClick={() => { if (!removing || busy) return; setBusy(true); ask(() => crewDays.removeTemplate(businessId, removing), isServerBehind).then(load).catch(failed).finally(() => { setBusy(false); setRemoving(null); }); }}><Busy on={busy}>Remove it</Busy></button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => setRemoving(null)}>Keep it</button></div>
      </BottomSheet>
    </div>
  );
}
