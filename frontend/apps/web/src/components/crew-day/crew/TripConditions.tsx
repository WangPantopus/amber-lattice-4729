'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { parseDollars } from '@/components/money/money';
import { Choice, Field, Problem, TextInput, dollars, privateTrip, quietButton } from '../parts';

type List = Partial<Pick<crewDays.CrewDayList, 'worth_controls' | 'can_edit' | 'pilot'>>;
type Prices = crewDays.CrewDayPriceInput[];
type Trip = crewDays.CrewDayPrivateTrip;
type Conditions = crewDays.CrewDayTripConditions;

export function tripControls(list: List) {
  const c = list.worth_controls;
  if (list.can_edit !== true || list.pilot?.on || !c || typeof c.least_proceeds !== 'boolean' ||
      typeof c.accepts_itself !== 'boolean' || !(c.least_proceeds || c.accepts_itself)) return null;
  return c;
}

const toggle = <T,>(values: T[], value: T) => values.includes(value) ? values.filter((one) => one !== value) : [...values, value];
const whole = (value: string) => /^\d+$/.test(value) ? Number(value) : NaN;
const known = ['min_proceeds_cents', 'max_stops', 'minutes', 'travel_minutes', 'stories', 'packages'];
const priceKey = (p: Prices[number], index: number) => JSON.stringify([p.id ?? index, p.package, p.label, p.price_cents, p.takes]);

function validSource(w: Conditions | undefined) {
  if (!w || typeof w !== 'object' || !Object.keys(w).length || Object.keys(w).some((k) => !known.includes(k))) return false;
  for (const key of ['stories', 'packages'] as const) {
    const group = w[key];
    if (key in w && (!Array.isArray(group) || !group.length || new Set<string | number>(group).size !== group.length)) return false;
  }
  if (w.packages?.some((id) => typeof id !== 'string' || !id) || w.stories?.some((s) => ![1, 2, 3].includes(s))) return false;
  return (['min_proceeds_cents', 'max_stops', 'minutes', 'travel_minutes'] as const)
    .every((key) => !(key in w) || (Number.isSafeInteger(w[key]) && w[key]! >= (key === 'travel_minutes' ? 0 : 1)));
}

function initial(source: Trip | undefined, prices: Prices) {
  const w = validSource(source?.worth) ? source?.worth : undefined;
  return {
    least: w?.min_proceeds_cents ? (w.min_proceeds_cents / 100).toFixed(2) : '',
    stops: String(w?.max_stops ?? ''), minutes: String(w?.minutes ?? ''), travel: String(w?.travel_minutes ?? ''),
    stories: w?.stories ?? [], prices: w?.packages?.map((id) => {
      const index = prices.findIndex((p) => p.id === id);
      return index < 0 ? '' : priceKey(prices[index], index);
    }) ?? [],
  };
}

function covers(service: string, price: Prices[number], story: number) {
  if (!['gutter_cleaning', 'window_washing'].includes(service)) return false;
  if (price.takes?.stories) return price.takes.stories.includes(story);
  if (price.package) return story <= (price.package === 'standard' ? 1 : 2);
  return true;
}

export function focusCondition(field?: string) {
  if (!field || (field !== 'worth' && !field.startsWith('worth.'))) return;
  requestAnimationFrame(() => {
    const section = document.querySelector<HTMLElement>('[data-trip-conditions]');
    const target = Array.from(section?.querySelectorAll('input') ?? []).find((node) => node.name === field);
    (target ?? section?.querySelector('input'))?.focus();
  });
}

