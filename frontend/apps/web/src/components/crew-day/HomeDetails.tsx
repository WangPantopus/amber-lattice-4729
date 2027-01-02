'use client';

import { useEffect, useRef, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { apiError } from '@/components/money/money';
import PackageAnswers from './PackageAnswers';
import { Card, Choice, Field, Problem, Rows, StateCard, TextArea, TextInput, TAX_BY_ADDRESS, aboutPrice, dollars, inputClass, isEstimate, secondaryButton, totalLabel } from './parts';

export interface HomeDraft { answers?: crewDays.CrewDayAnswers; homeId: string | null; typed: string; unit: string; address: crewDays.CrewDayAddress | null; optionId: string; addOnIds: string[]; note: string;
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
  ...(draft.answers ? { answers: draft.answers } : { option_id: draft.optionId }), add_on_ids: draft.addOnIds, ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
  // Said both ways: left out, the server keeps an address shared earlier.
  share_address: draft.share,
});

/** The price as it stands for the home on the screen: each thing asked for, and the total. */
export function PriceCard({ answer }: { answer: crewDays.CrewDayQuoteAnswer }) {
  const total = answer.price_cents;
  return (
    <Card title="Your price">
      <div aria-live="polite">
        {answer.fit?.outcome === 'estimate' && answer.fit.reasons.map((reason) => <p key={reason} className="mb-2 text-sm leading-5 text-app-text-strong">{reason}</p>)}
        {total === null ? <p className="text-sm leading-5 text-app-text-strong">{answer.message}</p> : isEstimate(answer) ? (
          <><p className="text-xl font-bold leading-7 tabular-nums">{aboutPrice(total)}</p><p className="mt-1 text-sm leading-5 text-app-text-strong">{TAX_BY_ADDRESS}</p></>
        ) : (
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
export default function HomeDetails({ code, packages: given, options, addOns, homes = [], draft, onDraft, onReady, disabled, showPrice = true, pressed = false }: {
  packages?: crewDays.CrewDayInvitation['packages']; code: string; options: crewDays.CrewDayOption[]; addOns: crewDays.CrewDayOption[]; homes?: OwnHome[]; draft: HomeDraft; onDraft: (draft: HomeDraft) => void;
  onReady: (missing: string | null, totalCents: number | null, answer: crewDays.CrewDayQuoteAnswer | null) => void; disabled?: boolean; showPrice?: boolean; /** Somebody tried to go on: what is missing is said at its place. */ pressed?: boolean;
}) {
  const [answer, setAnswer] = useState<crewDays.CrewDayQuoteAnswer | null>(null);
  const [problem, setProblem] = useState('');
  const [again, setAgain] = useState(0);
  const [left, setLeft] = useState(false);
  const [withUnit, setWithUnit] = useState(Boolean(draft.unit));
  const asked = useRef(0);
  const packaged = !!given || options.some((option) => option.package);
  // On a private visit we know the answers, but only the invitation lists the current questions.
  const [loaded, setLoaded] = useState<Pick<crewDays.CrewDayInvitation, 'code' | 'packages'> | null>(null);
  const packages = given ?? (loaded?.code === code ? loaded.packages : null);
  const selection = JSON.stringify(options.map((one) => [one.id, one.package]));
  const { optionId, unit } = draft;
  const extras = draft.addOnIds.join(',');
  const { homeId } = draft;
  const unpicked = !homeId && !draft.address && draft.typed.trim() !== '';
  const [latitude, longitude, line] = [draft.address?.latitude ?? null, draft.address?.longitude ?? null, draft.address?.line ?? ''];

  useEffect(() => {
    const turn = ++asked.current;
    setProblem('');
    setAnswer(null);
    if (packaged && !packages?.questions.length) {
      onReady('Checking the questions for this work…', null, null);
      crewDays.invitation(code).then((result) => {
        if (turn !== asked.current) return;
        if (!result.packages?.questions.length) throw new Error();
        setLoaded({ code, packages: result.packages });
      }).catch(() => {
        if (turn !== asked.current) return;
        const text = 'The questions have changed or are unavailable. Reload to check again.';
        setProblem(text);
        onReady(text, null, null);
      });
      return () => { asked.current++; };
    }
    // The first option stands in while none is picked, so an address outside the area is said at once.
    const option = optionId || options[0]?.id;
    const where = homeId ? { home_id: homeId } : latitude !== null && longitude !== null ? { latitude, longitude, address_line: line, ...(unit.trim() ? { unit: unit.trim() } : {}) } : null;
    if (!where || !option) { onReady(unpicked ? PICK : 'Enter your address, then pick it from the list.', null, null); return; }
    onReady('One moment. We\'re checking your price.', null, null);
    const choice = packaged ? { answers: draft.answers ?? {} } : { option_id: option };
    crewDays.quote(code, { ...where, ...choice, add_on_ids: extras ? extras.split(',') : [] }).then((result) => {
      if (turn !== asked.current) return;
      const fit = result.fit;
      const next = fit?.missing[0];
      const picked = options.find((one) => one.id === fit?.option_id);
      let missing: string | null = null;
      if (!result.in_area) missing = result.message ?? 'This address is outside the route.';
      else if (packaged && fit?.outcome === 'no') missing = fit.text || "The crew can't do this work here.";
      else if (packaged && fit?.outcome === 'ask' && packages?.questions.some(({ key }) => key === next)) missing = 'Answer the next question or choose “Not sure”.';
      else if (packaged && (!fit || !picked || !draft.answers || picked.package !== fit.package || !['standard', 'extended', 'estimate'].includes(fit.outcome))) {
        missing = 'The offer changed. Reload the invitation and check the price again.';
        setProblem(missing);
      } else if (!packaged && (fit || draft.answers)) {
        missing = 'The offer changed. Reload the invitation and check the price again.';
        setProblem(missing);
      } else if (!packaged && !optionId) missing = 'Pick what fits your home.';
      setAnswer(result);
      onReady(missing, missing ? null : result.price_cents, missing ? null : result);
    }).catch((error) => {
      if (turn !== asked.current) return;
      setAnswer(null);
      setProblem(apiError(error).message);
      onReady(apiError(error).message, null, null);
    });
    return () => { asked.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only when what it depends on changes
  }, [code, homeId, latitude, longitude, line, unit, optionId, extras, unpicked, again, packaged, packages, draft.answers, selection]);

  const looks = (option: string, addOnIds: string[]) => [...options.filter((o) => o.id === option), ...addOns.filter((o) => addOnIds.includes(o.id))].some((o) => o.needs_look);
  // Sharing is only ever for a price the crew works out itself: with a listed one it is off again.
  const set = (change: Partial<HomeDraft>) => {
    const next = { ...draft, ...change };
    const moved = 'homeId' in change || 'address' in change || 'unit' in change;
    if (moved || change.answers || change.addOnIds || change.optionId) {
      asked.current++;
      setAnswer(null);
      onReady("One moment. We're checking your price.", null, null);
      next.share = false;
    }
    if (moved) {
      next.kept = false;
      if (!('unit' in change)) next.unit = '';
      if ('homeId' in change) { next.address = null; next.typed = ''; }
      next.answers = packaged ? packages?.said.find((one) => one.home_id === next.homeId)?.answers ?? {} : undefined;
    }
    onDraft(next);
  };
  const picked = options.find((o) => o.id === (packaged ? answer?.fit?.option_id : optionId));
  const fit = answer?.in_area ? answer.fit : null;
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
      {packaged ? packages && (
        <div className="space-y-4">
          <p className="text-sm leading-5 text-app-text-secondary">{packages.text}</p>
          {(homeId || draft.address) && answer?.in_area !== false && <PackageAnswers questions={packages.questions} answers={draft.answers ?? {}} next={fit?.outcome === 'ask' ? fit.missing[0] : undefined} disabled={disabled} onChange={(answers) => set({ answers })} />}
          {fit?.outcome === 'no' && <StateCard tone="warn" title="This work isn't available" body={fit.text} />}
        </div>
      ) : <fieldset className="space-y-2" disabled={disabled} data-missing={pressed && !optionId ? 'true' : undefined} aria-describedby={pressed && !optionId ? 'crew-day-option-missing' : undefined}>
        <legend className="mb-1.5 text-sm font-semibold text-app-text">What fits your home?</legend>
        {pressed && !optionId && <p id="crew-day-option-missing" className="text-[0.8125rem] leading-5 text-app-error">Pick what fits your home.</p>}
        {options.map((o) => <Choice key={o.id} name="crew-day-option" checked={optionId === o.id} onChange={() => set({ optionId: o.id })} title={o.label}
          detail={o.open === false ? 'Full for now. You can join the waitlist.' : o.needs_look ? 'The crew sends you a private price' : null} aside={o.price_cents === null ? 'Quote' : isEstimate(o) ? aboutPrice(o.price_cents) : dollars(o.price_cents)} />)}
      </fieldset>}
      {(!packaged || picked) && addOns.length > 0 && (
        <fieldset className="space-y-2" disabled={disabled}>
          <legend className="mb-1.5 text-sm font-semibold text-app-text">Anything else?</legend>
          {addOns.map((o) => <Choice key={o.id} type="checkbox" checked={draft.addOnIds.includes(o.id)} title={o.label} aside={o.price_cents === null ? 'Quote' : `+${dollars(o.price_cents)}`}
            onChange={() => set({ addOnIds: draft.addOnIds.includes(o.id) ? draft.addOnIds.filter((id) => id !== o.id) : [...draft.addOnIds, o.id] })} />)}
        </fieldset>
      )}
      {(packaged ? picked && answer?.in_area && answer.needs_look : looks(optionId, draft.addOnIds)) && <Choice type="checkbox" checked={draft.share} disabled={disabled} onChange={() => set({ share: !draft.share })} title="Let the crew see my address for this price" detail="It helps them look at your home before they answer. Otherwise they see it only once your visit is near." />}
      <Field label="Note for the crew (optional)" hint="Save gate codes for after you book.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={draft.note} disabled={disabled} onChange={(e) => set({ note: e.target.value })} />}</Field>
      {showPrice && answer?.in_area && picked && <PriceCard answer={answer} />}
    </div>
  );
}
