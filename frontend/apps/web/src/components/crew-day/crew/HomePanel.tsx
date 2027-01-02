'use client';

import { useCalendarCheck } from './CalendarCheck';
import { useCrewAccess, type CrewScope } from './useCrewAccess';
import { createContext, useContext, useCallback, useEffect, useId, useRef, useState } from 'react';
import { KeyRound, Lock, MapPin, Navigation, OctagonX } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import MapsButton from '@/components/map/MapsMenu';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError, parseDollars } from '@/components/money/money';
import { noAnswer } from '../PayAgain';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { AskEnded, openDateAsk } from '../Asks';
import { CaseHistory, CaseReport, OfferBody } from '../Case';
import { ExtraEnded, TimeLeft } from '../Extra';
import { ProofLabels } from '../PackageAnswers';
import PackageWork, { NameProof, proofFor } from './PackageWork';
import PhotoPicker, { type PickedPhoto } from '../PhotoPicker';
import Thread from '../Thread';
import { useShown } from '../newest';
import { Busy, Card, Checks, Chip, DollarInput, Field, Photos, Problem, Rows, StateCard, TextArea, TextInput, crewButton, dollars, quietButton, secondaryButton, TAX_WITHHELD } from '../parts';
import { NamedDays } from '../AnotherDay';
import AgreeToDay, { type AgreeTyped } from './AgreeToDay';
import DatesForm from './DatesForm';
import { boundBy, firstReturnDay } from './pilot';
import { DamageForm, ManagerCall, StopForm, StopReportForm, Stopped, type StopTyped } from './Stop';
import SentPhotos, { type TakeOut } from '../SentPhotos';

type Home = crewDays.CrewDayHomePage;
export type Step = 'agree_date' | 'date_no' | 'ask_photo' | 'quote' | 'decline' | 'release' | 'extra' | 'extra_note' | 'new_time' | 'on_the_way' | 'cant_get_in' | 'done' | 'finish' | 'lower_price' | 'explain' | 'returned' | 'appeal' | 'stop' | 'stop_report' | 'damage' | null;

export const mapsPlaceOf = (address: NonNullable<crewDays.CrewDayHome['address']>) => ({ words: [address.line, address.city, address.state, address.zip].filter(Boolean).join(', ') });

/** Tells one home when to expect the crew: from then, for half an hour. */
export const sayOnTheWay = (homeId: string, minutes: number) => { const from = Date.now() + minutes * 60_000; return crewDays.onTheWay(homeId, new Date(from).toISOString(), new Date(from + 30 * 60_000).toISOString()); };