// Keep these edits out of the tab's saved draft. A saved preference can never opt another offer in.
export function useTripConditions({ list, source, service, form, editable = true }: {
  list: List; source?: Trip; service: string; form: Pick<crewDays.CrewDayForm, 'capacity' | 'price_options'>; editable?: boolean;
}) {
  const controls = editable ? tripControls(list) : null;
  const { capacity, price_options: prices } = form;
  const [draft, setDraft] = useState(() => initial(source, prices));
  const reset = (next: Trip | undefined, options: Prices) => setDraft(initial(next, options));
  const set = (change: Partial<typeof draft>) => setDraft((was) => ({ ...was, ...change }));
  const fixed = prices.flatMap((p, i) => !p.needs_look && (p.price_cents ?? 0) > 0 ? [{ p, i, key: priceKey(p, i) }] : []);
  const selected = fixed.filter(({ key }) => draft.prices.includes(key));
  const stories = [1, 2, 3].filter((story) => (draft.prices.length ? selected : fixed).some(({ p }) => covers(service, p, story)));
  const previouslySet = !!source && privateTrip(source);
  const unavailable = previouslySet && (!controls || !validSource(source.worth) ||
    (source.worth?.min_proceeds_cents !== undefined && !controls.least_proceeds));
  const worth: Conditions = {};
  const options = prices.map((p, i) => !p.id && selected.some((s) => s.i === i) ? { ...p, id: 'new-price-' + i } : p);
  if (draft.least) worth.min_proceeds_cents = parseDollars(draft.least) ?? 0;
  if (draft.stops) worth.max_stops = whole(draft.stops);
  if (draft.minutes) worth.minutes = whole(draft.minutes);
  if (draft.travel) worth.travel_minutes = whole(draft.travel);
  if (draft.stories.length) worth.stories = draft.stories;
  if (selected.length) worth.packages = selected.map(({ i }) => options[i].id!);
  const active = Object.keys(worth).length > 0;
  const stale = selected.length !== draft.prices.length || draft.stories.some((s) => !stories.includes(s)) ||
    worth.packages?.some((id) => options.filter((p) => p.id === id).length !== 1);
  function problem(free = 1439) {
    if (unavailable || (!controls && active)) return 'Your saved trip conditions are unavailable. Refresh before making changes.';
    if (stale) return 'Your prices changed. Clear the selection and choose the prices and stories again.';
    const { min_proceeds_cents: cents, max_stops: stops, minutes, travel_minutes: travel } = worth;
    if (cents !== undefined && (!controls?.least_proceeds || !(cents >= 1 && cents <= 10000000))) return 'Enter a minimum from $0.01 to $100,000.';
    if (stops !== undefined && !(stops >= 1 && stops <= capacity)) return 'Enter a maximum of at least one stop, within your capacity.';
    if (minutes !== undefined && !(minutes >= 15 && minutes <= free)) return 'Allow at least 15 minutes and stay within your available time.';
    if (travel !== undefined && !(travel >= 0 && travel <= (minutes ?? free))) return 'Enter whole travel minutes within the time for this route.';
    return '';
  }
  const number = (key: 'stops' | 'minutes' | 'travel', label: string) => (
    <Field label={label}>{(p) => <TextInput {...p} name={'worth.' + ({ stops: 'max_stops', travel: 'travel_minutes', minutes: 'minutes' })[key]} inputMode="numeric" value={draft[key]} onChange={(e) => set({ [key]: e.target.value })} />}</Field>
  );
  function matches(saved: Trip & { price_options: Prices }) {
    if (!active) return !privateTrip(saved);
    const after = saved.worth;
    if (!after || !validSource(after)) return false;
    const ids = selected.map(({ p, i }) => (p.package ? saved.price_options.find((o) => o.package === p.package) : saved.price_options[i])?.id);
    return (['min_proceeds_cents', 'max_stops', 'minutes', 'travel_minutes'] as const).every((k) => after[k] === worth[k])
      && (after.stories?.length ?? 0) === draft.stories.length && draft.stories.every((s) => after.stories?.includes(s))
      && (after.packages?.length ?? 0) === ids.length && ids.every((id) => !!id && after.packages?.includes(id));
  }
  const fields = unavailable ? <Problem>{problem()}</Problem> : controls && (
    <fieldset data-trip-conditions className="space-y-3">
      <legend className="font-semibold text-app-text">Private trip conditions</legend>
      <p className="text-sm text-app-text-secondary">Leave fields blank for no extra limits. Homes won’t see these conditions.</p>
      {controls.least_proceeds && <Field label="Minimum you keep, $" hint="After fees and sales tax. A day with a minimum goes ahead only after the held cards are checked 24 hours before the start.">{(p) =>
        <TextInput {...p} name="worth.min_proceeds_cents" inputMode="decimal" value={draft.least} onChange={(e) => set({ least: e.target.value })} />}</Field>}
      {number('stops', 'Maximum stops')}
      {number('minutes', 'Maximum minutes for the trip')}
      {number('travel', 'Maximum travel minutes')}
      {fixed.length > 0 && <fieldset className="space-y-2"><legend>Limit to these prices</legend>{fixed.map(({ p, key, i }) =>
        <Choice key={i} crew type="checkbox" name="worth.packages" title={p.label || 'New price'} aside={dollars(p.price_cents!)} checked={draft.prices.includes(key)}
          onChange={() => set({ prices: toggle(draft.prices, key) })} />)}</fieldset>}
      {stories.length > 0 && <fieldset className="space-y-2"><legend>Limit to these heights</legend>{stories.map((n) =>
        <Choice key={n} crew type="checkbox" name="worth.stories" title={n === 1 ? '1 story' : n + ' stories'} checked={draft.stories.includes(n)}
          onChange={() => set({ stories: toggle(draft.stories, n) })} />)}</fieldset>}
      {stale && <><Problem>{problem()}</Problem><button className={quietButton} type="button" onClick={() => set({ prices: [], stories: [] })}>Clear price and height selection</button></>}
    </fieldset>
  );
  return { fields, controls, problem, matches, active, worth, options, reset, draft, proceeds: !!draft.least,
    data: controls && (active || previouslySet) ? { worth: active ? worth : null } : {} };
}
