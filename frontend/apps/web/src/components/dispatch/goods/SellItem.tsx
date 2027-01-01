'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatchGoods } from '@pantopus/api';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { askingAdult } from '@/lib/askingAdult';
import { dispatchKeys, dispatchPath, useDispatchGate } from '@/lib/dispatch';
import { primaryHomeQuery } from '@/lib/primaryHome';
import { CARD, FIELD, PRIMARY, usePhotoPicker } from './itemParts';
import { notListedKey } from './ItemView';

const MODE_LABELS: Record<string, string> = { item_sale: 'Sell', item_rent: 'Rent out', item_borrow: 'Lend', item_free: 'Give away' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "Snap & Forget" (2C): photos, a suggested description, one price and the floor under it, the pickup times once. */
export default function SellItem() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const gate = useDispatchGate();
  const options = useQuery({ queryKey: ['dispatch', 'goods', 'options'], queryFn: () => api.dispatchGoods.getOptions(), enabled: !!gate, staleTime: 5 * 60_000, retry: false });
  const defaults = useQuery({ queryKey: ['dispatch', 'goods', 'selling-defaults'], queryFn: () => api.dispatchGoods.getSellingDefaults(), enabled: !!gate, staleTime: 5 * 60_000, retry: false });
  const home = useQuery({ ...primaryHomeQuery(), enabled: !!gate, retry: false }).data?.home ?? null;
  const picker = usePhotoPicker(6);
  const categories = options.data?.categories ?? [];
  const conditions = options.data?.conditions ?? [];

  // As built the server names each mode `{ key, label }`; the first pin sent plain keys.
  const modes = (options.data?.modes ?? ['item_free', 'item_borrow'])
    .map((m) => (typeof m === 'string' ? { key: m, label: MODE_LABELS[m] ?? m } : { key: m.key, label: MODE_LABELS[m.key] ?? m.label }))
    .filter((m) => MODE_LABELS[m.key]);
  const [mode, setMode] = useState<string>('');
  useEffect(() => { if (!mode && modes.length) setMode(modes[0].key); }, [mode, modes]);
  const [specs, setSpecs] = useState<dispatchGoods.ItemSpecs>({});
  const [comps, setComps] = useState<dispatchGoods.ItemSpecs['comps']>(null);
  const [ask, setAsk] = useState('');
  const [floor, setFloor] = useState('');
  const [perDay, setPerDay] = useState('');
  const [deposit, setDeposit] = useState('');
  const [maxDays, setMaxDays] = useState(3);
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [allowRunner, setAllowRunner] = useState(false);
  const [accessKind, setAccessKind] = useState<'porch_pickup' | 'person_present'>('porch_pickup');
  const [windows, setWindows] = useState<dispatchGoods.PickupWindowRule[]>([{ weekday: 6, start_local: '09:00', end_local: '17:00' }]);
  const [keepDefaults, setKeepDefaults] = useState(true);
  const [busy, setBusy] = useState<'suggest' | 'list' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  const attempt = useRef<string>(requestId());

  // The person's selling defaults, once: set them once, every item starts from them.
  const seeded = useRef(false);
  useEffect(() => {
    const d = defaults.data?.selling_defaults;
    if (!d || seeded.current) return;
    seeded.current = true;
    if (typeof d.verified_only === 'boolean') setVerifiedOnly(d.verified_only);
    if (typeof d.allow_runner === 'boolean') setAllowRunner(d.allow_runner);
    if (d.access_kind === 'porch_pickup' || d.access_kind === 'person_present') setAccessKind(d.access_kind as 'porch_pickup' | 'person_present');
    if (d.pickup_windows?.length) setWindows(d.pickup_windows);
  }, [defaults.data]);

  const patch = (change: Partial<dispatchGoods.ItemSpecs>) => { setProblem(null); setSpecs((now) => ({ ...now, ...change })); };

  const suggest = async () => {
    if (!home?.id || picker.count === 0) return;
    setBusy('suggest');
    setSuggestNote(null);
    try {
      const ids = (await picker.upload()).slice(0, 3);
      const answer = await askingAdult(() => api.dispatchGoods.draftFromPhotos({ photo_file_ids: ids, home_id: home.id, ...(specs.title ? { hint: specs.title } : {}) }));
      const s = answer.suggested ?? {};
      setSpecs((now) => ({
        ...now,
        ...(s.title ? { title: s.title } : {}), ...(s.category ? { category: s.category } : {}), ...(s.condition ? { condition: s.condition } : {}),
        ...(s.description ? { description: s.description } : {}), ...(s.brand ? { brand: s.brand } : {}), ...(s.model ? { model: s.model } : {}),
        ...(s.facts?.length ? { facts: s.facts } : {}),
      }));
      setComps(answer.comps ?? null);
      if (answer.comps?.median_cents && !ask) setAsk(String(answer.comps.median_cents / 100));
      setSuggestNote(answer.ai === 'off' ? 'Fill it in yourself this time: suggestions aren’t available right now.' : 'Look it over and change anything.');
    } catch (error) {
      setProblem(apiError(error).message);
    } finally {
      setBusy(null);
    }
  };

  const list = async () => {
    if (!home?.id) return;
    const askCents = mode === 'item_sale' ? parseDollars(ask) : 0;
    const floorCents = mode === 'item_sale' && floor.trim() ? parseDollars(floor) : null;
    const dayCents = mode === 'item_rent' ? parseDollars(perDay) : null;
    const depositCents = mode === 'item_rent' && deposit.trim() ? parseDollars(deposit) : 0;
    const title = specs.title?.trim() ?? '';
    if (title.length < 3) return setProblem('Give it a name.');
    if (picker.count === 0) return setProblem('Add at least one photo.');
    if (categories.length > 0 && !specs.category) return setProblem('Pick a category.');
    if (mode === 'item_sale' && (!askCents || askCents < 500)) return setProblem('Set a price of $5 or more.');
    if (mode === 'item_sale' && floor.trim() && (!floorCents || floorCents > (askCents ?? 0))) return setProblem('The lowest offer can’t be more than the price.');
    if (mode === 'item_rent' && (!dayCents || dayCents < 500)) return setProblem('Set a daily price of $5 or more.');
    if (mode === 'item_rent' && depositCents !== null && depositCents !== 0 && (depositCents < 500 || depositCents > 50000)) return setProblem('A deposit is none, or $5 to $500.');
    setBusy('list');
    setProblem(null);
    try {
      const ids = await picker.upload();
      const terms: dispatchGoods.ItemTerms = {
        ...(mode === 'item_sale' ? { ask_cents: askCents as number } : {}),
        ...(mode === 'item_rent' ? { rent_day_cents: dayCents as number, deposit_cents: depositCents ?? 0 } : {}),
        ...(mode === 'item_rent' || mode === 'item_borrow' ? { max_days: maxDays } : {}),
        verified_only: verifiedOnly, allow_runner: allowRunner, access_kind: accessKind, pickup_windows: windows,
      };
      const made = await askingAdult(() => api.dispatchGoods.createItem({
        route_mode: mode, home_id: home.id,
        item_specs: { ...specs, title, photo_file_ids: ids, photos: undefined, comps: undefined },
        terms, client_request_id: attempt.current,
      }));
      if (keepDefaults) {
        void api.dispatchGoods.putSellingDefaults({ verified_only: verifiedOnly, allow_runner: allowRunner, access_kind: accessKind, pickup_windows: windows }).catch(() => {});
      }
      const id = made.dispatch.id;
      let shown = made.dispatch;
      try {
        shown = (await api.dispatchGoods.publish(id, floorCents ? { floor_cents: floorCents } : {})).dispatch ?? shown;
      } catch (error) {
        // Saved but not listed (payouts not set up, say): its page says what is left and has List it.
        const refused = apiError(error);
        if (refused.code === 'PAYEE_NOT_READY') queryClient.setQueryData(notListedKey(id), refused.message);
      }
      queryClient.setQueryData(dispatchKeys.one(id), { dispatch: shown });
      router.push(dispatchPath(id));
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(null);
    }
  };

  if (!gate) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm text-app-text-secondary">This isn’t available.</p>
        <Link href="/app/today" className="mt-4 inline-block text-sm font-semibold text-primary-600 hover:underline">Go to Today</Link>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-6" data-testid="sell.page">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Sell, lend or give away</h1>
      </div>
      <div className="space-y-4">
        <section className={CARD}>
          <h2 className="text-[15px] font-bold text-app-text">Photos</h2>
          <p className="mt-1 text-[13px] text-app-text-secondary">One to three to start; Pantopus suggests the rest. Location data is removed.</p>
          <div className="mt-3">{picker.view(!!busy, 'Add photos', 'sell.photos')}</div>
          {picker.count > 0 && home?.id ? (
            <button type="button" data-testid="sell.suggest" disabled={!!busy} onClick={() => void suggest()}
              className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-violet-700 hover:bg-app-hover dark:text-violet-300">
              <Sparkles aria-hidden className="h-4 w-4" /> {busy === 'suggest' ? 'Looking…' : 'Fill it in for me'}
            </button>
          ) : null}
          {suggestNote ? <p className="mt-1 text-xs text-app-text-secondary">{suggestNote}</p> : null}
        </section>

        <section className={CARD}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="What to do with it">
            {modes.map((m) => (
              <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)} data-testid={`sell.mode.${m.key}`}
                className={`h-9 rounded-full border px-4 text-sm font-semibold ${mode === m.key ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{m.label}</button>
            ))}
          </div>
          <div className="mt-4 space-y-3">
            <input aria-label="What is it?" data-testid="sell.title" value={specs.title ?? ''} maxLength={120} onChange={(e) => patch({ title: e.target.value })} placeholder="Jogging stroller" className={FIELD} />
            <div className="grid gap-3 sm:grid-cols-2">
              {categories.length > 0 ? (
                <select aria-label="Category" value={specs.category ?? ''} onChange={(e) => patch({ category: e.target.value })} className={FIELD}>
                  <option value="">Category</option>
                  {categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              ) : null}
              {conditions.length > 0 ? (
                <select aria-label="Condition" value={specs.condition ?? ''} onChange={(e) => patch({ condition: e.target.value })} className={FIELD}>
                  <option value="">Condition</option>
                  {conditions.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              ) : null}
            </div>
            <textarea aria-label="Description" value={specs.description ?? ''} maxLength={1000} rows={3} onChange={(e) => patch({ description: e.target.value })}
              placeholder="What it is, what’s included, anything worn" className={`${FIELD} resize-none`} />
            <p className="text-xs text-app-text-secondary">No phone numbers, emails, links or addresses: Pantopus keeps those private for you.</p>
          </div>
        </section>

        {mode === 'item_sale' || mode === 'item_rent' || mode === 'item_borrow' ? (
          <section className={CARD}>
            {mode === 'item_sale' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sell-ask" className="mb-1 block text-sm font-semibold text-app-text">Price</label>
                  <input id="sell-ask" data-testid="sell.ask" inputMode="decimal" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="$95" className={FIELD} />
                  {comps?.median_cents ? <p className="mt-1 text-xs text-app-text-secondary">{`Similar nearby: ${formatCents(comps.low_cents)}–${formatCents(comps.high_cents)}`}</p> : null}
                </div>
                <div>
                  <label htmlFor="sell-floor" className="mb-1 block text-sm font-semibold text-app-text">Lowest offer you’ll take</label>
                  <input id="sell-floor" data-testid="sell.floor" inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="Optional" className={FIELD} />
                  <p className="mt-1 text-xs text-app-text-secondary">Lower offers are turned down kindly for you. Only you see it.</p>
                </div>
              </div>
            ) : null}
            {mode === 'item_rent' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sell-day" className="mb-1 block text-sm font-semibold text-app-text">Price a day</label>
                  <input id="sell-day" data-testid="sell.perDay" inputMode="decimal" value={perDay} onChange={(e) => setPerDay(e.target.value)} placeholder="$15" className={FIELD} />
                </div>
                <div>
                  <label htmlFor="sell-deposit" className="mb-1 block text-sm font-semibold text-app-text">Refundable deposit</label>
                  <input id="sell-deposit" data-testid="sell.deposit" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="$50" className={FIELD} />
                </div>
              </div>
            ) : null}
            {mode === 'item_rent' || mode === 'item_borrow' ? (
              <div className="mt-3">
                <label htmlFor="sell-days" className="mb-1 block text-sm font-semibold text-app-text">For up to</label>
                <select id="sell-days" value={maxDays} onChange={(e) => setMaxDays(Number(e.target.value))} className={`${FIELD} sm:max-w-40`}>
                  {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
                </select>
              </div>
            ) : null}
          </section>
        ) : null}

        <section className={CARD}>
          <h2 className="text-[15px] font-bold text-app-text">Pickup</h2>
          <div className="mt-3 space-y-2">
            {windows.map((w, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select aria-label="Day" value={w.weekday} onChange={(e) => setWindows((now) => now.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)))} className={`${FIELD} w-24`}>
                  {DAYS.map((d, j) => <option key={d} value={j + 1}>{d}</option>)}
                </select>
                <input type="time" aria-label="From" value={w.start_local} onChange={(e) => setWindows((now) => now.map((x, j) => (j === i ? { ...x, start_local: e.target.value } : x)))} className={`${FIELD} w-32`} />
                <span className="text-sm text-app-text-secondary">to</span>
                <input type="time" aria-label="Until" value={w.end_local} onChange={(e) => setWindows((now) => now.map((x, j) => (j === i ? { ...x, end_local: e.target.value } : x)))} className={`${FIELD} w-32`} />
                {windows.length > 1 ? <button type="button" onClick={() => setWindows((now) => now.filter((_, j) => j !== i))} className="text-sm text-app-text-secondary hover:text-app-text">Remove</button> : null}
              </div>
            ))}
            {windows.length < 7 ? <button type="button" onClick={() => setWindows((now) => [...now, { weekday: 7, start_local: '09:00', end_local: '17:00' }])} className="text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">Add a day</button> : null}
          </div>
          <div className="mt-4 space-y-2 text-sm text-app-text">
            <label className="flex items-center gap-2"><input type="radio" name="sell-access" checked={accessKind === 'porch_pickup'} onChange={() => setAccessKind('porch_pickup')} />Left on the porch</label>
            <label className="flex items-center gap-2"><input type="radio" name="sell-access" checked={accessKind === 'person_present'} onChange={() => setAccessKind('person_present')} />I’ll hand it over</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={allowRunner} onChange={(e) => setAllowRunner(e.target.checked)} />A verified helper may collect it for them</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={keepDefaults} onChange={(e) => setKeepDefaults(e.target.checked)} />Use these next time</label>
          </div>
          <p className="mt-3 text-xs text-app-text-secondary">Only people with a verified home can take it. Your address shows only to the person you agree with, once it’s arranged and paid, around pickup time.</p>
        </section>

        {problem ? <p role="alert" data-testid="sell.error" className="text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
        {!home?.id ? <p className="text-sm text-app-text-secondary">This needs your verified home: pickup is there.</p> : null}
        <button type="button" data-testid="sell.list" disabled={!!busy || !home?.id || !mode} onClick={() => void list()} className={`${PRIMARY} w-full`}>
          {busy === 'list' ? 'Listing…' : 'List it'}
        </button>
      </div>
    </div>
  );
}
