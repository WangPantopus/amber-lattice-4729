'use client';

import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { loyalty } from '@pantopus/api';
import type { LoyaltyProgramInput, LoyaltySetup } from '@pantopus/api/endpoints/loyalty';
import { loyaltySetupKey, useLoyaltySetup } from '@/components/loyalty/useLoyaltySetup';
import { dealText } from '@/components/loyalty/loyaltyWords';
import PunchCard from '@/components/loyalty/PunchCard';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60 sm:text-sm';
const LABEL = 'mb-1 block text-xs font-medium text-app-text-secondary';
const dollars = (cents: number | null | undefined) => (cents == null ? '' : formatCents(cents).replace(/[$,]/g, '').replace(/\.00$/, ''));
const dollarWords = (cents: number) => formatCents(cents).replace(/\.00$/, '');

const draftOf = ({ program }: LoyaltySetup) => ({
  on: program?.is_active ?? true,
  kind: program?.program_kind ?? ('stamps' as const),
  title: program?.title ?? '',
  orders: program?.program_kind === 'stamps' ? String(program.target_value) : '10',
  spend: program?.program_kind === 'spend' ? dollars(program.target_value) : '100',
  min: program ? dollars(program.min_order_cents) : '5',
  reward: program?.reward_kind ?? ('fixed_cents' as const),
  amount: program?.reward_kind === 'fixed_cents' ? dollars(program.reward_value) : '5',
  percent: program?.reward_kind === 'percent_off' ? String(program.reward_value) : '20',
  most: dollars(program?.reward_max_cents),
  days: program?.reward_expires_days == null ? '' : String(program.reward_expires_days),
});

