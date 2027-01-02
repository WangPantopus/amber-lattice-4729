'use client';

import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { BadgeCheck, CalendarDays, Check, CircleAlert, CircleCheck, Clock, Info, Loader2, Lock, ShieldCheck, Star, X, type LucideIcon } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { absoluteMediaUrl } from '@/lib/publicShare';

// What every Crew Day screen is drawn with. The words, tones and amounts come from the server; nothing here decides them.

type Tone = crewDays.Tone;

/** "$176", "$176.50": whole dollars without cents, as the server writes them. */
export function dollars(cents: number): string {
  const n = Math.abs(cents) / 100;
  return `${cents < 0 ? '−' : ''}$${n.toLocaleString('en-US', Number.isInteger(n) ? {} : { minimumFractionDigits: 2 })}`;
}

export const primaryButton = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-center text-[0.9375rem] font-semibold leading-tight text-white hover:bg-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-50';
export const crewButton = primaryButton.replaceAll('primary-600', 'app-business-solid').replace('hover:bg-primary-700', 'hover:brightness-90').replace('outline-primary-500', 'outline-app-business');
export const secondaryButton = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-app-border-strong bg-app-surface px-4 py-2.5 text-center text-[0.9375rem] font-semibold leading-tight text-app-text hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-50';
export const quietButton = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-app-text-secondary hover:bg-app-hover hover:text-app-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 disabled:opacity-50';

