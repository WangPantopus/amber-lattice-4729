'use client';

import { useEffect, useRef, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { apiError } from '@/components/money/money';
import { Card, Choice, Field, Problem, Rows, StateCard, TextArea, TextInput, dollars, inputClass, secondaryButton, totalLabel } from './parts';

export interface HomeDraft { homeId: string | null; typed: string; unit: string; address: crewDays.CrewDayAddress | null; optionId: string; addOnIds: string[]; note: string;
  /** The crew may see the address while it works out a private price. */
  share: boolean;
  /** The home the visit already has, left as it is. */
  kept?: boolean }
export const emptyDraft: HomeDraft = { homeId: null, typed: '', unit: '', address: null, optionId: '', addOnIds: [], note: '', share: false };
export interface OwnHome { id: string; line: string }

const PICK = 'Pick your address from the list so we can check the street.';

/** What a request sends of these details. */
export const detailsOf = (draft: HomeDraft) => ({
  ...(draft.kept ? {} : draft.homeId ? { home_id: draft.homeId } : { address: draft.address ? { ...draft.address, ...(draft.unit.trim() ? { unit: draft.unit.trim() } : {}) } : undefined }),
  option_id: draft.optionId, add_on_ids: draft.addOnIds, ...(draft.note.trim() ? { note: draft.note.trim() } : {}), 
  // Said both ways: left out, the server keeps an address shared earlier.
  share_address: draft.share,
});

/** The price as it stands for the home on the screen: each thing asked for, and the total. */
export function PriceCard({ answer }: { answer: crewDays.CrewDayQuoteAnswer }) {
  const total = answer.price_cents;
  return (
    <Card title="Your price">
      <div aria-live="polite">
        {total === null ? <p className="text-sm leading-5 text-app-text-strong">{answer.message}</p> : (
          <Rows rows={[...(answer.line_items ?? []).map((item) => ({ label: item.label, value: item.price_cents === null ? 'Private quote' : dollars(item.price_cents) })),
            { label: totalLabel(answer.tax_cents), value: dollars(total), strong: true }]} />
        )}
      </div>
    </Card>
  );
}

/**
 * Only what the crew needs for a price: which home, what fits it, and anything worth saying. The total shows as soon as it
 * is known, before anyone gives a name. `onReady` says what is still missing (null: it can be sent), what it costs (null:
 * the crew prices it) and the server's whole answer. `showPrice` false: whoever asked draws the price.
 */
export default function HomeDetails({ code, options, addOns, homes = [], draft, onDraft, onReady, disabled, showPrice = true, pressed = false }: {
  code: string; options: crewDays.CrewDayOption[]; addOns: crewDays.CrewDayOption[]; homes?: OwnHome[]; draft: HomeDraft; onDraft: (draft: HomeDraft) => void;
  onReady: (missing: string | null, totalCents: number | null, answer: crewDays.CrewDayQuoteAnswer | null) => void; disabled?: boolean; showPrice?: boolean; /** Somebody tried to go on: what is missing is said at its place. */ pressed?: boolean;
}) {
  const [answer, setAnswer] = useState<crewDays.CrewDayQuoteAnswer | null>(null);
  const [problem, setProblem] = useState('');
  const [again, setAgain] = useState(0);
  const [left, setLeft] = useState(false);
  const [withUnit, setWithUnit] = useState(Boolean(draft.unit));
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
    if (!where || !option) { setAnswer(null); onReady(unpicked ? PICK : 'Enter your address, then pick it from the list.', null, null); return; }
    onReady('One moment. We\'re checking your price.', null, null);
    crewDays.quote(code, { ...where, option_id: option, add_on_ids: extras ? extras.split(',') : [] }).then((result) => {
      if (turn !== asked.current) return;
      setAnswer(result);
      onReady(!result.in_area ? result.message ?? 'This address is outside the route.' : optionId ? null : 'Pick what fits your home.', result.price_cents, result.in_area && optionId ? result : null);
    }).catch((error) => {
      if (turn !== asked.current) return;
      setAnswer(null);
      setProblem(apiError(error).message);
      onReady(apiError(error).message, null, null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only when what it depends on changes
  }, [code, homeId, latitude, longitude, line, optionId, extras, unpicked, again]);

  const looks = (option: string, addOnIds: string[]) => [...options.filter((o) => o.id === option), ...addOns.filter((o) => addOnIds.includes(o.id))].some((o) => o.needs_look);
  // Sharing is only ever for a price the crew works out itself: with a listed one it is off again.
  const set = (change: Partial<HomeDraft>) => { const next = { ...draft, ...change }; onDraft(looks(next.optionId, next.addOnIds) ? next : { ...next, share: false }); };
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
        <div className="space-y-3">
          <div onBlur={() => setLeft(true)} onFocus={() => setLeft(false)} data-missing={pressed && !draft.address ? 'true' : undefined}>
            <Field label="Your address" hint="For your price and your visit. Neighbors never see it." error={(unpicked && left) || (pressed && !draft.address) ? PICK : null}>
              {(p) => <AddressAutocomplete id={p.id} value={draft.typed} streetOnly quietUntilTyped hintText={null} inputClassName={inputClass} placeholder="House number and street"
                onChange={(typed) => set({ typed, address: null, kept: false })}
                onSelectNormalized={(n) => set({ kept: false, typed: n.address, address: { line: n.address, city: n.city, state: n.state, zip: n.zipcode, latitude: n.latitude ?? undefined, longitude: n.longitude ?? undefined } })} />}
            </Field>
          </div>
          {draft.address && !draft.kept && (
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <p className="flex min-w-0 items-start gap-2 text-sm font-medium leading-5 text-app-text"><CircleCheck className="mt-0.5 h-4 w-4 flex-none text-app-success" aria-hidden />{[draft.address.line, draft.address.city, draft.address.state].filter(Boolean).join(', ')}</p>
              {!withUnit && <button type="button" disabled={disabled} className="-mr-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-app-link hover:underline" onClick={() => setWithUnit(true)}>Add a unit</button>}
            </div>
          )}
          {withUnit && !draft.kept && <Field label="Unit">{(p) => <TextInput {...p} autoFocus={!draft.unit} value={draft.unit} maxLength={20} autoComplete="address-line2" placeholder="Apartment or unit" disabled={disabled} onChange={(e) => set({ unit: e.target.value })} />}</Field>}
        </div>
      )}
      {answer && !answer.in_area && <StateCard tone="warn" title="Outside this route" body={answer.message} />}
      {problem && <div className="space-y-2"><Problem>{problem}</Problem><button type="button" className={secondaryButton} onClick={() => setAgain((n) => n + 1)}>Check the price again</button></div>}
      <fieldset className="space-y-2" disabled={disabled} data-missing={pressed && !optionId ? 'true' : undefined} aria-describedby={pressed && !optionId ? 'crew-day-option-missing' : undefined}>
        <legend className="mb-1.5 text-sm font-semibold text-app-text">What fits your home?</legend>
        {pressed && !optionId && <p id="crew-day-option-missing" className="text-[0.8125rem] leading-5 text-app-error">Pick what fits your home.</p>}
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
      {looks(optionId, draft.addOnIds) && <Choice type="checkbox" checked={draft.share} disabled={disabled} onChange={() => set({ share: !draft.share })} title="Let the crew see my address for this price" detail="It helps them look at your home before they answer. Otherwise they see it only once your visit is near." />}
      <Field label="Note for the crew (optional)" hint="Save gate codes for after you book.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={draft.note} disabled={disabled} onChange={(e) => set({ note: e.target.value })} />}</Field>
      {showPrice && answer?.in_area && picked && <PriceCard answer={answer} />}
    </div>
  );
}
