'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Ban, Scale } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { Busy, Card, Chip, Choice, Fact, Field, Problem, StateCard, TextArea, besidePlus, footBar, primaryButton, quietButton, secondaryButton } from './parts';

type Request = crewDays.AdminCrewDayMatch;
const TONE: Record<Request['asked'][number]['state'], crewDays.Tone> = { waiting: 'info', offered: 'good', started: 'good', passed: 'neutral' };
const WORD: Record<Request['asked'][number]['state'], string> = { waiting: 'No answer yet', offered: 'Sent an offer', started: 'Sets up a day', passed: 'Passed' };

/** "about 0.5 mi" as a sentence of its own. */
const away = (distance: string) => `${distance[0].toUpperCase()}${distance.slice(1)} away.`;

/**
 * One street that wants a crew, for Pantopus: what its homes said, without who or where they are, which crews could be
 * asked, who heard already, and by when the homes hear from us. The order of the crews is the server's.
 */
export default function AdminRequest({ requestId }: { requestId: string }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [telling, setTelling] = useState(false);
  const [note, setNote] = useState('');
  const state = useRef<HTMLDivElement>(null);
  // The server's suggestions are ticked once, when the page opens. After that only staff ticks: after a send nothing is, and
  // after somebody else was faster only what they had picked and can still be asked. A second press never asks new crews.
  const take = (next: Request, ticks: string[]) => { setRequest(next); setTicked(ticks.filter((id) => next.crews.some((crew) => crew.id === id)).slice(0, next.can.ask)); };
  const openPage = useCallback(() => crewDays.adminMatch(requestId).then(({ request: next }) => take(next, next.crews.filter((crew) => crew.suggested).map((crew) => crew.id))), [requestId]);
  useEffect(() => { openPage().catch((error) => setProblem(apiError(error).status === 404 ? "This request isn't here. It may have been taken back, or matching isn't open yet." : apiError(error).message)); }, [openPage]);

  const act = async (key: string, call: () => Promise<{ request: Request }>, done: string) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    try {
      take((await call()).request, []);
      setTelling(false);
      setNote('');
      toast.success(done);
      setTimeout(() => state.current?.focus(), 350);
    } catch (error) {
      setProblem(apiError(error).message);
      // Somebody asked or answered in the same moment: what is so now stands under the words.
      if (['CHANGED', 'TOO_MANY', 'NOT_OPEN'].includes(String(apiError(error).code))) {
        setTelling(false);
        await crewDays.adminMatch(requestId).then((r) => take(r.request, ticked)).catch(() => {});
        setTimeout(() => state.current?.focus(), 350);
      }
    }
    setBusy('');
  };

  const back = <Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Queue</Link>;
  if (!request) return <div className="mx-auto max-w-3xl p-4">{back}{problem ? <div className="space-y-3 py-4"><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => { setProblem(''); openPage().catch((error) => setProblem(apiError(error).message)); }}>Try again</button></div> : <p role="status" className="py-6 text-sm text-app-text-secondary">Opening the request…</p>}</div>;

  const { can, crews, homes, asked, next_update: next } = request;
  const full = ticked.length >= can.ask;
  const open = can.ask > 0 && crews.length > 0;
  return (
    <div className="mx-auto max-w-5xl px-4 pb-4 pt-4 lg:pb-10 lg:pr-24 [&_:is(input,button,a)]:scroll-mb-56">
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">{request.title}</h1>
      <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">{[request.area_text, request.months_text].filter(Boolean).join(', ')}</p>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          <div ref={state} tabIndex={-1} className="outline-none"><StateCard tone={request.state.tone} title={request.state.title} body={request.state.body}>
            {next && <p className={`text-sm font-semibold leading-5 ${next.late ? 'text-app-error' : 'text-app-text'}`}>{next.late ? 'Late. ' : ''}{next.text}</p>}
            {next?.last_text && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{next.last_text}</p>}
          </StateCard></div>
          {request.note && <Card title="What they wrote"><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{request.note}”</p></Card>}
          <Card title="Homes (staff only)">
            {homes.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[17rem] text-left text-sm leading-5">
              <thead><tr className="border-b border-app-border text-[0.8125rem] text-app-text-secondary"><th scope="col" className="py-2 pr-3 font-semibold">Home</th><th scope="col" className="py-2 pr-3 font-semibold">Size</th><th scope="col" className="py-2 font-semibold">Days</th></tr></thead>
              <tbody className="divide-y divide-app-border-subtle">{homes.map((home) => (
                <tr key={home.label} className="align-top"><th scope="row" className="py-2.5 pr-3 font-bold text-app-text">{home.label}</th>
                  <td className="py-2.5 pr-3 text-app-text">{home.size_text}{[home.guards_text, ...(home.details ?? [])].filter(Boolean).map((line) => <span key={line} className="block text-[0.8125rem] text-app-text-secondary">{line}</span>)}</td>
                  <td className="py-2.5 text-app-text">{home.days_text}{home.months_text && <span className="block text-[0.8125rem] text-app-text-secondary">{home.months_text}</span>}</td></tr>
              ))}</tbody></table></div>}
            <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{request.homes_text ? `${request.homes_text}. ` : ''}Each address counts once. Crews never see this list.</p>
          </Card>
          {asked.length > 0 && <Card title="Crews that heard"><ul className="divide-y divide-app-border-subtle">{asked.map((crew) => <li key={crew.id} className="py-2.5 first:pt-0 last:pb-0"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{crew.name}</span><Chip tone={TONE[crew.state] ?? 'neutral'}>{WORD[crew.state] ?? crew.state}</Chip></span><span className="block text-sm leading-5 text-app-text-secondary">{crew.text}</span></li>)}</ul></Card>}
        </div>
        <div className="space-y-5">
          <section className="space-y-3" aria-labelledby="crew-day-match">
            <h2 id="crew-day-match" className="text-base font-bold leading-6 text-app-text">{open ? `Crews to ask, ${can.ask} at most` : 'Crews to ask'}</h2>
            {can.ask === 0 && request.ask_text && <p className="text-sm leading-5 text-app-text-strong">{request.ask_text}</p>}
            {crews.length === 0 && !request.ask_text && <p className="text-sm leading-5 text-app-text-secondary">No other crew to ask.</p>}
            {open && full && crews.length > ticked.length && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Untick one to pick another.</p>}
            {crews.map((crew) => {
              const detail = <>{crew.reason_text}{crew.distance_text ? ` ${away(crew.distance_text)}` : ''}{!crew.can_offer && crew.offer_text && <span className="mt-0.5 block font-medium text-app-text-strong">{crew.offer_text}</span>}</>;
              return open ? <Choice key={crew.id} type="checkbox" checked={ticked.includes(crew.id)} disabled={Boolean(busy)} onChange={() => { setProblem(''); setTicked((now) => (now.includes(crew.id) ? now.filter((one) => one !== crew.id) : now.length < can.ask ? [...now, crew.id] : now)); }} title={crew.name} detail={detail} />
                : <div key={crew.id} className="rounded-xl border border-app-border p-3"><p className="text-[0.9375rem] font-medium leading-6 text-app-text">{crew.name}</p><p className="text-[0.8125rem] leading-5 text-app-text-secondary">{detail}</p></div>;
            })}
          </section>
          {open && request.ask_preview && <Card title="What a crew reads"><p className="break-words text-sm leading-5 text-app-text-strong">“{request.ask_preview}”</p><p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">Each crew reads its own distance. A crew that had three such notices today finds this one only in its Crew Days.</p></Card>}
          <ul className="space-y-2.5"><Fact icon={Ban}>Never tell a crew what another one charges.</Fact><Fact icon={Scale}>Order by fit, distance and reviews. Nobody pays to be first.</Fact></ul>
          {(open || can.tell_homes || (problem && !telling)) && <div className={`${footBar} ${besidePlus} space-y-2.5`}>
            {!telling && <Problem>{problem}</Problem>}
            {open && ticked.length > 0 && <p className="text-sm leading-5 text-app-text"><strong className="font-semibold">Asks now:</strong> {crews.filter((crew) => ticked.includes(crew.id)).map((crew) => crew.name).join(', ')}</p>}
            {open && <button type="button" className={primaryButton} disabled={Boolean(busy) || ticked.length === 0} onClick={() => void act('ask', () => crewDays.adminAskCrews(requestId, ticked), ticked.length === 1 ? 'Asked one crew.' : `Asked ${ticked.length} crews.`)}><Busy on={busy === 'ask'}>{ticked.length === 0 ? 'Pick a crew to ask' : ticked.length === 1 ? 'Ask this crew' : `Ask these ${ticked.length} crews`}</Busy></button>}
            {can.tell_homes && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setTelling(true); }}>Tell homes: no crew yet</button>}
          </div>}
          {request.set_up === undefined ? <div><Link href="/app/admin/crew-days/prepare" className={`${quietButton} w-full`}>Set up a day for a crew</Link><p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">A day set up there doesn&apos;t answer this request by itself.</p></div>
            : request.set_up ? <div><Link href={`/app/admin/crew-days/prepare?request=${encodeURIComponent(request.id)}`} className={`${quietButton} w-full`}>Set up a day for a crew</Link><p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">It answers this request once the crew says yes.</p></div>
              : request.set_up_text && request.set_up_text !== request.ask_text ? <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">No day can be set up now. {request.set_up_text}</p> : null}
        </div>
      </div>
      <BottomSheet open={telling} onClose={() => setTelling(false)} title="Tell every home?">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-strong">Every home on this request gets this message. The request stays open, and crews can still answer.</p>
          {request.tell_text && !note.trim() && <p className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">{request.tell_title && <strong className="block font-semibold">{request.tell_title}</strong>}{request.tell_text}</p>}
          <Field label={request.tell_text ? 'Your own words (optional)' : 'What they read'} hint={request.tell_text ? request.tell_title ? `Sent under “${request.tell_title}”, in place of our words.` : 'Sent in place of the sentence above.' : 'No names, streets or prices.'}>{(p) => <TextArea {...p} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={Boolean(busy) || (!request.tell_text && !note.trim())} onClick={() => void act('tell', () => crewDays.adminTellHomes(requestId, note.trim()), 'Every home was told.')}><Busy on={busy === 'tell'}>Tell the homes</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setTelling(false)}>Not now</button></div>
      </BottomSheet>
    </div>
  );
}