export function Busy({ on, children }: { on: boolean; children: ReactNode }) {
  return <>{on && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{children}</>;
}

const TONES: Record<Tone, { box: string; icon: string; chip: string; Icon: LucideIcon }> = {
  good: { box: 'bg-app-success-bg', icon: 'text-app-success', chip: 'bg-app-success-bg text-app-success', Icon: CircleCheck },
  info: { box: 'bg-app-info-bg', icon: 'text-app-info', chip: 'bg-app-info-bg text-app-info', Icon: Info },
  warn: { box: 'bg-app-warning-bg', icon: 'text-app-warning', chip: 'bg-app-warning-bg text-app-warning', Icon: CircleAlert },
  neutral: { box: 'bg-app-surface-sunken', icon: 'text-app-text-secondary', chip: 'bg-app-surface-sunken text-app-text-secondary', Icon: Info },
};

export function Chip({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex max-w-full flex-none items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold leading-4 ${TONES[tone].chip}`}>{children}</span>;
}

/** Where things stand, who acts next and by when. */
export function StateCard({ tone, title, body, deadline, heading: Heading = 'h2', children }: {
  tone: Tone; title: string; body?: string | null; deadline?: string | null; heading?: 'h1' | 'h2'; children?: ReactNode;
}) {
  const { box, icon, Icon } = TONES[tone];
  return (
    <section className={`rounded-2xl p-4 ${box}`}>
      <Heading className="flex items-start gap-2 text-base font-bold leading-6 text-app-text"><Icon className={`mt-0.5 h-5 w-5 flex-none ${icon}`} aria-hidden />{title}</Heading>
      {body && <p className="mt-1 pl-7 text-sm leading-5 text-app-text-strong">{body}</p>}
      {deadline && <p className="mt-2 flex items-center gap-1.5 pl-7 text-sm font-semibold leading-5 text-app-text"><Clock className="h-4 w-4 flex-none" aria-hidden />{deadline}</p>}
      {children && <div className="mt-3 pl-7">{children}</div>}
    </section>
  );
}

/** "3 of 5 homes committed", drawn. */
export function Progress({ committed, needed, label }: { committed: number; needed: number; /** What it counts, where that isn't homes. */ label?: string }) {
  return (
    <div className="flex gap-1.5" role="img" aria-label={label ?? `${committed} of ${needed} homes committed`}>
      {Array.from({ length: needed }, (_, i) => <i key={i} className={`h-2 flex-1 rounded-full ${i < committed ? 'bg-app-success-solid' : 'bg-app-border-strong'}`} />)}
    </div>
  );
}

/** A long sheet: the whole window on a phone, an ordinary sheet on anything wider. */
export const longSheet = 'flex flex-col sm:h-auto sm:max-h-[92dvh] sm:max-w-xl sm:rounded-2xl';

/** A crew as households see it: only the checks Pantopus made, and real reviews. */
export function CrewLine({ crew, href }: { crew: crewDays.CrewDayCrew; href?: string | null }) {
  const src = absoluteMediaUrl(crew.avatar_url);
  const inside = (
    <>
      {src
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt="" className="h-11 w-11 flex-none rounded-xl object-cover" />
        : <span aria-hidden className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-app-business-bg text-lg font-bold text-app-business">{crew.name.slice(0, 1).toUpperCase()}</span>}
      <span className="min-w-[min(10rem,70%)] flex-1">
        <span className="flex items-center gap-1.5 text-[0.9375rem] font-semibold leading-5 text-app-text"><span className="min-w-0 break-words">{crew.name}</span>
          {crew.verified && <BadgeCheck className="h-4 w-4 flex-none text-app-info" aria-hidden />}</span>
        <span className="flex flex-wrap items-center gap-x-3 text-[0.8125rem] leading-5 text-app-text-secondary">
          {crew.verified && <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5 flex-none" aria-hidden />Business documents checked</span>}
          {crew.rating ? <span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5 flex-none" aria-hidden />{crew.rating.average.toFixed(1)} from {crew.rating.count} {crew.rating.count === 1 ? 'review' : 'reviews'}</span>
            : !crew.verified && <span>No reviews yet</span>}
        </span>
      </span>
    </>
  );
  const box = 'flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left';
  return href ? <a href={href} className={`${box} rounded-xl hover:opacity-80`}>{inside}<span className="flex-none text-sm font-semibold text-app-link">Profile</span></a> : <div className={box}>{inside}</div>;
}

/**
 * A bar that stays in view at the foot of a phone's window (above the app's own tab bar, where there is one) and stands in
 * its column on a wide one. In a very low window it scrolls. `aboveFoot` goes on the page around it: a field reached by the
 * keyboard then stops above the bar, not under it.
 */
export const aboveFoot = '[&_:is(input,textarea,button,a,select)]:scroll-mb-40';
export const footBar = 'sticky bottom-[min(54px,var(--fab-lift,0px))] z-10 -mx-4 border-t border-app-border bg-app-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 [@media(max-height:30rem)]:static';
/** The same bar in its own place on the page, over nothing else. It takes the same room, so the page doesn't move. */
export const footBarAtRest = footBar.replace('sticky', 'static');

const typesIn = (el: Element | null) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'file', 'button', 'submit', 'range'].includes(el.type));

/**
 * Somebody types on a touch screen. A bar that pays must not stay in view then: it lands right above the keyboard, over the
 * field's own button. It is over a moment after the field was left, so the bar doesn't come back under the same tap. Looked
 * at again and again, because a field that is switched off while it sends loses the keyboard without a word. `unsent`: what
 * was typed still waits for its own button, also after the field was left.
 */
export function useTyping(unsent: boolean): boolean {
  const [typing, setTyping] = useState(false);
  const waits = useRef(unsent);
  useEffect(() => {
    waits.current = unsent;
    if (unsent && window.matchMedia('(pointer: coarse)').matches) setTyping(true);
  }, [unsent]);
  useEffect(() => {
    const begin = () => { if (typesIn(document.activeElement) && window.matchMedia('(pointer: coarse)').matches) setTyping(true); };
    begin();
    document.addEventListener('focusin', begin);
    return () => document.removeEventListener('focusin', begin);
  }, []);
  useEffect(() => {
    if (!typing) return;
    let last = Date.now();
    const timer = setInterval(() => {
      if (waits.current || typesIn(document.activeElement)) last = Date.now();
      else if (Date.now() - last >= 1000) setTyping(false);
    }, 200);
    return () => clearInterval(timer);
  }, [typing]);
  return typing;
}

/** In the app the round plus stands over the bar's right end: its buttons stop short of it. */
export const besidePlus = 'pr-24 lg:pr-0';

/** On a signed-in page the round chat and plus buttons stand at the window's right edge until it is wide enough for both. */
export const besideRound = 'lg:pr-24 min-[1360px]:pr-4';

/** After a press that couldn't go on: to the first field that says what is missing. */
export const toFirstMissing = (form: HTMLElement | null) => requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"], [data-missing="true"] input')?.focus());

/** "Mon, Dec 28 at 11:33 PM", where the visit is. */
export const whenIn = (iso: string, timeZone: string) => { const at = new Date(iso); return `${at.toLocaleDateString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })} at ${at.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })}`; };

/** One fact with its own small picture. */
export function Fact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return <li className="flex gap-2.5 text-sm leading-5 text-app-text-strong"><Icon className="mt-0.5 h-4 w-4 flex-none text-app-text-secondary" aria-hidden />{children}</li>;
}

/** "Canceling: free until the crew starts." */
export function Term({ name, children }: { name: string; children: ReactNode }) {
  return <p className="text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">{name}:</strong> {children}</p>;
}

export function When({ children }: { children: ReactNode }) {
  return <p className="flex items-center gap-2 text-[0.9375rem] font-medium leading-6 text-app-text-strong"><CalendarDays className="h-[1.125rem] w-[1.125rem] flex-none text-app-text-secondary" aria-hidden />{children}</p>;
}

export function Checks({ items }: { items: string[] }) {
  return <ul className="space-y-1.5">{items.map((item, i) => <li key={`${item}${i}`} className="flex gap-2 text-sm leading-5 text-app-text-strong"><Check className="mt-0.5 h-4 w-4 flex-none text-app-success" aria-hidden />{item}</li>)}</ul>;
}

/** One of a few short answers, as buttons. */
export function Picks<T>({ legend, hint, name, options, value, onPick, crew = false }: { legend: string; hint?: ReactNode; name: string; options: { value: T; label: string }[]; value: T | undefined; onPick: (value: T) => void; crew?: boolean }) {
  const on = crew ? 'border-app-business bg-app-business-solid text-white' : 'border-primary-600 bg-primary-600 text-white';
  return (
    <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">{legend}</legend>
      <div className="flex flex-wrap gap-2">{options.map((o) => (
        <label key={o.label} className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${crew ? 'focus-within:outline-app-business' : 'focus-within:outline-primary-500'} ${o.value === value ? on : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`}>
          <input type="radio" name={name} className="sr-only" checked={o.value === value} onChange={() => onPick(o.value)} />{o.label}</label>))}</div>
      {hint && <p className="mt-1.5 text-[0.8125rem] leading-5 text-app-text-secondary">{hint}</p>}
    </fieldset>
  );
}