/** Two or more choices side by side, as in the bag. */
function Choice<T extends string>({ label, options, value, disabled, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; disabled?: boolean; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1">
      {options.map(([key, words]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} disabled={disabled} onClick={() => onChange(key)}
          className={`min-h-[44px] rounded-lg px-2 text-sm font-semibold disabled:opacity-60 ${value === key ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>{words}</button>
      ))}
    </div>
  );
}

function Form({ businessId, setup, canEdit }: { businessId: string; setup: LoyaltySetup; canEdit: boolean }) {
  const id = useId();
  const queryClient = useQueryClient();
  const { program } = setup;
  const [draft, setDraft] = useState(() => draftOf(setup));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const set = (change: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...change })); setProblem(null); };
  const off = !canEdit || busy;

  /** What was typed, as the server takes it, or which field is wrong. */
  const read = (): LoyaltyProgramInput | { field: string; text: string } => {
    const stamps = draft.kind === 'stamps';
    const target = stamps ? Number(draft.orders) : parseDollars(draft.spend);
    const min = parseDollars(draft.min);
    const fixed = draft.reward === 'fixed_cents';
    const value = fixed ? parseDollars(draft.amount) : Number(draft.percent);
    const most = fixed || draft.most.trim() === '' ? null : parseDollars(draft.most);
    const days = draft.days.trim() === '' ? null : Number(draft.days);
    if (!draft.title.trim()) return { field: 'title', text: 'Give your card a name.' };
    if (stamps && (!Number.isInteger(target) || target! < 2 || target! > 30)) return { field: 'target_value', text: 'Choose 2 to 30 orders.' };
    if (!stamps && (target === null || target < 1000 || target > 1000000)) return { field: 'target_value', text: 'Enter $10 to $10,000.' };
    if (min === null || min < 100 || min > 50000) return { field: 'min_order_cents', text: 'Enter $1 to $500.' };
    if (fixed && (value === null || value < 100 || value > 50000)) return { field: 'reward_value', text: 'Enter $1 to $500.' };
    if (!fixed && (!Number.isInteger(value) || value! < 5 || value! > 100)) return { field: 'reward_value', text: 'Enter 5 to 100.' };
    if (!fixed && draft.most.trim() !== '' && (most === null || most < 100 || most > 50000)) return { field: 'reward_max_cents', text: 'Enter $1 to $500, or leave it empty.' };
    if (days !== null && (!Number.isInteger(days) || days < 7 || days > 365)) return { field: 'reward_expires_days', text: 'Enter 7 to 365 days, or leave it empty.' };
    return {
      is_active: draft.on, program_kind: draft.kind, title: draft.title.trim(), target_value: target!, min_order_cents: min,
      reward_kind: draft.reward, reward_value: value!, reward_max_cents: most, reward_expires_days: days,
    };
  };

  const save = async () => {
    const input = read();
    if ('field' in input) { setProblem(input); return; }
    setBusy(true);
    setProblem(null);
    try {
      const now = await loyalty.saveLoyalty(businessId, input);
      queryClient.setQueryData(loyaltySetupKey(businessId), now);
      setDraft(draftOf(now));
      toast.success(now.program?.is_active ? 'Saved. Your punch card is on your page.' : 'Saved. Your punch card is off.');
    } catch (error) {
      const refused = apiError(error);
      setProblem({ field: refused.code === 'LOYALTY_KIND_LOCKED' ? 'program_kind' : (error as { data?: { field?: string } } | null)?.data?.field, text: refused.message });
    } finally {
      setBusy(false);
    }
  };
  const wrong = (field: string) => (problem?.field === field ? <p role="alert" className="mt-1 text-xs text-red-600">{problem.text}</p> : null);
  const shown = new Set(['title', 'target_value', 'min_order_cents', 'reward_value', 'reward_max_cents', 'reward_expires_days', 'program_kind']);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5" aria-label="Your punch card">
        <label className={`flex items-start justify-between gap-4 ${off ? 'opacity-60' : 'cursor-pointer'}`}>
          <span className="min-w-0"><span className="block text-sm font-semibold text-app-text">Punch card on your page</span><span className="mt-0.5 block text-xs text-app-text-secondary">Off, it stops counting and its rewards wait. Nobody loses what they earned.</span></span>
          <input type="checkbox" role="switch" checked={draft.on} disabled={off} onChange={(event) => set({ on: event.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-violet-600" data-testid="loyalty-on" />
        </label>
        <div>
          <label htmlFor={`${id}-title`} className="mb-1 block text-sm font-semibold text-app-text">Name</label>
          <input id={`${id}-title`} maxLength={80} placeholder="Coffee card" value={draft.title} disabled={off} onChange={(event) => set({ title: event.target.value })} className={FIELD} />
          {wrong('title')}
        </div>
        <div className="space-y-3">
          <p className="text-sm font-semibold text-app-text">What earns a reward</p>
          <Choice label="What earns a reward" value={draft.kind} disabled={off} onChange={(kind) => set({ kind })} options={[['stamps', 'Number of orders'], ['spend', 'Amount spent']]} />
          {wrong('program_kind')}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${id}-target`} className={LABEL}>{draft.kind === 'stamps' ? 'Orders for a reward (2 to 30)' : 'Spent for a reward ($)'}</label>
              <input id={`${id}-target`} inputMode={draft.kind === 'stamps' ? 'numeric' : 'decimal'} value={draft.kind === 'stamps' ? draft.orders : draft.spend} disabled={off}
                onChange={(event) => set(draft.kind === 'stamps' ? { orders: event.target.value } : { spend: event.target.value })} className={FIELD} />
              {wrong('target_value')}
            </div>
            <div>
              <label htmlFor={`${id}-min`} className={LABEL}>Smallest order that counts ($)</label>
              <input id={`${id}-min`} inputMode="decimal" value={draft.min} disabled={off} onChange={(event) => set({ min: event.target.value })} className={FIELD} />
              {wrong('min_order_cents')}
            </div>
          </div>
        </div>
        <div className="space-y-3">
          <p className="text-sm font-semibold text-app-text">The reward</p>
          <Choice label="The reward" value={draft.reward} disabled={off} onChange={(reward) => set({ reward })} options={[['fixed_cents', 'Money off'], ['percent_off', 'Percent off']]} />
          <div className="grid grid-cols-2 gap-3">
            {draft.reward === 'fixed_cents' ? (
              <div>
                <label htmlFor={`${id}-amount`} className={LABEL}>Off one order ($)</label>
                <input id={`${id}-amount`} inputMode="decimal" value={draft.amount} disabled={off} onChange={(event) => set({ amount: event.target.value })} className={FIELD} />
                {wrong('reward_value')}
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor={`${id}-percent`} className={LABEL}>Off one order (%)</label>
                  <input id={`${id}-percent`} inputMode="numeric" value={draft.percent} disabled={off} onChange={(event) => set({ percent: event.target.value })} className={FIELD} />
                  {wrong('reward_value')}
                </div>
                <div>
                  <label htmlFor={`${id}-most`} className={LABEL}>At most ($)</label>
                  <input id={`${id}-most`} inputMode="decimal" placeholder="No limit" value={draft.most} disabled={off} onChange={(event) => set({ most: event.target.value })} className={FIELD} />
                  {wrong('reward_max_cents')}
                </div>
              </>
            )}
            <div>
              <label htmlFor={`${id}-days`} className={LABEL}>Good for (days)</label>
              <input id={`${id}-days`} inputMode="numeric" placeholder="No end" value={draft.days} disabled={off} onChange={(event) => set({ days: event.target.value })} className={FIELD} aria-describedby={`${id}-days-help`} />
              {wrong('reward_expires_days')}
            </div>
          </div>
          <p id={`${id}-days-help`} className="text-xs text-app-text-secondary">With an end, a reward runs out that many days after the person’s last order that counted. Rewards come off orders paid by card, and not with a coupon.</p>
        </div>
        {canEdit ? (
          <div>
            {problem && !shown.has(problem.field ?? '') && <p role="alert" className="mb-2 text-sm text-red-600">{problem.text}</p>}
            <button type="button" disabled={busy} onClick={() => void save()} data-testid="save-loyalty" className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : program ? 'Save' : 'Start your punch card'}</button>
          </div>
        ) : <p className="text-sm text-app-text-secondary">Your role can see this. Ask the owner or an admin to change it.</p>}
      </section>

      <div className="space-y-4">
        {program && (
          <section className="rounded-2xl border border-violet-200 bg-app-business-bg p-5" aria-label="As customers see it" data-testid="loyalty-preview">
            <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">{program.is_active ? 'On your page now' : 'Off'}</p>
            <h3 className="mt-1 break-words text-base font-semibold text-app-text">{program.title}</h3>
            <p className="mb-3 text-sm text-app-text">{dealText(program)}</p>
            <PunchCard program={program} progress={{ progress_value: 0, progress_text: dealText(program) }} />
            <p className="mt-3 text-xs text-app-text-secondary">Orders of {dollarWords(program.min_order_cents)} or more count when they’re paid by card, here or at your counter’s QR code.</p>
          </section>
        )}
        <dl className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface px-5" data-testid="loyalty-stats">
          {([['People with a card', setup.stats.enrolled_count], ['Rewards earned', setup.stats.rewards_issued], ['Rewards used', setup.stats.rewards_redeemed]] as const).map(([words, count]) => (
            <div key={words} className="flex items-baseline justify-between gap-3 py-3 text-sm"><dt className="text-app-text-secondary">{words}</dt><dd className="font-semibold tabular-nums text-app-text">{count}</dd></div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** "Punch card": the business's loyalty card, how it earns, what it gives, and how it is doing (Phase C1). */
export default function LoyaltyTab({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const setup = useLoyaltySetup(businessId);
  return (
    <div className="space-y-4" data-testid="loyalty-tab">
      <div>
        <h2 className="text-lg font-semibold text-app-text">Punch card</h2>
        <p className="text-sm text-app-text-secondary">A reason to come back: after so many orders, or so much spent, a customer gets something off.</p>
      </div>
      {setup.isPending ? <div className="h-96 animate-pulse rounded-2xl bg-app-surface-sunken" aria-busy="true" aria-label="Loading" />
        : !setup.data ? (
          <div className="rounded-2xl border border-app-border bg-app-surface p-8 text-center" role="alert">
            <p className="text-sm text-app-text-secondary">{apiError(setup.error).message}</p>
            <button type="button" onClick={() => void setup.refetch()} className="mt-3 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
          </div>
        ) : <Form key={businessId} businessId={businessId} setup={setup.data} canEdit={canEdit} />}
    </div>
  );
}
