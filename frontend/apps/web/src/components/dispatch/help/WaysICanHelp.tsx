'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, HandHeart, Lock } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import PhoneSettingRow from '@/components/phone/PhoneSettingRow';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { dispatchPath, useDispatchGate } from '@/lib/dispatch';
import NeedNowWindow from './NeedNowWindow';

type Prefs = dispatch.HelperPreferences;
const KEY = ['dispatch', 'helper-preferences'] as const;
const CARD = 'rounded-xl border border-app bg-surface p-6';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Toggle({ on, onChange, label, disabled, testId }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} data-testid={testId} onClick={() => onChange(!on)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition disabled:opacity-50 ${on ? 'bg-primary-600' : 'bg-app-border-strong'}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

function Chips({ options, picked, onChange, disabled, testId }: {
  options: { key: string; label: string }[]; picked: string[]; onChange: (next: string[]) => void; disabled?: boolean; testId: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" data-testid={testId}>
      {options.map((o) => {
        const on = picked.includes(o.key);
        return (
          <button key={o.key} type="button" aria-pressed={on} disabled={disabled} data-testid={`${testId}.${o.key}`}
            onClick={() => onChange(on ? picked.filter((k) => k !== o.key) : [...picked, o.key])}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition disabled:opacity-50 ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * "Ways I Can Help" (spec §4 2B, §5.3; addendum 2B.2): one calm Settings screen, all off until the person turns
 * something on, never listed anywhere. Free favors and lending; paid help only while it is offered to them; quiet
 * hours, a monthly limit (it pauses by itself at the limit), and a pause for everything. Below: what they were asked
 * and the jobs they took.
 */
export default function WaysICanHelp() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const gate = useDispatchGate();
  const read = useQuery({ queryKey: KEY, queryFn: () => api.dispatch.getHelperPreferences(), enabled: !!gate, staleTime: 0, retry: false });
  const prefs = read.data?.preferences ?? null;
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (patch: dispatch.HelperPreferencesPatch, done?: string) => {
    setSaving(true);
    setProblem(null);
    try {
      const answer = await api.dispatch.putHelperPreferences(patch);
      queryClient.setQueryData(KEY, answer);
      // The card below asks for a first choice, and a pause stops it.
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'urgent-window'] });
      if (done) toast.success(done);
    } catch (error) {
      const e = apiError(error);
      setProblem(e.code === 'PHONE_VERIFICATION_REQUIRED' ? 'Verify your phone first, then turn paid help on.'
        : e.code === 'PAYOUTS_NOT_READY' ? 'Set up payouts first, then turn paid help on.'
          : e.message);
      void read.refetch();
    } finally {
      setSaving(false);
    }
  };

  if (!gate) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm text-app-text-secondary">This isn’t available.</p>
        <Link href="/app/profile/settings" className="mt-4 inline-block text-sm font-semibold text-primary-600 hover:underline">Back to Settings</Link>
      </div>
    );
  }
  return (
    <div className="bg-app">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8" data-testid="help.page">
        <div className="mb-6 flex items-center gap-3">
          <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
          <h1 className="text-xl font-semibold text-app">Ways I Can Help</h1>
        </div>
        <p className="mb-6 flex items-start gap-2 text-sm text-app-secondary">
          <Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          Only you see this. Nobody can look you up as a helper; Pantopus asks you privately when something near you fits, and saying no is one tap, never explained to anyone.
        </p>
        {read.isPending ? <div className="h-64 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading" /> : !prefs ? (
          <div role="alert" className={CARD}>
            <p className="text-sm text-app-text-secondary">{apiError(read.error).message}</p>
            <button type="button" onClick={() => void read.refetch()} className="mt-2 text-sm font-semibold text-primary-600 hover:underline">Try again</button>
          </div>
        ) : (
          <Settings prefs={prefs} saving={saving} save={save} />
        )}
        {problem ? <p role="alert" data-testid="help.error" className="mt-4 text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
        <MyHelp />
      </div>
    </div>
  );
}

function Settings({ prefs, saving, save }: { prefs: Prefs; saving: boolean; save: (patch: dispatch.HelperPreferencesPatch, done?: string) => Promise<void> }) {
  const canHelp = prefs.can_help !== false;
  const needs = prefs.needs ?? [];
  const favors = prefs.favors ?? {};
  const paid = prefs.paid ?? {};
  const favorOptions = prefs.category_options?.favors ?? [];
  const paidOptions = prefs.category_options?.paid ?? [];
  const [confirming, setConfirming] = useState(false);
  const off = saving || !canHelp;

  const confirmAdult = async () => {
    setConfirming(true);
    try {
      await api.dispatch.confirmAdult();
      await save({}, undefined);
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-6">
      {!canHelp ? (
        <div className={CARD} data-testid="help.needs">
          {needs.includes('verified_home') ? (
            <p className="text-sm text-app">Verify your home first: you’re asked only about requests near it. <Link href="/app/place" className="font-semibold text-primary-600 hover:underline">Go to Place</Link></p>
          ) : null}
          {needs.includes('adult') ? (
            <div className={needs.includes('verified_home') ? 'mt-3' : ''}>
              <p className="text-sm text-app">Helping people near you is for adults.</p>
              <button type="button" data-testid="help.adult" disabled={confirming} onClick={() => void confirmAdult()}
                className="mt-2 rounded-lg border border-app px-4 py-2 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50">
                {confirming ? 'Saving…' : 'I’m 18 or older'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={CARD}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-app">Pause everything</h2>
            <p className="text-sm text-app-secondary">Nobody asks you anything while it’s on.</p>
          </div>
          <Toggle on={!!prefs.paused} label="Pause everything" disabled={off} testId="help.paused" onChange={(on) => void save({ paused: on }, on ? 'Paused.' : 'Back on.')} />
        </div>
      </div>

      <Section
        title="Free favors and lending"
        description="Lend a tool, take in a package, water plants, check on a pet, give a car a jump. No money changes hands."
        section={favors} options={favorOptions} disabled={off} testId="help.favors"
        radius={{ min: 0.2, max: 15, steps: [0.5, 1, 1.5, 3, 5, 10] }} capMax={30}
        onSave={(patch, done) => save({ favors: patch }, done)}
      />

      {paid.available ? (
        <Section
          title="Paid help"
          description="Pet care, tutoring, moving help, yard and snow, house-watching, errands, tech setup. Never licensed trade work."
          section={paid} options={paidOptions} disabled={off || (!paid.enabled && paid.can_enable === false)} testId="help.paid"
          radius={{ min: 0.5, max: 25, steps: [1, 3, 5, 10, 15, 25] }} capMax={100}
          onSave={(patch, done) => save({ paid: patch }, done)}
          extra={(
            <>
              {(paid.needs ?? []).includes('phone') ? <div className="rounded-lg border border-app px-4"><PhoneSettingRow /></div> : null}
              {(paid.needs ?? []).includes('payouts') ? (
                <p className="text-sm text-app">Set up payouts so you can be paid. <Link href="/app/settings/payments" className="font-semibold text-primary-600 hover:underline">Payment settings</Link></p>
              ) : null}
              {paid.enabled ? <Rates paid={paid} options={paidOptions} disabled={off} onSave={(rates) => save({ paid: { rate_guidance: rates } }, 'Saved.')} /> : null}
            </>
          )}
        />
      ) : null}

      {canHelp && paid.available ? <NeedNowWindow options={paidOptions} usual={{ categories: paid.categories ?? [], radius: paid.radius_miles }} /> : null}

      <QuietHours prefs={prefs} disabled={off} onSave={(patch) => save(patch, 'Saved.')} />
    </div>
  );
}

function Section({ title, description, section, options, disabled, testId, radius, capMax, onSave, extra }: {
  title: string; description: string; section: dispatch.HelperSection; options: { key: string; label: string }[]; disabled: boolean; testId: string;
  radius: { min: number; max: number; steps: number[] }; capMax: number;
  onSave: (patch: { enabled?: boolean; categories?: string[]; radius_miles?: number; monthly_cap?: number }, done?: string) => Promise<void>;
  extra?: React.ReactNode;
}) {
  const [picked, setPicked] = useState<string[]>(section.categories ?? []);
  useEffect(() => { setPicked(section.categories ?? []); }, [section.categories]);
  const enabled = !!section.enabled;
  const steps = [...new Set([...radius.steps, section.radius_miles ?? radius.steps[0]])].filter((r) => r >= radius.min && r <= radius.max).sort((a, b) => a - b);
  return (
    <div className={CARD} data-testid={testId} data-enabled={enabled}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-app">{title}</h2>
          <p className="text-sm text-app-secondary">{description}</p>
        </div>
        <Toggle on={enabled} label={title} disabled={disabled || (!enabled && picked.length === 0)} testId={`${testId}.enabled`}
          onChange={(on) => void onSave(on ? { enabled: true, categories: picked } : { enabled: false }, on ? 'On. You’ll be asked privately.' : 'Off.')} />
      </div>
      <div className="mt-4 space-y-4">
        <div>
          <p className="mb-2 text-sm font-medium text-app-strong">What you’d do</p>
          <Chips options={options} picked={picked} disabled={disabled} testId={`${testId}.categories`}
            onChange={(next) => { setPicked(next); if (enabled && next.length > 0) void onSave({ categories: next }); }} />
          {!enabled && picked.length === 0 ? <p className="mt-2 text-xs text-app-secondary">Pick at least one to turn it on.</p> : null}
          {enabled && picked.length === 0 ? <p className="mt-2 text-xs text-app-secondary">Keep at least one, or turn it off.</p> : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-app-strong">How far</span>
            <select value={section.radius_miles ?? steps[0]} disabled={disabled} onChange={(e) => void onSave({ radius_miles: Number(e.target.value) }, 'Saved.')}
              className="w-full rounded-lg border border-app-strong px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500">
              {steps.map((r) => <option key={r} value={r}>{`Within ${r} mi`}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-app-strong">At most, each month</span>
            <select value={section.monthly_cap ?? 2} disabled={disabled} onChange={(e) => void onSave({ monthly_cap: Number(e.target.value) }, 'Saved.')}
              className="w-full rounded-lg border border-app-strong px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500">
              {[1, 2, 3, 4, 5, 8, 10, 15, 20, 30, 50, 100].filter((n) => n <= capMax).map((n) => <option key={n} value={n}>{n === 1 ? 'Once' : `${n} times`}</option>)}
            </select>
          </label>
        </div>
        {enabled && typeof section.month_count === 'number' ? (
          <p className="text-xs text-app-secondary" data-testid={`${testId}.count`}>
            {section.cap_reached ? 'You’ve reached your limit this month: nobody asks you again until next month.' : `${section.month_count} this month.`}
          </p>
        ) : null}
        {extra}
      </div>
    </div>
  );
}

function Rates({ paid, options, disabled, onSave }: {
  paid: NonNullable<Prefs['paid']>; options: { key: string; label: string }[]; disabled: boolean;
  onSave: (rates: Record<string, { kind: 'hourly' | 'flat'; cents: number }>) => Promise<void>;
}) {
  const chosen = options.filter((o) => (paid.categories ?? []).includes(o.key));
  const [draft, setDraft] = useState<Record<string, { kind: 'hourly' | 'flat'; amount: string }>>(() => Object.fromEntries(
    chosen.map((o) => [o.key, { kind: paid.rate_guidance?.[o.key]?.kind ?? 'hourly', amount: paid.rate_guidance?.[o.key]?.cents ? String(paid.rate_guidance[o.key].cents / 100) : '' }])));
  if (chosen.length === 0) return null;
  const submit = () => {
    const rates: Record<string, { kind: 'hourly' | 'flat'; cents: number }> = {};
    for (const [key, value] of Object.entries(draft)) {
      const cents = value.amount.trim() ? parseDollars(value.amount) : null;
      if (cents) rates[key] = { kind: value.kind, cents };
    }
    void onSave(rates);
  };
  return (
    <div data-testid="help.rates">
      <p className="mb-1 text-sm font-medium text-app-strong">The least you’d take (optional)</p>
      <p className="mb-2 text-xs text-app-secondary">Private: you’re only asked about offers at or above it.</p>
      <div className="space-y-2">
        {chosen.map((o) => (
          <div key={o.key} className="flex flex-wrap items-center gap-2">
            <span className="w-36 text-sm text-app">{o.label}</span>
            <input inputMode="decimal" aria-label={`${o.label} amount`} placeholder={paid.rate_guidance?.[o.key]?.cents ? formatCents(paid.rate_guidance[o.key].cents) : '$25'} disabled={disabled}
              value={draft[o.key]?.amount ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [o.key]: { kind: d[o.key]?.kind ?? 'hourly', amount: e.target.value } }))}
              className="w-28 rounded-lg border border-app-strong px-3 py-2" />
            <select aria-label={`${o.label} per`} disabled={disabled} value={draft[o.key]?.kind ?? 'hourly'}
              onChange={(e) => setDraft((d) => ({ ...d, [o.key]: { amount: d[o.key]?.amount ?? '', kind: e.target.value as 'hourly' | 'flat' } }))}
              className="rounded-lg border border-app-strong px-3 py-2">
              <option value="hourly">an hour</option>
              <option value="flat">a job</option>
            </select>
          </div>
        ))}
      </div>
      <button type="button" disabled={disabled} onClick={submit} className="mt-3 rounded-lg border border-app px-4 py-2 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50">Save rates</button>
    </div>
  );
}

function QuietHours({ prefs, disabled, onSave }: { prefs: Prefs; disabled: boolean; onSave: (patch: dispatch.HelperPreferencesPatch) => Promise<void> }) {
  const [start, setStart] = useState(prefs.quiet_hours?.start_local ?? '21:00');
  const [end, setEnd] = useState(prefs.quiet_hours?.end_local ?? '08:00');
  const on = !!prefs.quiet_hours;
  const windows = prefs.availability_windows ?? [];
  return (
    <div className={CARD} data-testid="help.quiet">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-app">Quiet hours</h2>
          <p className="text-sm text-app-secondary">Requests that come in then wait until the morning.</p>
        </div>
        <Toggle on={on} label="Quiet hours" disabled={disabled} testId="help.quiet.enabled"
          onChange={(next) => void onSave({ quiet_hours: next ? { start_local: start, end_local: end } : null })} />
      </div>
      {on ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input type="time" aria-label="Quiet from" value={start} disabled={disabled} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-app-strong px-3 py-2" />
          <span className="text-sm text-app-secondary">to</span>
          <input type="time" aria-label="Quiet until" value={end} disabled={disabled} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-app-strong px-3 py-2" />
          <button type="button" disabled={disabled} onClick={() => void onSave({ quiet_hours: { start_local: start, end_local: end } })}
            className="rounded-lg border border-app px-4 py-2 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50">Save</button>
        </div>
      ) : null}
      <Hours windows={windows} disabled={disabled} onSave={(next) => onSave({ availability_windows: next })} />
    </div>
  );
}

/** "Hours I can help" (2B.12: honoured): days and times on the home's clock; none set is any time. */
function Hours({ windows, disabled, onSave }: {
  windows: { days: number[]; start_local: string; end_local: string }[];
  disabled: boolean;
  onSave: (next: { days: number[]; start_local: string; end_local: string }[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState(windows);
  useEffect(() => { setDraft(windows); }, [windows]);
  const change = (i: number, patch: Partial<{ days: number[]; start_local: string; end_local: string }>) =>
    setDraft((now) => now.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  return (
    <div className="mt-6 border-t border-app pt-4" data-testid="help.hours">
      <h3 className="text-sm font-semibold text-app">Hours I can help</h3>
      <p className="text-xs text-app-secondary">You’re asked only about work that starts inside these hours. None set: any time.</p>
      <div className="mt-3 space-y-3">
        {draft.map((w, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-app p-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">
              {DAYS.map((d, n) => {
                const on = w.days.includes(n);
                return (
                  <button key={d} type="button" aria-pressed={on} disabled={disabled}
                    onClick={() => change(i, { days: on ? w.days.filter((x) => x !== n) : [...w.days, n].sort() })}
                    className={`h-8 rounded-full border px-3 text-xs font-semibold ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{d}</button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input type="time" aria-label="From" value={w.start_local} disabled={disabled} onChange={(e) => change(i, { start_local: e.target.value })} className="rounded-lg border border-app-strong px-3 py-1.5" />
              <span className="text-sm text-app-secondary">to</span>
              <input type="time" aria-label="Until" value={w.end_local} disabled={disabled} onChange={(e) => change(i, { end_local: e.target.value })} className="rounded-lg border border-app-strong px-3 py-1.5" />
              <button type="button" disabled={disabled} onClick={() => setDraft((now) => now.filter((_, j) => j !== i))} className="text-sm text-app-secondary hover:text-app">Remove</button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {draft.length < 7 ? (
          <button type="button" disabled={disabled} onClick={() => setDraft((now) => [...now, { days: [1, 2, 3, 4, 5], start_local: '17:00', end_local: '20:00' }])}
            className="rounded-lg border border-app px-3 py-1.5 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50">Add hours</button>
        ) : null}
        <button type="button" data-testid="help.hours.save" disabled={disabled || draft.some((w) => w.days.length === 0)} onClick={() => void onSave(draft)}
          className="rounded-lg border border-app px-3 py-1.5 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50">Save hours</button>
      </div>
    </div>
  );
}

/** What this person was asked privately, and the jobs they took (a person's own, never a business's). */
function MyHelp() {
  const invites = useQuery({ queryKey: ['dispatch', 'invites', 'me'], queryFn: () => api.dispatch.listMyInvites(), staleTime: 0, retry: false });
  const jobs = useQuery({ queryKey: ['dispatch', 'jobs', 'me'], queryFn: () => api.dispatch.listMyJobs({ status: 'active' }), staleTime: 0, retry: false });
  // A person's own invites carry their pool (the server may also give them a business id); only the open ones are listed.
  const asked = (invites.data?.invites ?? []).filter((i) => i?.id && i.dispatch_id && (i.pool || !i.business_id) && (!i.status || i.status === 'sent'));
  const taken = (jobs.data?.dispatches ?? []).filter((d) => d?.id);
  if (asked.length === 0 && taken.length === 0) return null;
  const row = (href: string, title: string, line: string | null, testId: string) => (
    <li key={testId}>
      <Link href={href} data-testid={testId} className="flex items-center gap-3 rounded-lg border border-app px-4 py-3 hover:bg-app-hover">
        <HandHeart aria-hidden className="h-5 w-5 shrink-0 text-primary-600" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-app">{title}</span>
          {line ? <span className="block text-xs text-app-secondary">{line}</span> : null}
        </span>
        <ChevronRight aria-hidden className="h-4 w-4 text-app-muted" />
      </Link>
    </li>
  );
  return (
    <div className="mt-6 space-y-6">
      {asked.length > 0 ? (
        <div className={CARD} data-testid="help.asked">
          <h2 className="mb-3 text-lg font-semibold text-app">Asked of you</h2>
          <ul className="space-y-2">
            {asked.map((i) => row(dispatchPath(i.dispatch_id), i.category_label || 'A request near you',
              [i.offer_text, i.area_label, i.preferred_window?.label].filter(Boolean).join(' · ') || null, `help.asked.${i.id}`))}
          </ul>
        </div>
      ) : null}
      {taken.length > 0 ? (
        <div className={CARD} data-testid="help.jobs">
          <h2 className="mb-3 text-lg font-semibold text-app">You’re helping with</h2>
          <ul className="space-y-2">
            {taken.map((d) => row(dispatchPath(d.id), d.scope?.category_label || 'A request', [d.status_text, d.scheduled_window?.label].filter(Boolean).join(' · ') || null, `help.job.${d.id}`))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
