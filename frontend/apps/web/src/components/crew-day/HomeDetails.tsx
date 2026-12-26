'use client';

import { useEffect, useRef, useState } from 'react';
import { crewDays } from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { apiError } from '@/components/money/money';
import { Choice, Field, Problem, StateCard, TextArea, TextInput, dollars, inputClass, secondaryButton } from './parts';

export interface HomeDraft { homeId: string | null; typed: string; unit: string; address: crewDays.CrewDayAddress | null; optionId: string; addOnIds: string[]; note: string;
  /** The home the visit already has, left as it is. */
  kept?: boolean }
export const emptyDraft: HomeDraft = { homeId: null, typed: '', unit: '', address: null, optionId: '', addOnIds: [], note: '' };
export interface OwnHome { id: string; line: string }

const PICK = 'Pick your address from the list so we can check the street.';

/** What a request sends of these details. */
export const detailsOf = (draft: HomeDraft) => ({
  ...(draft.kept ? {} : draft.homeId ? { home_id: draft.homeId } : { address: draft.address ? { ...draft.address, ...(draft.unit.trim() ? { unit: draft.unit.trim() } : {}) } : undefined }),
  option_id: draft.optionId, add_on_ids: draft.addOnIds, ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
});

/**
 * Only what the crew needs for a price: which home, what fits it, and anything worth saying. The total shows as soon as it
 * is known, before anyone gives a name. `onReady` says what is still missing (null: it can be sent) and what it costs (null:
 * the crew prices it).
 */
export default function HomeDetails({ code, options, addOns, homes = [], draft, onDraft, onReady, disabled }: {
  code: string; options: crewDays.CrewDayOption[]; addOns: crewDays.CrewDayOption[]; homes?: OwnHome[]; draft: HomeDraft; onDraft: (draft: HomeDraft) => void;
  onReady: (missing: string | null, totalCents: number | null) => void; disabled?: boolean;
}) {
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof crewDays.quote>> | null>(null);
  const [problem, setProblem] = useState('');
  const [again, setAgain] = useState(0);
  const [left, setLeft] = useState(false);
  const asked = useRef(0);
  const { optionId } = draft;
  const extras = draft.addOnIds.join(',');
  const { homeId } = draft;
  const unpicked = !homeId && !draft.address && draft.typed.trim() !== '';
  const [latitude, longitude, line] = [draft.address?.latitude ?? null, draft.address?.longitude ?? null, draft.address?.line ?? ''];

  useEffect(() => {
    const turn = ++asked.current;
    setProblem('');
    // The first option stands in while none is picked, so an address outside the area is said at once.
    const option = optionId || options[0]?.id;
    const where = homeId ? { home_id: homeId } : latitude !== null && longitude !== null ? { latitude, longitude, address_line: line } : null;
    if (!where || !option) { setAnswer(null); onReady(unpicked ? PICK : 'Enter your address, then pick it from the list.', null); return; }
    onReady('One moment. We\'re checking your price.', null);
    crewDays.quote(code, { ...where, option_id: option, add_on_ids: extras ? extras.split(',') : [] }).then((result) => {
      if (turn !== asked.current) return;
      setAnswer(result);
      onReady(!result.in_area ? result.message ?? 'This address is outside the route.' : optionId ? null : 'Pick what fits your home.', result.price_cents);
    }).catch((error) => {
      if (turn !== asked.current) return;
      setAnswer(null);
      setProblem(apiError(error).message);
      onReady(apiError(error).message, null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only when what it depends on changes
  }, [code, homeId, latitude, longitude, line, optionId, extras, unpicked, again]);

  const set = (change: Partial<HomeDraft>) => onDraft({ ...draft, ...change });
  const picked = options.find((o) => o.id === optionId);
  return (
    <div className="space-y-5">
      {homes.length > 0 && (
        <fieldset className="space-y-2" disabled={disabled}>
          <legend className="mb-1.5 text-sm font-semibold text-app-text">Which home?</legend>
          {homes.map((home) => <Choice key={home.id} name="crew-day-home" checked={draft.homeId === home.id} onChange={() => set({ homeId: home.id })} title={home.line} />)}
          <Choice name="crew-day-home" checked={draft.homeId === null} onChange={() => set({ homeId: null })} title="Another address" />
        </fieldset>
      )}
      {draft.homeId === null && (
        <div className={`grid gap-3 ${draft.kept ? '' : 'grid-cols-[minmax(0,1fr)_minmax(4.5rem,28%)]'}`} onBlur={() => setLeft(true)} onFocus={() => setLeft(false)}>
          <Field label="Your address" hint="Only the crew and Pantopus see it." error={unpicked && left ? PICK : null}>
            {(p) => <AddressAutocomplete id={p.id} value={draft.typed} streetOnly quietUntilTyped hintText={null} inputClassName={inputClass} placeholder="House number and street"
              onChange={(typed) => set({ typed, address: null, kept: false })}
              onSelectNormalized={(n) => set({ kept: false, typed: n.address, address: { line: n.address, city: n.city, state: n.state, zip: n.zipcode, latitude: n.latitude ?? undefined, longitude: n.longitude ?? undefined } })} />}
          </Field>
          {!draft.kept && <Field label="Unit">{(p) => <TextInput {...p} value={draft.unit} maxLength={20} autoComplete="address-line2" placeholder="If any" disabled={disabled} onChange={(e) => set({ unit: e.target.value })} />}</Field>}
        </div>
      )}
      {answer && !answer.in_area && <StateCard tone="warn" title="Outside this route" body={answer.message} />}
      {problem && <div className="space-y-2"><Problem>{problem}</Problem><button type="button" className={secondaryButton} onClick={() => setAgain((n) => n + 1)}>Check the price again</button></div>}
      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="mb-1.5 text-sm font-semibold text-app-text">What fits your home?</legend>
        {options.map((o) => <Choice key={o.id} name="crew-day-option" checked={optionId === o.id} onChange={() => set({ optionId: o.id })} title={o.label}
          detail={o.needs_look ? 'The crew sends you a private price' : null} aside={o.price_cents === null ? 'Quote' : dollars(o.price_cents)} />)}
      </fieldset>
      {addOns.length > 0 && (
        <fieldset className="space-y-2" disabled={disabled}>
          <legend className="mb-1.5 text-sm font-semibold text-app-text">Anything else?</legend>
          {addOns.map((o) => <Choice key={o.id} type="checkbox" checked={draft.addOnIds.includes(o.id)} title={o.label} aside={o.price_cents === null ? 'Quote' : `+${dollars(o.price_cents)}`}
            onChange={() => set({ addOnIds: draft.addOnIds.includes(o.id) ? draft.addOnIds.filter((id) => id !== o.id) : [...draft.addOnIds, o.id] })} />)}
        </fieldset>
      )}
      <Field label="Note for the crew (optional)" hint="Save gate codes for after you book.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={draft.note} disabled={disabled} onChange={(e) => set({ note: e.target.value })} />}</Field>
      {answer?.in_area && picked && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-app-surface-sunken p-4" aria-live="polite">
          <span className="text-sm leading-5 text-app-text-secondary">{answer.price_cents === null ? answer.message : <>Your total{answer.tax_cents > 0 && <span className="block text-[0.8125rem]">Including {dollars(answer.tax_cents)} tax</span>}</>}</span>
          {answer.price_cents !== null && <span className="text-2xl font-bold tabular-nums text-app-text">{dollars(answer.price_cents)}</span>}
        </div>
      )}
    </div>
  );
}