export function Rows({ rows }: { rows: { label: ReactNode; value: ReactNode; strong?: boolean; /** Words of some length beside a short amount. */ wide?: boolean }[] }) {
  return (
    <dl className="divide-y divide-app-border-subtle">
      {rows.map((row, i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-2 text-sm leading-5">
          <dt className={`${row.wide ? 'max-w-[72%]' : 'max-w-[45%]'} flex-none break-words ${row.strong ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{row.label}</dt>
          <dd className={`min-w-0 break-words text-right tabular-nums ${row.strong ? 'text-base font-bold text-app-text' : 'font-medium text-app-text'}`}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The words beside a total, with the tax that is inside it. */
export const totalLabel = (tax: number | null): ReactNode => <>Total{tax !== null && tax > 0 && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">Includes {dollars(tax)} sales tax</span>}</>;

export function Card({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-app-border bg-app-surface p-4 sm:p-5 ${className}`}>
      {(title || aside) && <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">{title && <h2 className="flex-1 text-base font-bold leading-6 text-app-text">{title}</h2>}{aside}</div>}
      {children}
    </section>
  );
}

const field = 'w-full rounded-xl border border-app-border-strong bg-app-surface px-3 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-60';
export const inputClass = `${field} h-12`;

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId();
  const described = hint || error ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold leading-5 text-app-text">{label}</label>
      {children({ id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined })}
      {(error || hint) && <p id={described} className={`mt-1.5 text-[0.8125rem] leading-5 ${error ? 'text-app-error' : 'text-app-text-secondary'}`}>{error || hint}</p>}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className || ''}`} />;
}
export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={`${field} py-2.5 leading-6 ${props.className || ''}`} />;
}

/** A dollar amount typed as text; `onCents` gets whole cents, or null while it isn't an amount. */
export function DollarInput({ cents, onCents, parse, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  cents: number | null; onCents: (cents: number | null) => void; parse: (text: string) => number | null;
}) {
  const [typed, setTyped] = useState(cents === null ? '' : (cents / 100).toFixed(cents % 100 ? 2 : 0));
  return (
    <span className="relative block">
      <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-app-text-secondary">$</span>
      <input {...props} inputMode="decimal" autoComplete="off" value={typed} className={`${inputClass} pl-7`} onChange={(e) => { setTyped(e.target.value); onCents(parse(e.target.value)); }} />
    </span>
  );
}

export function Choice({ checked, onChange, title, detail, aside, type = 'radio', name, disabled, crew = false, describedBy }: {
  /** The ids of words elsewhere on the page that this is a yes to. */ describedBy?: string;
  checked: boolean; onChange: () => void; title: ReactNode; detail?: ReactNode; aside?: ReactNode; type?: 'radio' | 'checkbox'; name?: string; disabled?: boolean; /** In the business's own colour. */ crew?: boolean;
}) {
  return (
    <label className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 ${checked ? (crew ? 'border-app-business bg-app-business-bg' : 'border-primary-600 bg-app-info-bg') : 'border-app-border-strong bg-app-surface hover:bg-app-hover'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}>
      <input type={type} name={name} checked={checked} onChange={onChange} disabled={disabled} aria-describedby={describedBy} className={`mt-0.5 h-5 w-5 flex-none ${crew ? 'accent-app-business' : 'accent-primary-600'}`} />
      <span className="min-w-0 flex-1 text-[0.9375rem] font-medium leading-6 text-app-text">{title}{detail && <span className="block text-[0.8125rem] font-normal leading-5 text-app-text-secondary">{detail}</span>}</span>
      {aside && <span className="flex-none text-[0.9375rem] font-semibold leading-6 tabular-nums text-app-text">{aside}</span>}
    </label>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="rounded-xl bg-app-error-bg px-3 py-2.5 text-sm leading-5 text-app-error">{children}</p> : null;
}

/** Small pictures that open in full. `lead`: the first is shown large. */
export function Photos({ photos, label, lead = false, under }: { photos: crewDays.CrewDayPhoto[]; label: string; lead?: boolean; /** What stands under one picture. */ under?: (photo: crewDays.CrewDayPhoto, i: number) => ReactNode }) {
  if (!photos.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {photos.map((photo, i) => (
        <li key={photo.path} className={!lead ? undefined : i === 0 ? 'w-full' : 'w-[calc(50%-0.25rem)] sm:w-[calc(33.333%-0.34rem)]'}><a href={photo.url} target="_blank" rel="noreferrer" aria-label={`${label} ${i + 1}, opens in full`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="" className={`rounded-xl border border-app-border object-cover ${!lead ? 'h-20 w-20' : i === 0 ? 'max-h-96 w-full' : 'h-28 w-full'}`} /></a>{under?.(photo, i)}</li>
      ))}
    </ul>
  );
}

const DOTS: Record<crewDays.CrewDayStep['state'], [string, string]> = { done: ['border-app-success bg-app-success-solid', 'Done: '], now: ['border-primary-600 bg-app-surface', 'Now: '], next: ['border-app-border-strong bg-app-surface', 'Later: '], failed: ['border-app-error bg-app-surface', 'Not done: '] };
/** What happened and what comes next, in the server's words. */
export function Steps({ steps }: { steps: crewDays.CrewDayStep[] }) {
  return (
    <ol>
      {steps.map((step, i) => (
        <li key={step.key ?? i} aria-current={step.state === 'now' ? 'step' : undefined} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className={`absolute left-[0.6875rem] top-6 h-[calc(100%-1.5rem)] w-0.5 ${step.state === 'done' ? 'bg-app-success-solid' : 'bg-app-border'}`} />}
          <span aria-hidden className={`grid h-6 w-6 flex-none place-items-center rounded-full border-2 ${(DOTS[step.state] ?? DOTS.next)[0]}`}>{step.state === 'done' ? <Check className="h-3.5 w-3.5 text-white" /> : step.state === 'failed' ? <X className="h-3.5 w-3.5 text-app-error" /> : step.state === 'now' ? <span className="h-2 w-2 rounded-full bg-primary-600" /> : null}</span>
          <span className="min-w-0"><span className="sr-only">{(DOTS[step.state] ?? DOTS.next)[1]}</span><span className={`block text-sm leading-6 ${step.state === 'next' ? 'text-app-text-strong' : 'font-semibold text-app-text'}`}>{step.title}</span>{step.text && <span className="block text-[0.8125rem] leading-5 text-app-text-secondary">{step.text}</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** Who reads the address and the rest, before it is asked for and while it is kept. */
export const WhoSees = ({ lines, className = '', children }: { lines: crewDays.CrewDaySees[]; className?: string; children?: ReactNode }) => (
  <Card title="Who sees your address" className={className}><ul className="space-y-2">{lines.map((line) => <li key={line.key} className="flex items-start gap-2 text-sm leading-5 text-app-text-strong"><Lock className="mt-0.5 h-4 w-4 flex-none text-app-text-secondary" aria-hidden />{line.text}</li>)}</ul>{children}</Card>
);

/** What a home gets back, beside the price. The words are the server's, and the price above stays the price. */
export function CreditLine({ credit }: { credit: { text: string; note: string | null; payer_name?: string | null; state?: string } }) {
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-3">
      <p className="text-sm font-semibold leading-5 text-app-text">{credit.text}</p>
      {credit.state !== 'none' && credit.payer_name && !credit.text.includes(credit.payer_name) && !credit.note?.includes(credit.payer_name)
        && <p className="mt-1 break-words text-sm text-app-text-strong">Sponsored by {credit.payer_name}</p>}
      {credit.note && <p className="mt-1 text-[0.8125rem] leading-5 text-app-text-secondary">{credit.note}</p>}
    </div>
  );
}

/** A price before tax is an estimate until the home's own tax is known. */
export const isEstimate = (price: { price_convention?: crewDays.CrewDayPriceConvention } | null | undefined) => price?.price_convention === 'tax_added';
/** Such a price where nobody's address is known yet: never on a button. `from`: the lowest of several, or of nobody knows how many. */
export const aboutPrice = (cents: number, from = false) => `${from ? 'From about' : 'About'} ${dollars(cents)} with tax`;
/** Under the price of an offer, before a home chooses it. */
export const OFFER_ESTIMATE = 'About, with sales tax. Your exact total depends on your address.';
/** A price without one of its parts, and no word from the server why. */
export const TOTAL_UNKNOWN = { title: "We can't confirm your total yet", body: "We don't know the sales tax for this visit yet, so you can't reserve it now. Nothing was charged." };
export const TAX_BY_ADDRESS = 'Sales tax depends on your address. You see your exact total before you reserve.';
/** Said above an exact price that isn't the one the invitation named. */
export const estimateNote = ({ quote, request, day }: Pick<crewDays.CrewDayVisit, 'quote' | 'request' | 'day'>) => {
  const listed = day.price_options.find((option) => option.id === request?.option_id);
  return quote && isPriced(quote) && isEstimate(quote) && listed && isEstimate(listed) && listed.price_cents !== null && listed.price_cents !== quote.total_cents
    ? `Your exact total is ${toTheCent(quote.total_cents)}. The price on the invitation was an estimate.` : null;
};

/** "$200.00": three sums under each other, each with its cents. */
export const toTheCent = (cents: number) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });

type Priced = crewDays.CrewDayPriceParts & { total_cents?: number | null; tax_cents: number | null; items: { label: string; price_cents: number }[] };
/** Whether the server said the whole price. With the tax added at the address all three parts have to be there: one that is missing isn't known, and nothing is worked out here. */
export const isPriced = <T extends Pick<Priced, 'price_convention' | 'price_before_tax_cents' | 'total_cents' | 'tax_cents'>>(price: T): price is T & { total_cents: number } => typeof price.total_cents === 'number'
  && (price.price_convention !== 'tax_added' || (typeof price.price_before_tax_cents === 'number' && typeof price.tax_cents === 'number'));
/** A price as its rows: what was asked for and the total with the tax inside it, or the price before tax, the tax at this address and the total. Where a part isn't known, only an agreed total is left. */
export const priceRows = (price: Priced): { label: ReactNode; value: ReactNode; strong?: boolean }[] => {
  if (!isPriced(price)) return typeof price.total_cents === 'number' ? [{ label: 'Total', value: dollars(price.total_cents), strong: true }] : [];
  if (price.price_convention !== 'tax_added') return [...price.items.map((item) => ({ label: item.label, value: dollars(item.price_cents) })), { label: totalLabel(price.tax_cents), value: dollars(price.total_cents), strong: true }];
  const asked = price.items.map((item) => item.label).join(', ');
  return [{ label: <>Price before tax{asked && <span className="block text-[0.8125rem]">{asked}</span>}</>, value: toTheCent(price.price_before_tax_cents ?? 0) }, { label: 'Sales tax', value: toTheCent(price.tax_cents ?? 0) }, { label: 'Total', value: toTheCent(price.total_cents), strong: true }];
};
