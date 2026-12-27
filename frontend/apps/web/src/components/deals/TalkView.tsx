'use client';

// One discussion, as one of its two people reads it (drawings 19, 20 and 27; contract 05, section 5): who, where it stands,
// what was offered before, the offer on the table whole, what it comes to for them, then the buttons. The buttons come after
// all of it and are never pinned over it: a yes is never to a price alone. Nothing is booked here.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { deals } from '@pantopus/api';
import { errorText, isPayoutError } from '@/components/gigs/priceWords';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { askingAdult } from '@/lib/askingAdult';
import { webPathForAppLink } from '@/lib/appLinks';
import { useDealAgent } from '@/lib/takenCareOf';
import Badge from './Badge';
import ClockNote from './ClockNote';
import OfferCard, { By, OwnReason } from './OfferCard';
import OfferSheet, { type OfferStart } from './OfferSheet';
import { Caption, InfoCard, Note } from './parts';
import { dealPath } from './paths';
import { AnswerSheet, AskSheet } from './QuestionSheets';
import TalkMoney from './TalkMoney';
import { useHeld } from './useHeld';
import { useTalkChanged, useTalkStep, type Went } from './useTalk';
import { NOT_CONFIRMED, NOT_SENT, OFFLINE_NOT_SENT, isRefusal } from './words';

/** From this many earlier steps on, they fold into one row. */
const FOLD_FROM = 3;
const KNOWN = new Set(['talk_agree', 'talk_edit', 'talk_ask', 'talk_answer', 'talk_send_bid', 'talk_book', 'talk_take_over', 'talk_pass']);

export function Face({ person, size = 44 }: { person: Pick<deals.TalkPerson, 'photo_url' | 'initials'>; size?: number }) {
  const look = 'shrink-0 rounded-full max-[260px]:hidden';
  return person.photo_url
    ? <Image src={person.photo_url} alt="" width={size} height={size} sizes={`${size}px`} className={`${look} object-cover`} style={{ width: size, height: size }} />
    : <span aria-hidden className={`${look} flex items-center justify-center bg-primary-100 text-[15px] font-bold text-primary-700`} style={{ width: size, height: size }}>{person.initials}</span>;
}
const firstOf = (name: string) => name.split(' ')[0];

/** A step that isn't the one a yes would be about, in a few lines. */
export function Step({ step, line, why }: { step: Pick<deals.TalkStep, 'kind' | 'automatic' | 'title' | 'when_line' | 'by'>; /** What it changed, or what it says. */ line: string | null; why: string[] }) {
  const plain = step.kind === 'agree' || step.kind === 'pass';
  return (
    <li className="rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5" data-testid={`talk.step.${step.kind}`}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14px] leading-5 text-app-text-secondary">
        {plain ? <span className="font-semibold text-app-text"><By automatic={step.automatic}>{step.title}</By></span> : <By automatic={step.automatic}>{step.by}</By>}<span>{step.when_line}</span>
      </p>
      {plain ? (step.automatic ? <p className="text-[14px] leading-5 text-app-text-secondary">{step.by}</p> : null) : <p className="break-words text-[15px] font-bold leading-6 text-app-text">{step.title}</p>}
      {line ? <p className="break-words text-[14px] leading-5 text-app-text-secondary">{line}</p> : null}
      {why.map((line) => <OwnReason key={line}>{line}</OwnReason>)}
    </li>
  );
}