export function EtaPicker({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const name = useId();
  return (
    <fieldset><legend className="mb-1.5 text-sm font-semibold text-app-text">Arriving in about, minutes</legend>
      <div className="grid grid-cols-5 gap-1.5 sm:max-w-md">{[10, 20, 30, 45, 60].map((n) => <label key={n} className={`grid min-h-11 cursor-pointer place-items-center rounded-full border text-[0.9375rem] font-semibold tabular-nums focus-within:outline focus-within:outline-2 focus-within:outline-app-business ${value === n ? 'border-app-business bg-app-business-solid text-white' : 'border-app-border-strong bg-app-surface text-app-text'}`}><input type="radio" name={name} className="sr-only" checked={value === n} onChange={() => onChange(n)} />{n}<span className="sr-only"> minutes</span></label>)}</div></fieldset>
  );
}

/** Before the work starts at a home nobody was told about: from then on its household can't leave free. */
export const sureToStart = async (home: crewDays.CrewDayHome) => {
  const before = home.proof_needed?.find((one) => one.key === 'before');
  const told = home.status === 'on_the_way';
  if (told && !before) return true;
  const reminder = before ? `Take a photo now: ${before.label}. Add it when you report the work.` : '';
  const warning = told ? '' : "You haven't told them you're on the way. Once you start, they can't cancel free.";
  return confirmStore.open({ title: `Start work at ${home.address?.line ?? home.label}?`, description: [reminder, warning].filter(Boolean).join(' '), confirmLabel: 'Start work', variant: 'primary' });
};

/** What to do at one home: its own agreed scope, or the day's list, and whatever was added to it since. */
export function DoHere({ home, included }: { home: crewDays.CrewDayHome; included: string[] }) {
  // Every extra they took and still want; an older server tells only the latest.
  const added = home.extras ? home.extras.filter((one) => one.state !== 'released') : home.extra_last?.status === 'approved' ? [{ id: home.extra_last.id, label: home.extra_last.description }] : [];
  return (
    <div className="space-y-2">
      {home.details && <p className="text-sm font-semibold leading-5 text-app-text">{home.details}</p>}
      {home.scope ? <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{home.scope}</p> : <Checks items={included} />}
      {added.length > 0 && <div><p className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Added since</p><Checks items={added.map((one) => one.label)} /></div>}
    </div>
  );
}

/** Extra work the household is still deciding on, with its clock. The rest of the work goes on. */
export function ExtraPending({ home, onOver }: { home: crewDays.CrewDayHome; onOver: () => void }) {
  const waiting = home.extra ?? home.extra_waiting;
  if (!waiting) return null;
  return (
    <div className="space-y-2.5 rounded-xl bg-app-warning-bg p-3">
      <p className="text-sm font-bold leading-5 text-app-text">Waiting for their yes</p>
      <Rows rows={[{ label: waiting.description, value: home.extra ? `+${dollars(home.extra.additional_cents ?? home.extra.amount_cents)}` : waiting.minutes ? `About ${waiting.minutes} minutes` : 'Sent' }, ...(home.extra?.minutes ? [{ label: 'Extra time', value: `About ${home.extra.minutes} minutes` }] : [])]} />
      <TimeLeft expiresAt={waiting.expires_at} serverNow={waiting.server_now} onOver={onOver} />
      <p className="text-sm leading-5 text-app-text-strong">Go on with the original work. Don&apos;t start the extra yet: no answer means no. You can report the work done once they answer.</p>
    </div>
  );
}

/** The household's access instructions, or when they open for whoever reads this. */
export function AccessNote({ home }: { home: crewDays.CrewDayHome }) {
  if (home.access_note) return <p className="flex gap-2.5 rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text"><KeyRound className="mt-0.5 h-4 w-4 flex-none text-app-warning" aria-hidden /><span className="min-w-0 whitespace-pre-wrap break-words">{home.access_note}</span></p>;
  if (!home.has_access_note) return null;
  // An older server doesn't say when, or for whom.
  if (home.gets_access === undefined) return <p className="flex items-center gap-2 text-sm leading-5 text-app-text-secondary"><KeyRound className="h-4 w-4 flex-none" aria-hidden />Access instructions added. They open with the address.</p>;
  if (!home.gets_access) return <p className="flex items-center gap-2 text-sm leading-5 text-app-text-secondary"><KeyRound className="h-4 w-4 flex-none" aria-hidden />Access instructions added. Only the people working the route see them.</p>;
  return home.access_opens_text ? <p className="flex items-center gap-2 text-sm leading-5 text-app-text-secondary"><KeyRound className="h-4 w-4 flex-none" aria-hidden />Access instructions: {home.access_opens_text.charAt(0).toLowerCase()}{home.access_opens_text.slice(1)}</p> : null;
}

/** When a closed address opens for whoever reads this; nothing where it won't. */
export function AddressOpens({ home }: { home: crewDays.CrewDayHome }) {
  const older = home.address_opens_text === undefined && ['reserved', 'ready', 'waiting'].includes(home.state.group) && home.price_cents !== null;
  const words = home.address ? null : home.address_opens_text ? `Address: ${home.address_opens_text.charAt(0).toLowerCase()}${home.address_opens_text.slice(1)}` : older ? 'The address opens to the people on the route at 5 PM the evening before.' : null;
  return words ? <p className="flex items-center gap-2 text-sm leading-5 text-app-text-secondary"><MapPin className="h-4 w-4 flex-none" aria-hidden />{words}</p> : null;
}

/** What went out with a press, as its form had it. */
interface Sent { text: string; cents: number | null; date: string }
const plain = (words: string | null | undefined) => (words ?? '').replace(/\s+/g, ' ').trim();
/** An offer that wasn't there before, with the very words that were sent from here. */
const ownOffer = (before: Home, now: Home, sent: Sent, kind: 'finish' | 'lower_price') => { const offer = now.problem?.offer; return offer && offer.id !== before.problem?.offer?.id && offer.kind === kind && plain(offer.note) === plain(sent.text) ? offer : null; };
/** A new line of the business in "What happened" that ends with the very words that were sent from here. */
const ownLine = (before: Home, now: Home, sent: Sent) => {
  const count = (home: Home) => (home.problem?.history ?? []).filter((line) => ['you', 'crew'].includes(line.who) && plain(line.text).endsWith(plain(sent.text))).length;
  return Boolean(plain(sent.text)) && count(now) > count(before);
};
const shortDate = (iso: string) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
/**
 * What shows, after a press without an answer, that this very press arrived. It is compared with what was sent from here: another member of the crew can offer, write or ask at the same time, and
 * then this draft stays.
 */
const ARRIVED: Partial<Record<string, (before: Home, now: Home, sent: Sent) => boolean>> = {
  finish: (before, now, sent) => Boolean(ownOffer(before, now, sent, 'finish')?.visit_text?.includes(`${shortDate(sent.date)},`)),
  lower_price: (before, now, sent) => ownOffer(before, now, sent, 'lower_price')?.total_cents === sent.cents,
  explain: ownLine, appeal: ownLine, returned: ownLine,
  ask_photo: (before, now, sent) => Boolean(now.asks?.some((one) => one.kind === 'photo' && one.by === 'crew' && plain(one.note) === plain(sent.text) && !before.asks?.some((was) => was.id === one.id))),
};
const OUTSIDE = "We're outside and can't get in. Can you open the gate or tell us how?";
export const DayPrices = createContext<crewDays.CrewDayPriceInput[]>([]);
const MINUTES = [10, 15, 30, 45, 60];
const today = (zone: string) => new Date().toLocaleDateString('en-CA', { timeZone: zone });

/** One home for its crew: what it needs, its private conversation, and every step of its visit. */
export default function HomePanel({ homeId, board, dayId, first = null, known = null, pilot = null, manager, onChanged, onReported, onClose }: { homeId: string; board: CrewScope; dayId: string; first?: Step; /** The home as the route shows it: enough to stop work before anything else has loaded. */ known?: crewDays.CrewDayHome | null; /** What the first paid days keep to. */ pilot?: crewDays.CrewDayPilot | null; /** For somebody who only works the route: whom they call. */ manager?: crewDays.CrewDayPhone | null; onChanged: () => void; onReported: () => void; onClose: () => void }) {
  const { ask, current, revoke, prompt } = useCrewAccess(board.revoke, board.current, board.offRoute);
  const prices = useContext(DayPrices);
  const calendar = useCalendarCheck(homeId);
  const [home, setHome, begin] = useShown<Home | null>(null);
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  /** Said to a screen reader after a tap that has no words of its own. */
  const [news, setNews] = useState('');
  // Counts the steps taken here: each can take away the button that was pressed.
  const [acted, setActed] = useState(0);
  /** The last message that asked for something not yet filled in. It goes, or changes, as that is filled. */
  const [asked, setAsked] = useState('');
  const [cents, setCents] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [eta, setEta] = useState(20);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [proofNote, setProofNote] = useState('');
  const [askMinutes, setAskMinutes] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [when, setWhen] = useState({ date: '', from: '09:00', to: '10:00' });
  const top = useRef<HTMLDivElement>(null);
  // What was typed or photographed for a step stays until it is sent: a stray tap beside the sheet loses nothing.
  const drafts = useRef(new Map<string, { text: string; cents: number | null; minutes: number | null; photos: PickedPhoto[]; when: typeof when }>());
  const typed = useRef<StopTyped>({});
  const agreeing = useRef<AgreeTyped>({});
  const heading = useRef<HTMLHeadingElement>(null);
  // Why it couldn't be read goes with the next reading that is answered; what a step here was refused for stays.
  const unread = useRef(false);
  // A photo recheck is a full, private home read too. Apply any newly redacted fields
  // immediately, without waiting for a second request that might never get through.
  const read = useCallback(async () => {
    const turn = begin();
    const { home: fresh } = await ask(() => crewDays.readHome(homeId)).catch((error) => {
      if (current() && turn.wanted()) {
        unread.current = true;
        setProblem(apiError(error).message);
      }
      throw error;
    });
    if (fresh?.id !== homeId || fresh.day?.id !== dayId) { revoke(); return; }
    if (!turn.show(fresh)) return;
    if (unread.current) { unread.current = false; setProblem(''); }
    return fresh;
  }, [homeId, dayId, begin, ask, revoke, current]);
  const load = useCallback(async () => {
    try { await read(); } catch { /* The newest read already explained the refusal. */ }
  }, [read]);
  useEffect(() => { drafts.current.clear(); setHome(null); setStep(first); setProblem(''); setPhotos([]); setText(first === 'cant_get_in' ? OUTSIDE : ''); load(); }, [load, first, setHome]);
  // Opened beside the list, it says which home it is; on a phone the sheet does.
  const shownId = home?.id;
  useEffect(() => { if (shownId && !first && window.matchMedia('(min-width: 1024px)').matches) heading.current?.focus({ preventScroll: true }); }, [shownId, first]);
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === 'visible' && !step && !busy) load(); }, 20_000); return () => clearInterval(timer); }, [load, step, busy]);

  // The home took its question about another day back, or it ended: its sheet goes, and what was said about it stands on the page.
  const askIsOver = (step === 'agree_date' || step === 'date_no') && Boolean(home) && !home?.asks?.some((ask) => ask.kind === 'date' && ask.state === 'open');
  useEffect(() => { if (askIsOver) setStep(null); }, [askIsOver]);

  // Focus left on the page itself goes to the home's name, not to the top.
  useEffect(() => { if (acted && (!document.activeElement || document.activeElement === document.body)) heading.current?.focus({ preventScroll: true }); }, [acted]);
  const run = async (key: string, call: () => Promise<{ home: Home }>, done?: string, then?: () => void) => {
    const before = home;
    const sent: Sent = { text, cents, date: when.date };
    if (busy) return;
    setBusy(key);
    setProblem('');
    setNews('');
    try {
      const { home: next } = await ask(call);
      if (next?.id !== homeId || next.day?.id !== dayId) { revoke(); return; }
      setHome(next);
      if (step) drafts.current.delete(step);
      typed.current = {};
      setStep(null);
      setActed((count) => count + 1);
      top.current?.scrollIntoView({ block: 'nearest' });
      if (done) toast.success(done); else setNews([next.state.label, next.state.line].filter(Boolean).join('. '));
      onChanged();
      if (key === 'done' && current()) onReported();
      then?.();
    } catch (error) {
      if (!current()) return;
      // Nothing went wrong: the new time is outside the hours this home agreed to, so it was asked first.
      if (apiError(error).code === 'HOME_ASKED') { toast.info(apiError(error).message, 8000); setStep(null); load(); onChanged(); setBusy(''); return; }
      if (key === 'quote' && (error as { data?: { field?: string } })?.data?.field === 'minutes') setAskMinutes(true);
      // No answer: the step closes only where the home as it stands now shows that this very press arrived. Otherwise it stays open with what was typed.
      const arrived = before && ARRIVED[key];
      if (arrived && noAnswer(error)) {
        const now = await read().catch(() => null);
        if (!current()) return;
        if (now) {
          if (arrived(before, now, sent)) {
            if (step) drafts.current.delete(step);
            setStep(null);
            setActed((count) => count + 1);
            if (done) toast.success(done);
          } else setProblem(apiError(error).message);
          onChanged();
          setBusy('');
          return;
        }
      }
      setProblem(key === 'stop' && !apiError(error).status ? "We couldn't confirm the stop. Stay stopped and try again." : apiError(error).message);
      if (['agree_date', 'date_no', 'new_time', 'finish'].includes(key) && apiError(error).code !== 'INVALID') {
        // The home and the day may both have changed, including after a lost reply.
        // While a fresh read is missing, don't put the old offer back on screen.
        if (step === 'finish') drafts.current.set(step, { text, cents, minutes, photos, when });
        if (key === 'agree_date' && home) agreeing.current = { ask: openDateAsk(home.asks)?.id, note: agreeing.current.note, picked: '' };
        setStep(null);
        setHome(null);
        onChanged();
        await load();
      } else if (['CHANGED', 'ASK_CLOSED', 'ALREADY_ASKED', 'NOT_ASKABLE', 'TIME_TAKEN', 'EXTRA_OPEN', 'OUTSIDE_WINDOW'].includes(String(apiError(error).code))) load();
    }
    setBusy('');
  };
  const stopping = home ?? (first === 'stop' ? known : null);
  // In both places below under one key: what is picked and typed stays when the home arrives.
  const stopSheet = (
    <BottomSheet key="stop" open={step === 'stop' && Boolean(stopping)} onClose={() => { setProblem(''); setStep(null); if (!home) onClose(); }} title="What's the problem?" tall overTable>
      {stopping && step === 'stop' && <StopForm home={stopping} manager={manager} typed={typed.current} busy={busy === 'stop'} problem={problem} onSend={(call, done) => void run('stop', call, done)} onDamage={home ? () => { setProblem(''); setStep('damage'); } : null}
        onStuck={home?.actions.some((a) => a.key === 'cant_get_in') ? () => { setProblem(''); setText(OUTSIDE); setStep('cant_get_in'); } : null} />}
    </BottomSheet>
  );
  if (!home) return <><div key="home" className="py-10 text-center text-sm text-app-text-secondary" role="status">{(!busy && step !== 'stop' && problem) || 'Opening this home…'}{!busy && step !== 'stop' && problem && <button type="button" className={`${secondaryButton} mx-auto mt-3 !w-auto`} onClick={() => { setProblem(''); load(); }}>Try again</button>}</div>{stopSheet}</>;

  const comeBack = home.problem?.return_days;
  const usual = boundBy(pilot);
  const needed = home.proof_needed ?? [];
  const proof = proofFor(needed, photos, labels);
  const missingProof = needed.some(({ key }) => !proof[key].length);
  const quoteMinutes = askMinutes || prices.some((one) => one.minutes != null);
  const minutesOfKind = home.minutes ?? (home.package ? prices.find((one) => one.package === home.package?.package)?.minutes : null) ?? null;
  const setProofPhotos = (next: PickedPhoto[], replaced?: string) => {
    setPhotos(next);
    setLabels((current) => Object.fromEntries(next.flatMap((photo, index) => {
      const key = current[photo.path] ?? (replaced && photos[index]?.path === replaced ? current[replaced] : undefined);
      return key ? [[photo.path, key]] : [];
    })));
  };
  /** What the server says of a day to come back. */
  const returnOn = (date: string) => comeBack?.dates?.find((one) => one.date === date);
  /** Another day or hour: what was refused about the last one isn't about this one. */
  const pick = (next: typeof when) => { setProblem(''); setWhen(next); };
  const close = () => { if (step) drafts.current.set(step, { text, cents, minutes, photos, when }); setProblem(''); setStep(null); };
  const open = (next: Step) => {
    setProblem('');
    const kept = next ? drafts.current.get(next) : undefined;
    if (kept) { setText(kept.text); setCents(kept.cents); setMinutes(kept.minutes); setPhotos(kept.photos); setWhen(next === 'finish' && comeBack && kept.when.date < comeBack.first ? { ...kept.when, date: firstReturnDay(comeBack) } : kept.when); setStep(next); return; }
    setText(next === 'quote' ? home.scope || home.included.join('. ') : next === 'cant_get_in' ? OUTSIDE : '');
    setCents(next === 'quote' ? home.price_cents : null);
    setPhotos([]);
    setMinutes(next === 'quote' && quoteMinutes ? minutesOfKind : null);
    if (next === 'extra' && home.extra_note) { setText(home.extra_note.description); setMinutes(home.extra_note.minutes); setPhotos(home.extra_note.photos ?? []); }
    if (next === 'finish') setWhen(comeBack?.window_start && comeBack.window_end ? { date: firstReturnDay(comeBack), from: returnOn(firstReturnDay(comeBack))?.window_start ?? comeBack.window_start, to: returnOn(firstReturnDay(comeBack))?.window_end ?? comeBack.window_end } : { date: today(home.day.timezone), from: home.day.window_start, to: home.day.window_end });
    setStep(next);
  };
  const doing: Record<string, () => void> = {
    ask_photo: () => open('ask_photo'), ask_address: () => void run('ask_address', () => crewDays.askHome(home.id, { kind: 'address' }), 'Asked. They decide.'),
    quote: () => open('quote'), decline: () => open('decline'), release: () => open('release'), extra: () => open('extra'), extra_note: () => open('extra_note'), new_time: () => open('new_time'), on_the_way: () => open('on_the_way'), cant_get_in: () => open('cant_get_in'), done: () => open('done'),
    start: () => void prompt(() => sureToStart(home)).then((yes) => { if (yes) void run('start', () => crewDays.startWork(home.id)); }),
    here: () => void run('here', () => crewDays.weAreHere(home.id), 'They know you are outside.'),
    skip: () => void run('skip', () => crewDays.skipHome(home.id), "Skipped for now. It waits at the end of today's route.", onClose),
    access_restored: () => void run('access_restored', () => crewDays.accessRestored(home.id), 'Good. Send a new arrival time before you go back.'),
    stop: () => open('stop'), stop_report: () => open('stop_report'),
    resume: () => void prompt(() => confirmStore.open({ title: 'Go on with the work here?', description: 'The household hears that work goes on, and the price is as agreed again.', confirmLabel: 'Go on', variant: 'primary' })).then((yes) => { if (yes) void run('resume', () => crewDays.resumeWork(home.id), 'Work goes on here.'); }),
    withdraw_extra: () => void prompt(() => confirmStore.open({ title: 'Take back the extra work?', description: 'The household sees that you took it back. You can ask again later.', confirmLabel: 'Take it back' })).then((yes) => { if (yes) void run('withdraw_extra', () => crewDays.withdrawExtra(home.id)); }),
  };
  // Support cleared an urgent stop: going on is the next step, before anything about what was done.
  const cleared = Boolean(home.stop?.urgent && home.stop.cleared);
  const actions = home.actions.filter((a) => doing[a.key] && !(pilot?.on && !pilot.extras && a.key === 'extra')).map((a) => (cleared && ['resume', 'stop_report'].includes(a.key) ? { ...a, style: a.key === 'resume' ? 'primary' as const : 'secondary' as const } : a));
  // One next step is large; what else can be done waits below, under what it is for.
  const STEPS = ['on_the_way', 'start', 'done', 'access_restored', 'stop_report'];
  if (cleared) STEPS.push('resume');
  const next = actions.filter((a) => a.style === 'primary' || STEPS.includes(a.key)).sort((a, b) => Number(b.style === 'primary') - Number(a.style === 'primary'));
  const stuck = actions.find((a) => a.key === 'cant_get_in' && a.style === 'secondary');
  const halt = actions.find((a) => a.key === 'stop');
  const [eased, changes] = [actions.filter((a) => a.style === 'secondary' && a !== stuck && !next.includes(a)), actions.filter((a) => a.style === 'quiet' && a !== halt && !next.includes(a))];
  const visiting = actions.some((a) => STEPS.includes(a.key));
  const button = (a: crewDays.CrewDayAction) => <button key={a.key} type="button" disabled={Boolean(busy) || (a.key === 'done' && Boolean(home.extra || home.extra_waiting))} onClick={doing[a.key]} className={a.style === 'primary' ? crewButton : a.style === 'secondary' ? secondaryButton : `${quietButton} w-full`}><Busy on={busy === a.key}>{a.label}</Busy></button>;
  const can = home.problem?.can;
  // A home that has reserved asks for another day; its visit stays until both said yes.
  const dateAsk = openDateAsk(home.asks);
  // What a lower price starts from: what they pay after anything that already went back, where the server says it.
  const paysNow = typeof home.pays_now_cents === 'number';
  const most = home.pays_now_cents ?? home.price_cents ?? 0;
  // A day to finish can be offered once the work was reported, and not before.
  const mayFinish = can?.finish ?? ['done', 'paid', 'payment_failed'].includes(home.status);
  const replaces = home.problem?.offer?.status === 'open';
  const waiting = home.problem?.offer?.status === 'checking';
  /** Not one of the usual times: somebody at Pantopus says first that they are there. */
  const back = returnOn(when.date);
  const checked = Boolean(step === 'finish' && back && (!back.at_once || when.from < back.window_start || when.to > back.window_end));
  // Pantopus keeps it back, so it isn't inside what the crew keeps.
  const taxWithheld = home.fee?.tax_withheld_cents ?? 0;
  const taxInside = home.fee?.tax_inside ?? (home.day.tax_included && taxWithheld <= 0);
  const feeNote = home.fee ? null : home.fee_note || null;
  // No extra work can be proposed now: the sentence stands in place of the form. What somebody had begun stays below it, without the button to send it.
  const noExtra = step === 'extra' ? home.extra_not_now_text || null : null;
  const begun = Boolean(text.trim() || cents || minutes || photos.length);
  const words = (label: string, hint: string | undefined, placeholder = '') => <Field label={label} hint={hint}>{(p) => <TextArea {...p} maxLength={500} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />}</Field>;
  /** `missing`: what has to be there first, said when it is pressed without it. */
  const submit = (label: string, key: string, call: () => Promise<{ home: Home }>, missing: string | false = false, done?: string) => <><Problem>{problem && problem === asked ? missing || '' : problem}</Problem><button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => { setAsked(missing || ''); if (missing) setProblem(missing); else void run(key, call, done); }}><Busy on={busy === key}>{label}</Busy></button></>;
  const takeOut: TakeOut | null = home.id === homeId && home.photo_out ? {
    id: home.id, out: home.photo_out, read, reload: load,
    take: async (path, instead) => {
      const result = await ask(async () => {
        try { return await crewDays.takeOutPhoto(home.id, path, instead); }
        catch (error) {
          // The server names this missing photo separately from loss of access to the visit.
          if (apiError(error).status === 404 && apiError(error).code === 'PHOTO_NOT_IN_REPORT') return null;
          throw error;
        }
      });
      return () => {
        if (!current()) return;
        if (!result) { setHome(null); void load(); return; }
        const next = result.home;
        if (next?.id !== homeId || next.day?.id !== dayId) { revoke(); return; }
        setHome(next); onChanged(); toast.success('Photo taken out of the report.');
      };
    },
    swap: { send: (file, purpose) => ask(() => crewDays.uploadWorkPhoto(home.id, file, purpose)), forget: (path) => ask(() => crewDays.leaveOutWorkPhoto(home.id, path)) },
  } : null;
  const titles: Record<NonNullable<Step>, string> = { agree_date: 'Agree to another day', date_no: 'Keep the visit as it is?', ask_photo: 'Ask for one more photo', quote: `Quote ${home.label}`, decline: `Can't take ${home.label}?`, release: `Release ${home.label}?`, extra: 'Propose extra work', new_time: 'Offer another time', on_the_way: 'On our way', cant_get_in: "Can't get in", done: 'Report the work done', extra_note: 'Something extra?', finish: 'Offer to finish it', lower_price: 'Offer a lower price', explain: 'Explain with photos', returned: 'You came back and finished', appeal: 'Ask for a second look', stop: "What's the problem?", stop_report: 'What was done', damage: 'Damage that was already here' };

  return (
    <><div key="home" className="space-y-4">
      <div ref={top} className="flex scroll-mt-20 items-start justify-between gap-3"><div className="min-w-0"><h2 ref={heading} tabIndex={-1} className="text-xl font-bold leading-7 text-app-text outline-none">{home.address?.line ?? home.label}</h2>
        <p className="text-sm leading-5 text-app-text-secondary">{[home.address ? home.label : null, home.details, home.visit_text].filter(Boolean).join(', ')}</p>{home.moved_text && home.moved_text !== home.state.label && <p className="text-sm leading-5 text-app-text-strong">{home.moved_text}</p>}</div><Chip tone={home.state.tone}>{home.state.label}</Chip></div>
      {home.state.line && <p className="text-sm leading-5 text-app-text-strong">{home.state.line}</p>}
      {home.started_text && !home.photos.length && <p className="text-sm leading-5 text-app-text-secondary">{home.started_text}</p>}
      {home.report_by_text && <p role="status" className={`rounded-xl p-3 text-sm font-medium leading-5 text-app-text ${home.report_late ? 'bg-app-warning-bg' : 'bg-app-surface-sunken'}`}>{home.report_by_text}</p>}
      <AddressOpens home={home} />
      <AccessNote home={home} />
      {home.address && !home.address_opens_at && home.address_shared && <p className="text-sm leading-5 text-app-text-secondary">They shared their address so you can work out a price. It closes when you&apos;ve agreed.</p>}
      {!step && <Problem>{problem}</Problem>}
      {home.time_text && !home.stop && <p role="status" className="rounded-xl bg-app-warning-bg p-3 text-sm font-medium leading-5 text-app-text">{home.time_text}</p>}
      {home.stop && <Stopped stop={home.stop} />}
      {home.stop && !home.stop.cleared && <ManagerCall phone={manager} />}
      <ExtraPending home={home} onOver={load} />
      {home.package && <PackageWork key={JSON.stringify([home.id, home.package])} scope={home.package} homeId={home.id} board={{ current, revoke, offRoute: board.offRoute }} busy={Boolean(busy)}
        propose={actions.some((action) => action.key === 'extra') ? (more, time) => {
          open('extra');
          setCents(more);
          setMinutes(time && time >= 5 && time <= 240 ? time : null);
        } : undefined} />}
      {next.length > 0 && <div className="space-y-2.5">{next[0].key === 'on_the_way' && <EtaPicker value={eta} onChange={setEta} />}
        {next.map((a) => (a.key === 'on_the_way' && a.style === 'primary' ? <button key={a.key} type="button" disabled={Boolean(busy)} onClick={() => void run('on_the_way', () => sayOnTheWay(home.id, eta), 'They know when to expect you.')} className={crewButton}><Busy on={busy === 'on_the_way'}>{a.label}</Busy></button> : button(a)))}</div>}
      {(home.address || stuck) && <div className="flex flex-wrap gap-2.5">{home.address && <MapsButton place={mapsPlaceOf(home.address)} className={`${secondaryButton} !w-auto flex-1`}><Navigation className="h-4 w-4 flex-none" aria-hidden />Directions</MapsButton>}{stuck && <button type="button" className={`${secondaryButton} !w-auto flex-1`} disabled={Boolean(busy)} onClick={doing.cant_get_in}><Lock className="h-4 w-4 flex-none" aria-hidden />{stuck.label}</button>}</div>}
      {halt && <button type="button" className={`${secondaryButton} !border-app-error !text-app-error`} disabled={Boolean(busy)} onClick={doing.stop}><OctagonX className="h-4 w-4 flex-none" aria-hidden />{halt.label}</button>}
      {home.stop && !(home.stop.urgent && !home.stop.cleared) && (can?.lower_price || (can?.finish && home.stop.report)) && <Card title={home.problem?.offer ? 'Another way to settle it' : 'Settle this home'}><div className="space-y-2.5">
        <p className="text-sm leading-5 text-app-text-secondary">Offer a price for what was done, or a day to finish. The household decides.</p>
        {can.lower_price && <button type="button" className={home.problem?.offer || !home.stop.report ? secondaryButton : crewButton} onClick={() => open('lower_price')}>Offer a price for what was done</button>}
        {can.finish && home.stop.report && <button type="button" className={secondaryButton} onClick={() => open('finish')}>Offer to finish another day</button>}</div></Card>}
      {home.existing_damage && <Card title="Damage that was already here"><div className="space-y-3"><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{home.existing_damage.note}</p><Photos photos={home.existing_damage.photos} label="Photo of the damage" /></div></Card>}
      {home.extra_last && !home.extra && !home.extra_waiting && visiting && <ExtraEnded last={home.extra_last} />}
      {home.extra_note && (
        <Card title={home.extra_note.by_name ? `What ${home.extra_note.by_name} found` : 'Extra work found'}><div className="space-y-3"><p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{home.extra_note.description}{home.extra_note.minutes ? `, about ${home.extra_note.minutes} minutes` : ''}</p><Photos photos={home.extra_note.photos ?? []} label="Photo of the extra work" />
          <p className="text-sm leading-5 text-app-text-secondary">{pilot?.on && !pilot.extras ? "Only your team sees this. Paid extra work isn't open yet: finish what was agreed, or offer another visit." : actions.some((a) => a.key === 'extra') ? 'Only your team sees this. Set a price, and the household decides.' : 'Your manager sets a price and asks the household.'}</p></div></Card>
      )}
      {home.problem && (
        <>
          {waiting && <Card title="Your offer"><div className="space-y-3"><StateCard tone="info" title="Pantopus is looking for somebody on duty" body="It is outside the usual hours. The household hasn't been asked yet." /><OfferBody problem={home.problem} side="crew" /></div></Card>}
          {home.problem.offer?.status === 'no_cover' && <Card title="Your offer"><div className="space-y-3"><StateCard tone="warn" title="Nobody at Pantopus is on duty then" body={home.problem.offer.cover_note ?? 'Offer another day, and the household is asked.'} /><OfferBody problem={home.problem} side="crew" /></div></Card>}
          {home.problem.offer?.status === 'open' && home.problem.return?.status !== 'reported' && <Card title="Your offer"><OfferBody problem={home.problem} side="crew" /></Card>}
          {home.problem.return && <Card title={home.problem.return.status === 'booked' ? 'You come back' : 'Your return visit'}><p className="text-[0.9375rem] font-semibold leading-6 text-app-text">{home.problem.return.visit_text}</p>{home.problem.return.unsure_text && <p className="mt-1 text-sm font-medium leading-5 text-app-text">{home.problem.return.unsure_text}</p>}{home.problem.return.status === 'reported' && <div className="mt-2"><OfferBody problem={home.problem} side="crew" takeOut={takeOut} /></div>}{can?.finish_done && <button type="button" className={`${crewButton} mt-3`} onClick={() => open('returned')}>Add photos and report it finished</button>}</Card>}
          {can?.propose && !home.stop && <Card title={home.problem.offer ? 'Another answer' : 'Your answer'}><div className="space-y-2.5">
            {mayFinish && <button type="button" className={home.problem.offer ? secondaryButton : crewButton} onClick={() => open('finish')}>Offer to finish it</button>}
            {can.lower_price && <button type="button" className={secondaryButton} onClick={() => open('lower_price')}>Offer a lower price</button>}
            <button type="button" className={secondaryButton} onClick={() => open('explain')}>Explain with photos</button></div></Card>}
          {(!home.stop || home.problem.note) && <CaseReport title={home.problem.note ? 'What they reported' : 'Being looked at'} problem={home.problem} photos={home.problem_photos}>
            {home.problem.money_text && home.sees_money !== false && <p className="mt-3 text-sm font-medium leading-5 text-app-text">{home.problem.money_text}</p>}
            {can ? can.appeal && <button type="button" className={`${secondaryButton} mt-3`} onClick={() => open('appeal')}>I don&apos;t agree with this decision</button> : <p className="mt-3 text-sm leading-5 text-app-text-secondary">Pantopus support has this. Message the household if you can put it right.</p>}
          </CaseReport>}
          {home.problem.history && home.problem.history.length > 0 && <Card title="What happened"><CaseHistory history={home.problem.history} /></Card>}
        </>
      )}
      {dateAsk && (dateAsk.state === 'open' ? (
        <Card title={dateAsk.title}><div className="space-y-3">
          <NamedDays ask={dateAsk} />
          {dateAsk.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{dateAsk.note}”</p>}
          <p className="text-sm leading-5 text-app-text-strong">{dateAsk.text}</p>
          {dateAsk.ends_text && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{dateAsk.ends_text}</p>}
          {dateAsk.actions.length > 0 && <div className="space-y-2.5">{dateAsk.actions.map((action) => <button key={action.key} type="button" className={action.style === 'primary' ? crewButton : secondaryButton} disabled={Boolean(busy)} onClick={() => open(action.key === 'agree_date' ? 'agree_date' : 'date_no')}>{action.label}</button>)}</div>}
        </div></Card>
      ) : <StateCard tone="info" title={dateAsk.title} body={dateAsk.text} deadline={dateAsk.ends_text} />)}
      {(home.asks ?? []).filter((ask) => ask.state === 'open' && ask.by === 'crew').map((ask) => (
        <StateCard key={ask.id} tone="info" title={ask.title} body={[ask.note ? `“${ask.note}”` : null, ask.text].filter(Boolean).join(' ')} deadline={ask.ends_text}>
          {ask.actions.map((action) => <button key={action.key} type="button" className={`${quietButton} -ml-3`} disabled={Boolean(busy)} onClick={() => void run(`ask_${action.key}`, () => crewDays.endAsk(home.id, ask.id), 'Taken back.')}><Busy on={busy === `ask_${action.key}`}>{action.label}</Busy></button>)}
        </StateCard>
      ))}
      <AskEnded asks={home.asks} />
      {(home.note || home.request_photos.length > 0) && <Card title="What they told you"><div className="space-y-3">{home.note && <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{home.note}</p>}<Photos photos={home.request_photos} label="Photo from the household" /></div></Card>}
      {eased.length > 0 && <Card title={visiting ? 'If something\'s off' : 'What you can do'}><div className="space-y-2.5">{eased.map(button)}</div></Card>}
      {!['ended', 'waitlist'].includes(home.state.group) && (home.included.length > 0 || home.scope) && <Card title={visiting ? 'Do here' : 'What it includes'}><DoHere home={home} included={home.included} /></Card>}
      {home.photos.length > 0 && <ProofLabels report={home} />}
      {home.price_cents !== null && home.state.group !== 'ended' && <Card title="Price"><Rows rows={[{ label: <>Home pays{home.day.tax_included && <span className="block text-[0.8125rem]">Tax included</span>}</>, value: dollars(home.price_cents) },
        ...(home.extras ?? []).filter((one) => one.amount_cents !== null).map((one) => ({ label: <>{one.state === 'released' ? '' : 'Of that, '}{one.label}<span className="block text-[0.8125rem]">{one.state_text}</span></>, value: dollars(one.amount_cents ?? 0) })),
        ...(home.refunded_cents && typeof home.pays_now_cents === 'number' ? [{ label: 'Went back to them', value: `−${dollars(home.refunded_cents)}` }, { label: 'They pay now', value: dollars(home.pays_now_cents) }] : []), ...(home.fee ? [{ label: 'Pantopus fee', value: `−${dollars(home.fee.commission_cents ?? home.fee.fee_cents - home.fee.card_fee_cents)}` }, ...(home.fee.card_fee_cents > 0 ? [{ label: 'Card fee', value: `−${dollars(home.fee.card_fee_cents)}` }] : []), ...(taxWithheld > 0 ? [{ label: TAX_WITHHELD, value: `−${dollars(taxWithheld)}` }] : [])] : []), ...(feeNote ? [{ label: 'You keep', value: feeNote }] : home.net_cents !== null ? [{ label: <>You keep{home.fee && <span className="block text-[0.8125rem] font-normal leading-5">{home.fee.text}</span>}{taxInside && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">Sales tax is still inside.{home.tax_note ? ` ${home.tax_note}` : ''}</span>}</>, value: dollars(home.net_cents), strong: true }] : [])]} /></Card>}
      {home.photos.length > 0 && <Card title="Your report"><div className="space-y-3"><SentPhotos photos={home.photos} label="Photo of the finished work" takeOut={takeOut} /><p className="text-sm leading-5 text-app-text-strong">{home.summary}</p></div></Card>}
      <Card title={`Messages with ${home.label}`}><Thread items={home.thread} side="crew" other="the household" canWrite={home.can_message} onSend={async (words2) => { const next = await ask(() => crewDays.messageHome(home.id, words2)); if (next.home?.id !== homeId || next.home.day?.id !== dayId) { revoke(); return; } setHome(next.home); onChanged(); }} /></Card>
      {changes.length > 0 && <div className="space-y-1">{changes.map(button)}</div>}
      <button type="button" className={`${quietButton} w-full lg:hidden`} onClick={onClose}>Close</button>

      <BottomSheet open={step !== null && step !== 'stop'} onClose={close} title={step ? titles[step] : undefined} tall={['stop_report', 'damage', 'done', 'new_time', 'extra', 'extra_note', 'finish', 'lower_price'].includes(step ?? '')} overTable>
        {step === 'new_time' ? <DatesForm min={1} hint={usual ? `For now, visits are ${usual.days_text}, ${usual.hours_text}.` : null} start={home.day.window_start} end={home.day.window_end} note="" submitLabel="Send these times" busy={busy === 'new_time'} problem={problem} onSubmit={(data) => void run('new_time', () => calendar.check((checked) => crewDays.offerTime(home.id, { ...data, ...checked })), 'Sent. They pick one or cancel free.')} /> : (
          <div className="space-y-4 pb-4">
            {step === 'quote' && <><Field label="Total, tax included">{(p) => <DollarInput {...p} autoFocus cents={cents} parse={parseDollars} onCents={setCents} />}</Field>
              {quoteMinutes && <Field label="Minutes for this home, including travel (optional)" hint="Only you see this.">{(p) => <TextInput {...p} type="number" min={10} max={600} inputMode="numeric" value={minutes ?? ''} onChange={(e) => setMinutes(e.target.value ? Number(e.target.value) : null)} />}</Field>}
              {words('What it includes', 'They approve exactly this price and scope. It stands even if you change it later in a message.')}{submit(cents ? `Send quote for ${dollars(cents)}` : 'Send quote', 'quote', () => crewDays.quoteHome(home.id, cents ?? 0, text.trim(), quoteMinutes ? minutes ?? undefined : undefined), !cents ? 'Enter the total.' : !text.trim() && 'Say what the price includes.', 'Private quote sent.')}</>}
            {step === 'agree_date' && dateAsk && <AgreeToDay ask={dateAsk} typed={agreeing.current} onEdit={() => setProblem('')} busy={busy === 'agree_date'} problem={problem} onAgree={(to) => void run('agree_date', () => calendar.check((checked) => crewDays.answerDateAsk(home.id, { id: dateAsk.id, ...to, ...checked })))} />}
            {step === 'date_no' && dateAsk && <><p className="text-sm leading-5 text-app-text-strong">They hear that you can&apos;t come another day. The visit stays as it is, and they can still cancel free.</p>{words('A short note (optional)', undefined, "We're only on your street that day.")}{submit('Tell them', 'date_no', () => crewDays.answerDateAsk(home.id, { id: dateAsk.id, no: true, ...(text.trim() ? { note: text.trim() } : {}) }), false, 'They know. The visit stays.')}</>}
            {step === 'ask_photo' && <>{words('What should it show?', 'They read this. Never ask anyone to climb.', 'Could you send the front gutter? From the ground is fine.')}{submit('Ask for a photo', 'ask_photo', () => crewDays.askHome(home.id, { kind: 'photo', note: text.trim() }), !text.trim() && 'Say what the photo should show.', 'Asked. You can still send a quote without it.')}</>}
            {step === 'decline' && <>{words('A short note (optional)', undefined, "We don't do three-story homes.")}{submit('Tell them', 'decline', () => crewDays.declineHome(home.id, text.trim()))}</>}
            {step === 'release' && <><p className="text-sm leading-5 text-app-text-strong">It&apos;s free for them. Any hold still on their card is let go, and the spot opens for the next home. Other prices stay the same.</p>{words('A short note (optional)', undefined)}{submit('Release at no charge', 'release', () => crewDays.releaseHome(home.id, text.trim()))}</>}
            {noExtra && <p role="status" className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{noExtra}</p>}
            {((step === 'extra' && (!noExtra || begun)) || step === 'extra_note') && <>
              <Field label="Photo of what you found">{() => <PhotoPicker label="Add photos" max={4} photos={photos} onPhotos={setPhotos} send={(file) => ask(() => crewDays.uploadWorkPhoto(home.id, file, 'extra'))} forget={(path) => ask(() => crewDays.leaveOutWorkPhoto(home.id, path))} />}</Field>
              {words('What is it?', step === 'extra_note' ? 'Only your team sees this.' : undefined, 'Flush the detached garage downspout')}
              <fieldset><legend className="mb-1.5 text-sm font-semibold text-app-text">Extra time</legend><div className="flex flex-wrap gap-2">{(minutes && !MINUTES.includes(minutes) ? [...MINUTES, minutes].sort((a, b) => a - b) : MINUTES).map((n) => <label key={n} className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-app-business ${minutes === n ? 'border-app-business bg-app-business-bg text-app-business' : 'border-app-border-strong bg-app-surface text-app-text'}`}><input type="radio" name="crew-day-extra-minutes" className="sr-only" checked={minutes === n} onChange={() => setMinutes(n)} />{n} min</label>)}</div></fieldset>
              {step === 'extra' ? <>
                <Field label="Added price, tax included">{(p) => <DollarInput {...p} cents={cents} parse={parseDollars} onCents={setCents} />}</Field>
                <Rows rows={[{ label: 'Agreed total', value: dollars(home.price_cents ?? 0) }, { label: 'Added', value: cents ? `+${dollars(cents)}` : '' }, { label: 'New total', value: dollars((home.price_cents ?? 0) + (cents ?? 0)), strong: true }]} />
                {!noExtra && <><p className="text-sm leading-5 text-app-text-secondary">Their first hold stays. Only the added price is held, once they say yes. They have up to 10 minutes; no answer means no.</p>
                {submit(cents ? `Ask for ${dollars(cents)} more` : 'Send for approval', 'extra', () => crewDays.proposeExtra(home.id, { description: text.trim(), amount_cents: cents ?? 0, ...(minutes ? { minutes } : {}), ...(photos.length ? { photo_paths: photos.map((p) => p.path) } : {}) }), !text.trim() ? 'Say what the extra work is.' : !minutes ? 'Pick how long it takes.' : !cents && 'Enter the added price.', 'Sent. The original agreement stands until they approve.')}</>}</>
                : <><p className="text-sm leading-5 text-app-text-secondary">Your manager checks the time and sends a price. Don&apos;t start it until the household says yes.</p>
                  {submit('Send to my manager', 'extra_note', () => crewDays.noteExtra(home.id, { description: text.trim(), ...(minutes ? { minutes } : {}), ...(photos.length ? { photo_paths: photos.map((p) => p.path) } : {}) }), !text.trim() && 'Say what you found.', 'Your manager has it.')}</>}</>}
            {(replaces || waiting) && (step === 'finish' || step === 'lower_price') && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{replaces ? 'The household is still deciding on an offer from your business.' : 'Pantopus is still looking at your other time.'} Sending this one replaces it.</p>}
            {step === 'finish' && <>
              <Field label="Day" hint={comeBack?.text ?? undefined}>{(p) => <TextInput {...p} type="date" min={comeBack?.first ?? today(home.day.timezone)} max={comeBack?.until} value={when.date} onChange={(e) => { const [was, next] = [returnOn(when.date), returnOn(e.target.value)]; const own = was && (when.from !== was.window_start || when.to !== was.window_end); pick({ ...when, date: e.target.value, ...(next && !own ? { from: next.window_start, to: next.window_end } : {}) }); }} />}</Field>
              <div className="grid grid-cols-2 gap-4"><Field label="From">{(p) => <TextInput {...p} type="time" step={900} value={when.from} onChange={(e) => pick({ ...when, from: e.target.value })} />}</Field><Field label="Until">{(p) => <TextInput {...p} type="time" step={900} value={when.to} onChange={(e) => pick({ ...when, to: e.target.value })} />}</Field></div>
              {checked && <p role="status" className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">This is outside the usual hours. Pantopus looks for somebody on duty first, and only then asks the household.</p>}
              {words('Note to the household', 'No extra pay. They say yes first, and look again after.')}
              {submit(replaces || waiting ? 'Replace the offer' : 'Send this offer', 'finish', () => crewDays.answerHomeProblem(home.id, { kind: 'finish', date: when.date, window_start: when.from, window_end: when.to, note: text.trim() }), !when.date ? 'Pick the day.' : !when.from || !when.to || when.to <= when.from ? 'Give the hours you come between.' : !text.trim() && 'Write a note to the household.', checked ? "Sent to Pantopus. We'll tell you either way." : 'Sent. They decide.')}</>}
            {step === 'lower_price' && <>
              <Field label="What they'd pay in all, tax included" hint={`From $0 to ${dollars(most)}. $0 takes the whole price off.`}>{(p) => <DollarInput {...p} autoFocus cents={cents} parse={(typed) => (/^\s*\$?0+(\.0{0,2})?\s*$/.test(typed) ? 0 : parseDollars(typed))} onCents={setCents} />}</Field>
              {cents !== null && cents <= most && <Rows rows={[{ label: paysNow ? 'They pay now' : 'Agreed total', value: dollars(most) }, { label: "They'd pay", value: dollars(cents), strong: true }, ...(home.status === 'paid' && !paysNow ? [] : [{ label: home.status === 'paid' ? 'Back to them' : 'Taken off', value: dollars(most - cents) }])]} />}
              {home.status === 'paid' && !paysNow && cents !== null && <p className="text-sm leading-5 text-app-text-secondary">They get the difference back. What they already got back counts toward it.</p>}
              {words('Note to the household', 'They must agree before anything is charged.')}
              {submit(replaces || waiting ? 'Replace the offer' : cents === null || cents > most ? 'Send this offer' : home.status === 'paid' ? `Offer ${dollars(cents)} in all` : `Offer ${dollars(cents)}, take ${dollars(most - cents)} off`, 'lower_price', () => crewDays.answerHomeProblem(home.id, { kind: 'lower_price', total_cents: cents ?? 0, note: text.trim() }), cents === null ? 'Enter what they would pay.' : home.stop && cents >= most ? `The work wasn't finished, so it has to be less than ${dollars(most)}.` : cents > most ? `It can't be more than ${dollars(most)}.` : !text.trim() && 'Write a note to the household.', 'Sent. They decide.')}</>}
            {step === 'stop_report' && <StopReportForm home={home} typed={typed.current} busy={busy === 'stop_report'} problem={problem} onSend={(call, done) => void run('stop_report', call, done)} />}
            {step === 'damage' && <DamageForm home={home} busy={busy === 'damage'} problem={problem} onSend={(call, done) => void run('damage', call, done)} />}
            {step === 'explain' && <><Field label="Photos">{() => <PhotoPicker label="Add photos" max={4} photos={photos} onPhotos={setPhotos} send={(file) => ask(() => crewDays.uploadWorkPhoto(home.id, file, 'answer'))} forget={(path) => ask(() => crewDays.leaveOutWorkPhoto(home.id, path))} />}</Field>{words('What should they know?', 'The household and Pantopus support see this.')}{submit('Send photos and note', 'explain', () => crewDays.answerHomeProblem(home.id, { kind: 'explain', note: text.trim(), ...(photos.length ? { photo_paths: photos.map((p) => p.path) } : {}) }), !text.trim() && 'Write what they should know.', 'Sent to the household and Pantopus.')}</>}
            {step === 'returned' && <><Field label="Photos of what you finished">{() => <PhotoPicker label="Add photos" max={8} photos={photos} onPhotos={setPhotos} send={(file) => ask(() => crewDays.uploadWorkPhoto(home.id, file, 'answer'))} forget={(path) => ask(() => crewDays.leaveOutWorkPhoto(home.id, path))} />}</Field>{words('What you did', 'They look again and say if it is right now.')}{submit('Report it finished', 'returned', () => crewDays.returnDone(home.id, text.trim(), photos.map((p) => p.path)), !photos.length ? 'Add at least one photo.' : !text.trim() && 'Write what you did.', 'Sent. They look again.')}</>}
            {step === 'appeal' && <>{words('What should be looked at again?', 'Somebody at Pantopus reads both sides again. You can ask once.')}{submit('Send', 'appeal', () => crewDays.appealHomeProblem(home.id, text.trim()), !text.trim() && 'Write what should be looked at again.', 'We have it.')}</>}
            {step === 'on_the_way' && <><EtaPicker value={eta} onChange={setEta} />
              {submit('Tell this home', 'on_the_way', () => sayOnTheWay(home.id, eta), false, 'They know when to expect you.')}</>}
            {step === 'cant_get_in' && <>{words('Message', 'Only this household gets it. If it stays blocked, offer another time. Never report unfinished work as done.')}{submit('Ask the household', 'cant_get_in', () => crewDays.cantGetIn(home.id, text.trim()), false, 'Sent. We asked the household.')}</>}
            {step === 'done' && <><Field label="Photos of the finished work">{() => <PhotoPicker label="Add photos" max={8} photos={photos} onPhotos={setProofPhotos} onBusy={setUploading} disabled={Boolean(busy)} send={(file) => ask(() => crewDays.uploadWorkPhoto(home.id, file))} forget={(path) => ask(() => crewDays.leaveOutWorkPhoto(home.id, path))} />}</Field>
              {needed.length > 0 && <NameProof needed={needed} photos={photos} labels={labels} onLabel={(path, key) => setLabels((previous) => ({ ...previous, [path]: key }))} note={proofNote} onNote={setProofNote} disabled={Boolean(busy) || uploading} />}
              {words('What you did here', home.report_late ? "They see this and the photos. It came late, so nothing is charged until they say it looks good or Pantopus accepts it." : 'They see this and the photos, and have 24 hours to look before the charge.', 'Gutters cleared, downspouts flushed, debris hauled away. Back left downspout was packed.')}
              <fieldset disabled={uploading}>{submit('Report done', 'done', () => crewDays.reportDone(home.id, photos.map((p) => p.path), text.trim(),
                needed.length ? { proof, ...(missingProof && proofNote.trim() ? { proof_note: proofNote.trim() } : {}) } : undefined), !photos.length ? 'Add at least one photo.' : !text.trim() && 'Write what you did here.', home.report_late ? 'Sent. Pantopus looks at it before anyone is charged.' : 'Reported. The household has 24 hours to look.')}</fieldset></>}
          </div>
        )}
      </BottomSheet>
      {calendar.prompt}
    </div><p role="status" className="sr-only">{news}</p>{stopSheet}</>
  );
}
