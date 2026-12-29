'use client';

import { useCallback, useEffect, useState } from 'react';
import { Lock, MapPin, Navigation } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import MapsButton from '@/components/map/MapsMenu';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import PhotoPicker, { type PickedPhoto } from '../PhotoPicker';
import Thread from '../Thread';
import { Busy, Card, Chip, DollarInput, Field, Photos, Problem, Rows, TextArea, crewButton, dollars, quietButton, secondaryButton } from '../parts';
import DatesForm from './DatesForm';

type Home = crewDays.CrewDayHomePage;
export type Step = 'quote' | 'decline' | 'release' | 'extra' | 'new_time' | 'on_the_way' | 'cant_get_in' | 'done' | null;

export const mapsPlaceOf = (address: NonNullable<crewDays.CrewDayHome['address']>) => ({ words: [address.line, address.city, address.state, address.zip].filter(Boolean).join(', ') });

/** Tells one home when to expect the crew: from then, for half an hour. */
export const sayOnTheWay = (homeId: string, minutes: number) => { const from = Date.now() + minutes * 60_000; return crewDays.onTheWay(homeId, new Date(from).toISOString(), new Date(from + 30 * 60_000).toISOString()); };

export function EtaPicker({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  return (
    <fieldset><legend className="mb-1.5 text-sm font-semibold text-app-text">Arriving in about</legend>
      <div className="flex flex-wrap gap-2">{[10, 20, 30, 45, 60].map((n) => <label key={n} className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-app-business ${value === n ? 'border-app-business bg-app-business-bg text-app-business' : 'border-app-border-strong bg-app-surface text-app-text'}`}><input type="radio" name="crew-day-eta" className="sr-only" checked={value === n} onChange={() => onChange(n)} />{n} min</label>)}</div></fieldset>
  );
}

/** One home for its crew: what it needs, its private conversation, and every step of its visit. */
export default function HomePanel({ homeId, first = null, onChanged, onReported, onClose }: { homeId: string; first?: Step; onChanged: () => void; onReported: () => void; onClose: () => void }) {
  const [home, setHome] = useState<Home | null>(null);
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [cents, setCents] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [eta, setEta] = useState(20);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [more, setMore] = useState(false);
  const load = useCallback(() => { crewDays.readHome(homeId).then((r) => setHome(r.home)).catch((error) => setProblem(apiError(error).message)); }, [homeId]);
  useEffect(() => { setHome(null); setStep(first); setProblem(''); setPhotos([]); setText(''); load(); }, [load, first]);
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === 'visible' && !step && !busy) load(); }, 20_000); return () => clearInterval(timer); }, [load, step, busy]);

  const run = async (key: string, call: () => Promise<{ home: Home }>, done?: string) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    try {
      setHome((await call()).home);
      setStep(null);
      if (done) toast.success(done);
      onChanged();
    } catch (error) {
      setProblem(apiError(error).message);
      if (apiError(error).code === 'CHANGED') load();
    }
    setBusy('');
  };
  if (!home) return <div className="py-10 text-center text-sm text-app-text-secondary" role="status">{problem || 'Opening this home…'}</div>;

  const open = (next: Step) => {
    setProblem('');
    setText(next === 'quote' ? home.scope || home.included.join('. ') : next === 'cant_get_in' ? "We're outside and can't get in. Can you open the gate or tell us how?" : '');
    setCents(next === 'quote' ? home.price_cents : null);
    setStep(next);
  };
  const doing: Record<string, () => void> = {
    quote: () => open('quote'), decline: () => open('decline'), release: () => open('release'), extra: () => open('extra'), new_time: () => open('new_time'), on_the_way: () => open('on_the_way'), cant_get_in: () => open('cant_get_in'), done: () => open('done'),
    start: () => void run('start', () => crewDays.startWork(home.id)), withdraw_extra: () => void run('withdraw_extra', () => crewDays.withdrawExtra(home.id)),
  };
  const actions = home.actions.filter((a) => doing[a.key]);
  // On the day, one next step is large and the rest wait behind More.
  const visiting = actions.some((a) => ['on_the_way', 'start', 'done'].includes(a.key));
  const shown = visiting && !more ? actions.filter((a) => a.style === 'primary') : actions;
  const words = (label: string, hint: string | undefined, placeholder = '') => <Field label={label} hint={hint}>{(p) => <TextArea {...p} maxLength={500} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />}</Field>;
  const submit = (label: string, key: string, call: () => Promise<{ home: Home }>, off = false, done?: string) => <><Problem>{problem}</Problem><button type="button" className={crewButton} disabled={Boolean(busy) || off} onClick={() => void run(key, call, done)}><Busy on={busy === key}>{label}</Busy></button></>;
  const titles: Record<NonNullable<Step>, string> = { quote: `Quote ${home.label}`, decline: `Can't take ${home.label}?`, release: `Release ${home.label}?`, extra: 'Propose extra work', new_time: 'Offer another time', on_the_way: 'On our way', cant_get_in: "Can't get in", done: 'Report the work done' };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-xl font-bold leading-7 text-app-text">{home.address?.line ?? home.label}</h2>
        <p className="text-sm leading-5 text-app-text-secondary">{[home.address ? home.label : null, home.details, home.visit_text].filter(Boolean).join(', ')}</p></div><Chip tone={home.state.tone}>{home.state.label}</Chip></div>
      {home.state.line && <p className="text-sm leading-5 text-app-text-strong">{home.state.line}</p>}
      {home.address ? <MapsButton place={mapsPlaceOf(home.address)} className={secondaryButton}><Navigation className="h-4 w-4" aria-hidden />Directions</MapsButton>
        : ['reserved', 'ready', 'waiting'].includes(home.state.group) && home.price_cents !== null && <p className="flex items-center gap-2 text-sm leading-5 text-app-text-secondary"><MapPin className="h-4 w-4 flex-none" aria-hidden />The address opens to the people on the route at 5 PM the evening before.</p>}
      {home.access_note ? <p className="flex gap-2 rounded-xl bg-app-info-bg p-3 text-sm leading-5 text-app-text"><Lock className="mt-0.5 h-4 w-4 flex-none text-app-info" aria-hidden /><span className="whitespace-pre-wrap">{home.access_note}</span></p>
        : home.has_access_note && <p className="flex items-center gap-2 text-sm text-app-text-secondary"><Lock className="h-4 w-4" aria-hidden />Access instructions added. They open with the address.</p>}
      {(home.note || home.request_photos.length > 0) && <Card title="What they told you"><div className="space-y-3">{home.note && <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{home.note}</p>}<Photos photos={home.request_photos} label="Photo from the household" /></div></Card>}
      {!step && <Problem>{problem}</Problem>}
      {actions.length > 0 && <div className="space-y-2.5">{shown.map((a) => <button key={a.key} type="button" disabled={Boolean(busy)} onClick={doing[a.key]} className={a.style === 'primary' ? crewButton : a.style === 'secondary' ? secondaryButton : `${quietButton} w-full`}><Busy on={busy === a.key}>{a.label}</Busy></button>)}{shown.length < actions.length && <button type="button" className={`${quietButton} w-full`} onClick={() => setMore(true)}>More</button>}</div>}
      {home.price_cents !== null && <Card title="Price"><Rows rows={[{ label: home.scope || home.details || 'Total', value: dollars(home.price_cents) }, ...(home.net_cents !== null ? [{ label: 'You keep', value: dollars(home.net_cents), strong: true }] : [])]} /></Card>}
      {home.problem && <Card title="What they reported"><p className="text-sm font-semibold text-app-text">{home.problem.kind_label}</p><p className="mt-1 whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{home.problem.note}</p><div className="mt-3"><Photos photos={home.problem_photos} label="Photo from the report" /></div><p className="mt-3 text-sm leading-5 text-app-text-secondary">Pantopus support has this. Message the household if you can put it right.</p></Card>}
      {home.photos.length > 0 && <Card title="Your report"><div className="space-y-3"><Photos photos={home.photos} label="Photo of the finished work" /><p className="text-sm leading-5 text-app-text-strong">{home.summary}</p></div></Card>}
      <Card title={`Messages with ${home.label}`}><Thread items={home.thread} side="crew" other="the household" canWrite={home.can_message} onSend={async (words2) => { setHome((await crewDays.messageHome(home.id, words2)).home); onChanged(); }} /></Card>
      <button type="button" className={`${quietButton} w-full lg:hidden`} onClick={onClose}>Close</button>

      <BottomSheet open={step !== null} onClose={() => setStep(null)} title={step ? titles[step] : undefined} tall={step === 'done' || step === 'new_time'} overTable>
        {step === 'new_time' ? <DatesForm min={1} start={home.day.window_start} end={home.day.window_end} note="" submitLabel="Send these times" busy={busy === 'new_time'} problem={problem} onSubmit={(data) => void run('new_time', () => crewDays.offerTime(home.id, data), 'Sent. They pick one or cancel free.')} /> : (
          <div className="space-y-4 pb-4">
            {step === 'quote' && <><Field label="Total, tax included">{(p) => <DollarInput {...p} autoFocus cents={cents} parse={parseDollars} onCents={setCents} />}</Field>{words('What it includes', 'They approve exactly this price and scope. It stands even if you change it later in a message.')}{submit(cents ? `Send quote for ${dollars(cents)}` : 'Send quote', 'quote', () => crewDays.quoteHome(home.id, cents ?? 0, text.trim()), !cents || !text.trim(), 'Private quote sent.')}</>}
            {step === 'decline' && <>{words('A short note (optional)', undefined, "We don't do three-story homes.")}{submit('Tell them', 'decline', () => crewDays.declineHome(home.id, text.trim()))}</>}
            {step === 'release' && <><p className="text-sm leading-5 text-app-text-strong">They pay nothing, their card hold is let go, and the spot opens for the next home. Other prices stay the same.</p>{words('A short note (optional)', undefined)}{submit('Release at no charge', 'release', () => crewDays.releaseHome(home.id, text.trim()))}</>}
            {step === 'extra' && <>{words('What is it?', undefined, 'Flush the detached garage downspout')}<Field label="Added price, tax included" hint={cents ? `New total ${dollars((home.price_cents ?? 0) + cents)}. Wait for their approval before you start it.` : 'Wait for their approval before you start it.'}>{(p) => <DollarInput {...p} cents={cents} parse={parseDollars} onCents={setCents} />}</Field>{submit('Send for approval', 'extra', () => crewDays.proposeExtra(home.id, { description: text.trim(), amount_cents: cents ?? 0 }), !cents || !text.trim(), 'Sent. The original agreement stands until they approve.')}</>}
            {step === 'on_the_way' && <><EtaPicker value={eta} onChange={setEta} />
              {submit('Tell this home', 'on_the_way', () => sayOnTheWay(home.id, eta), false, 'They know when to expect you.')}</>}
            {step === 'cant_get_in' && <>{words('Message', 'Only this household gets it. If it stays blocked, offer another time. Never report unfinished work as done.')}{submit('Ask the household', 'cant_get_in', () => crewDays.cantGetIn(home.id, text.trim()))}</>}
            {step === 'done' && <><Field label="Photos of the finished work">{() => <PhotoPicker label="Add photos" max={8} photos={photos} onPhotos={setPhotos} send={(file) => crewDays.uploadWorkPhoto(home.id, file)} />}</Field>{words('What you did here', 'They see this and the photos, and have 24 hours to look before the charge.', 'Gutters cleared, downspouts flushed, debris hauled away. Back left downspout was packed.')}{submit('Report done', 'done', async () => { const answer = await crewDays.reportDone(home.id, photos.map((p) => p.path), text.trim()); onReported(); return answer; }, !photos.length || !text.trim(), 'Reported. The household has 24 hours to look.')}</>}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