/** The steps before the offer on the table: a few as they are, more of them folded into one row. */
export function Earlier({ count, children }: { count: number; children: ReactNode }) {
  const [all, setAll] = useState(false);
  if (!count) return null;
  return (
    <section aria-label="Earlier" className="space-y-2">
      {count >= FOLD_FROM ? <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-app-border bg-app-surface px-3.5 py-2 text-left text-[15px] font-semibold text-primary-700 transition hover:bg-app-hover ${FOCUS}`} data-testid="talk.earlier">{count} earlier steps<ChevronRight aria-hidden className={`h-4 w-4 shrink-0 ${all ? 'rotate-90' : ''}`} strokeWidth={2.25} /></button> : null}
      {count < FOLD_FROM || all ? <ol className="space-y-2">{children}</ol> : null}
    </section>
  );
}
const lineOf = ({ offer }: deals.TalkStep) => (!offer ? null : offer.changes.length ? offer.changes.join(' · ') : [offer.time_line && !offer.line ? offer.time_line : null, offer.line].filter(Boolean).join(' · ') || null);

/** `back`: where someone goes when it has ended. */
export default function TalkView({ talk, back }: { talk: deals.Talk; back: { href: string; label: string } }) {
  const router = useRouter();
  const offline = !useOnlineStatus().isOnline;
  const dealsOn = useDealAgent().on;
  const changed = useTalkChanged(talk.gig_id);
  const step = useTalkStep(talk.gig_id);
  const [notice, setNotice] = useState<{ words: string; payout?: boolean } | null>(null);
  const [offering, setOffering] = useState<OfferStart | null>(null);
  const [sheet, setSheet] = useState<'ask' | 'answer' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // A second press on "I like these terms" is never the tap that sends a bid.
  const held = useHeld(talk.revision);
  /** Their own step went through: the keyboard goes to where it stands now, since the button it was on may be gone. */
  const stepped = useRef(false);
  const whyId = useId();
  const { id, gig_id: gigId, revision } = talk;
  const name = firstOf(talk.with.name);
  const helper = talk.you === 'helper';

  const said = `${revision}:${talk.state}:${talk.status.line}`;
  useEffect(() => {
    if (!stepped.current || busy !== null) return undefined;
    // After a sheet has closed and given the keyboard back.
    const timer = setTimeout(() => { stepped.current = false; if (!document.querySelector('[aria-modal="true"]')) top.current?.focus({ preventScroll: true }); }, 60);
    return () => clearTimeout(timer);
  }, [said, busy]);

  // What was read is what is answered: a sheet that was opened on an older page closes when a newer one comes in.
  const [openedOn, setOpenedOn] = useState(revision);
  const outdated = (offering || sheet) && openedOn !== revision && busy === null;
  useEffect(() => { if (outdated) { setOffering(null); setSheet(null); setNotice({ words: 'There’s a newer answer. Look at it first.' }); } }, [outdated]);
  useEffect(() => { if (notice) top.current?.scrollIntoView({ block: 'nearest' }); }, [notice]);

  const table = talk.steps.find((one) => one.revision === talk.on_table) ?? null;
  const earlier = talk.steps.filter((one) => one.revision < talk.on_table);
  const later = talk.steps.filter((one) => one.revision > talk.on_table);
  const whyOf = (at: number) => (talk.agent?.why ?? []).filter((item) => item.revision === at).map((item) => item.line);
  const loose = (talk.agent?.why ?? []).filter((item) => !talk.steps.some((one) => one.revision === item.revision)).map((item) => item.line);

  const lookUp = () => deals.getTalk(gigId, id);
  const go = async (what: string, body: unknown, send: (requestId: string) => Promise<deals.Talk>): Promise<Went> => {
    setBusy(what); setNotice(null);
    try {
      const went = await step({ what: [what, body], revision, send, lookUp });
      // One's own step makes the page newer, too: that is no reason to close anything.
      if (went.talk && !went.words) { setOpenedOn(went.talk.revision); stepped.current = true; }
      return went;
    } finally { setBusy(null); }
  };
  const stale = (words: string) => { setOffering(null); setSheet(null); setNotice({ words }); };
  /** A step without a sheet: what came of it is said at the top. */
  const tap = async (what: string, send: (requestId: string) => Promise<deals.Talk>) => {
    const went = await go(what, null, send);
    if (went.words) setNotice({ words: went.words, payout: isPayoutError(went.error) });
  };
  const sendBid = async () => {
    if (!talk.send) return;
    const { send } = talk;
    setBusy('talk_send_bid'); setNotice(null);
    try {
      await askingAdult(() => deals.sendSettledBid(send));
      stepped.current = true;
      toast.success('Bid sent.');
      await changed(await lookUp().catch(() => null));
    } catch (error) {
      const now = await lookUp().catch(() => null);
      await changed(now);
      // Settled, and nothing left to send: the bid is there, and only the answer was lost.
      if (!isRefusal(error) && now?.state === 'agreed' && !now.send) toast.success('Bid sent.');
      else setNotice({ words: isRefusal(error) ? errorText(error, NOT_CONFIRMED) : now ? NOT_SENT : NOT_CONFIRMED, payout: isPayoutError(error) });
    } finally {
      setBusy(null);
    }
  };
  const press = async (control: deals.TalkControl) => {
    if (busy || held) return;
    if (control.confirm && !(await askFirst({ title: control.confirm.title, description: control.confirm.body, confirmLabel: control.confirm.yes, cancelLabel: control.confirm.no, variant: control.style === 'destructive' ? 'destructive' : 'primary' }))) return;
    setNotice(null); setOpenedOn(revision);
    switch (control.kind) {
      case 'talk_agree': await tap(control.kind, (request_id) => deals.agreeToTerms(gigId, id, { request_id, revision })); break;
      case 'talk_pass': await tap(control.kind, (request_id) => deals.passOnTalk(gigId, id, { request_id, revision })); break;
      case 'talk_take_over': {
        setBusy(control.kind);
        try { await changed(await deals.takeOverTalk(gigId, id)); toast.success('It’s yours now. Pantopus sends nothing more here.'); } catch (error) {
          const now = await lookUp().catch(() => null);
          await changed(now);
          if (now && !now.agent?.on) toast.success('It’s yours now. Pantopus sends nothing more here.'); else setNotice({ words: isRefusal(error) ? errorText(error, NOT_CONFIRMED) : NOT_CONFIRMED });
        } finally { setBusy(null); }
        break;
      }
      case 'talk_send_bid': await sendBid(); break;
      case 'talk_book': { const href = webPathForAppLink(control.link); if (href) router.push(href); break; }
      case 'talk_edit':
        if (talk.form) setOffering({ form: talk.form, about: { talk_id: id }, title: `Suggest a change to ${name}`, poster: !helper, table: table?.offer ? { label: 'On the table', value: [table.offer.price_line.replace(/ total$/, ''), table.offer.time_line ? table.offer.line?.split(' · ')[0] : null].filter(Boolean).join(' · ') } : null });
        break;
      case 'talk_ask': setSheet('ask'); break;
      case 'talk_answer': setSheet('answer'); break;
      default:
    }
  };
  const controls = talk.controls.filter((control) => KNOWN.has(control.kind));
  const main = controls.find((control) => control.style === 'filled') ?? null;
  const rest = controls.filter((control) => control !== main);
  const working = (control: deals.TalkControl) => (busy === control.kind ? 'Saving…' : control.label);
  const blocked = busy !== null || offline || held;
  const over = !['open', 'agreed'].includes(talk.state);
  const price = table?.offer?.price_line.replace(/ total$/, '') ?? 'This offer';
  return (
    <div className="space-y-4" data-testid="talk" data-revision={revision}>
      <div className="flex flex-wrap items-start gap-x-3">
        <Face person={talk.with} />
        <div className="min-w-0 flex-1 basis-36">
          <h2 id="talk-name" tabIndex={-1} className="text-[19px] font-bold leading-7 text-app-text outline-none [overflow-wrap:anywhere]">{talk.with.name}</h2>
          <p className="text-[14px] leading-5 text-app-text-secondary">{helper ? 'Posted this task' : talk.with.rating_line}</p>
          {talk.with.badges?.length ? <p className="text-[14px] font-semibold leading-5 text-app-success">{talk.with.badges.join(' · ')}</p> : null}
        </div>
        {talk.with.handle ? <Link href={`/${encodeURIComponent(talk.with.handle)}`} className={TEXT_BUTTON} data-testid="talk.profile">View profile</Link> : null}
      </div>
      <div ref={top} tabIndex={-1} className="scroll-mt-20 rounded-lg outline-none" role="status" data-testid="talk.status">
        {talk.badge ? <Badge badge={talk.badge} className="mb-1" /> : <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{talk.status.label}</p>}
        <p className="break-words text-[16px] leading-6 text-app-text">{talk.status.line}</p>
      </div>
      <ClockNote zone={talk.time_zone} />
      {notice ? <InfoCard tone="warn" title={notice.words} status testId="talk.notice">{notice.payout ? <Link href="/app/settings/payments" className={TEXT_BUTTON}>Open payments</Link> : null}</InfoCard> : null}

      <Earlier count={earlier.length}>{earlier.map((one) => <Step key={one.revision} step={one} line={lineOf(one)} why={whyOf(one.revision)} />)}</Earlier>
      {table?.offer ? <OfferCard by={table.by} automatic={table.automatic} when={table.when_line} title={table.kind === 'answer' ? table.title : undefined} offer={table.offer} why={whyOf(table.revision)} testId="talk.table" /> : null}
      {later.length ? <ol className="space-y-2">{later.map((one) => (one.kind === 'question' && talk.question ? null : <Step key={one.revision} step={one} line={lineOf(one)} why={whyOf(one.revision)} />))}</ol> : null}
      {talk.question ? (
        <div className="rounded-2xl border-2 border-primary-600 bg-primary-50 p-4" data-testid="talk.question">
          <p className="text-[14px] leading-5 text-app-text-secondary">{name} asks</p>
          <p className="mt-1 break-words text-[20px] font-bold leading-7 text-app-text">{talk.question.line}</p>
          <p className="mt-1 text-[14px] leading-5 text-app-text-secondary">Your answer completes the offer.</p>
        </div>
      ) : null}

      <TalkMoney money={talk.money} />
      {talk.agent?.line || loose.length ? (
        <div className="space-y-1" data-testid="talk.agent">
          {talk.money ? null : <Caption>Only you see this</Caption>}
          {loose.map((line) => <Note key={line}>{line}</Note>)}
          {talk.agent?.line ? <Note>{talk.agent.line} {dealsOn ? <Link href={dealPath(talk.agent.deal_id)} className="font-semibold text-primary-600 hover:underline">Your instructions</Link> : null}</Note> : null}
        </div>
      ) : null}
      {talk.turns.line ? <Note testId="talk.turns">{talk.turns.line}</Note> : null}
      {talk.note ? <Note testId="talk.note">{talk.note}</Note> : null}

      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      {controls.length ? (
        <div className="space-y-2.5 pt-1" data-testid="talk.controls">
          {main ? (
            <div>
              <button key={main.kind} type="button" onClick={() => { void press(main); }} disabled={!main.enabled || blocked} aria-describedby={main.why ? whyId : undefined} data-testid={`talk.control.${main.kind}`}
                className={main.enabled ? `min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}` : 'inline-flex min-h-[52px] w-full cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 text-[17px] font-semibold text-app-text-secondary'}>{working(main)}</button>
              {main.why ? <p id={whyId} className="px-1 pt-1.5 text-[15px] font-semibold leading-6 text-app-warning" data-testid="talk.why-not">{main.why}</p> : null}
            </div>
          ) : null}
          {rest.filter((control) => ['talk_edit', 'talk_ask'].includes(control.kind)).map((control) => (
            <button key={control.kind} type="button" onClick={() => { void press(control); }} disabled={!control.enabled || blocked} className={`w-full ${QUIET_BUTTON}`} data-testid={`talk.control.${control.kind}`}>{working(control)}</button>
          ))}
          <div className="flex flex-wrap justify-center gap-x-4">
            {rest.filter((control) => !['talk_edit', 'talk_ask'].includes(control.kind)).map((control) => (
              <button key={control.kind} type="button" onClick={() => { void press(control); }} disabled={!control.enabled || blocked} className={control.style === 'destructive' ? TEXT_BUTTON.replace('text-primary-600', 'text-red-600') : TEXT_BUTTON} data-testid={`talk.control.${control.kind}`}>{working(control)}</button>
            ))}
          </div>
        </div>
      ) : null}
      {over ? <Link href={back.href} className={`w-full ${QUIET_BUTTON}`} data-testid="talk.back">{back.label}</Link> : null}

      <OfferSheet gigId={gigId} start={offering} onClose={() => setOffering(null)} onStale={stale} onSend={async (terms) => {
        const went = await go('offer', terms, (request_id) => deals.sendOffer(gigId, id, { request_id, revision, terms }));
        if (!went.words) { setOffering(null); toast.success(`Sent to ${name}.`); }
        return went;
      }} />
      <AskSheet name={name} line={`${name}’s ${price} offer doesn’t say ${talk.can_ask.length === 1 ? 'this' : 'these'} yet.`} items={talk.can_ask} open={sheet === 'ask'} onClose={() => setSheet(null)} onStale={stale} onSend={async (about) => {
        const went = await go('ask', about, (request_id) => deals.askAbout(gigId, id, { request_id, revision, about }));
        if (!went.words) { setSheet(null); toast.success(`Sent to ${name}.`); }
        return went;
      }} />
      {talk.question ? <AnswerSheet question={talk.question} price={price} window={talk.form?.window ?? null} zone={talk.time_zone} poster={!helper} open={sheet === 'answer'} onClose={() => setSheet(null)} onStale={stale} onSend={async (answer) => {
        const went = await go('answer', answer, (request_id) => deals.answerQuestion(gigId, id, { request_id, revision, answer }));
        if (!went.words) { setSheet(null); toast.success(`Sent to ${name}.`); }
        return went;
      }} /> : null}
    </div>
  );
}
