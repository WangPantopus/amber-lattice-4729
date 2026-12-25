'use client';

// A helper's side of a task that says what it includes (`gig_scope`): "What will you provide?" (screens 09B, 17), the review
// of what they take home (02A), and the bid once it is sent: waiting, asked for a change, or on a task that changed since.
// On a set price the total is the poster's, and one higher price can be suggested, once, as before.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, CircleHelp, X } from 'lucide-react';
import { deals, gigs } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { errorText, isPayoutError, money, pickBy } from '@/components/gigs/priceWords';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { DANGER_BUTTON, FILLED_BUTTON, FOCUS, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { askingAdult } from '@/lib/askingAdult';
import { useMe } from '@/lib/me';
import { ENDS_FIRST, bidProblem, draftOf, emptyBid, endsFirst, extrasOf, oneDay, outgoing, timesOf, type BidDraft, type BidGig } from './bid';
import { dropDraft, readDraft, saveDraft } from './drafts';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, SheetButtons, centsOf, dollarsOf, numberWord } from './parts';
import { ReviewBody, TripBody, useBidPreview } from './ReviewBid';
import { dayText, fromField, otherClock, rangeText, timeField, whenText } from './times';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, codeOf, isRefusal, statusOf } from './words';

const WAITING = ['pending', 'countered', 'pending_payment'];
const ANSWER_WORDS: Record<deals.ScopeAnswer, string> = { included: 'Included', excluded: 'Excluded', unsure: 'Unsure' };
const COUNT = (n: number) => numberWord(n).toLowerCase();

/** "All four requirements covered", or what isn't. */
function Covered({ asked, answers }: { asked: deals.RequirementRow[]; answers: Record<string, deals.ScopeAnswer> }) {
  if (!asked.length) return null;
  const not = asked.filter((row) => answers[row.key] === 'excluded').length;
  const unsure = asked.filter((row) => answers[row.key] === 'unsure').length;
  const open = asked.filter((row) => !answers[row.key]).length;
  if (not) return <InfoCard tone="warn" title={not === 1 ? 'One requirement isn’t covered' : `${numberWord(not)} requirements aren’t covered`} line={`The poster asked for ${not === 1 ? 'it' : 'them'}. You can still send the bid.`} status testId="bid.covered" />;
  if (open) return <InfoCard tone="warn" title={`${numberWord(open)} not answered yet`} line="The poster will see that you haven’t said." status testId="bid.covered" />;
  if (unsure) return <InfoCard tone="warn" title={`You’re unsure about ${COUNT(unsure)}`} line="The poster will see that." status testId="bid.covered" />;
  const all = asked.length === 1 ? 'The one requirement is covered' : asked.length === 2 ? 'Both requirements covered' : `All ${COUNT(asked.length)} requirements covered`;
  return <InfoCard tone="good" title={all} line="Review your take-home estimate next." status testId="bid.covered" />;
}

/** One row of "What will you provide?": the answer is said, not only drawn. */
function AnswerRow({ label, answer, onPress, testId }: { label: string; answer?: deals.ScopeAnswer; onPress: () => void; testId: string }) {
  const yes = answer === 'included';
  const Icon = yes ? Check : answer === 'excluded' ? X : answer === 'unsure' ? CircleHelp : ChevronRight;
  return (
    <button type="button" onClick={onPress} data-testid={testId} className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left transition ${yes ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-[15px] font-semibold leading-5 ${yes ? 'text-primary-700' : 'text-app-text'}`}>{label}</span>
        <span className={yes ? 'sr-only' : 'mt-0.5 block text-[14px] leading-5 text-app-text-secondary'}>{answer ? ANSWER_WORDS[answer] : 'Not answered yet'}</span>
      </span>
      <Icon aria-hidden className={`h-5 w-5 shrink-0 max-[260px]:hidden ${yes ? 'text-primary-700' : 'text-app-text-muted'}`} strokeWidth={2.5} />
    </button>
  );
}

function AnswerBody({ id, row, excluded, answer, total, extras, onExtras, onSave, onClear }: {
  id: string; row: deals.RequirementRow; /** What the poster reads then, in the server's words. */ excluded?: string; answer?: deals.ScopeAnswer; total: string | null; extras: { label: string; value: string }[]; onExtras: () => void; onSave: (answer: deals.ScopeAnswer) => void; onClear: () => void;
}) {
  const [now, setNow] = useState<deals.ScopeAnswer | undefined>(answer);
  const lines: Record<deals.ScopeAnswer, string> = {
    included: `It’s part of your ${total ?? 'total'}.`, excluded: excluded ?? 'The poster sees that it’s not included.', unsure: 'The poster sees that you haven’t said yet.',
  };
  return (
    <div className="space-y-3" data-testid="answer">
      <div>
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{row.label}</h2>
        <Note>The poster asked for this.</Note>
      </div>
      <div role="radiogroup" aria-labelledby={id} className="space-y-2.5">
        {(['included', 'excluded', 'unsure'] as const).map((one) => <Choice key={one} type="radio" name={`${id}-answer`} on={now === one} title={ANSWER_WORDS[one]} line={lines[one]} onChange={() => setNow(one)} testId={`answer.${one}`} />)}
      </div>
      {extras.length ? (
        <>
          <Caption>Paid extra</Caption>
          <Lines rows={extras.map((extra) => ({ ...extra, onPress: onExtras }))} />
          <Note>An extra is part of your total, so the poster always sees one price.</Note>
        </>
      ) : null}
      <SheetButtons>
        <button type="button" onClick={() => { if (now) onSave(now); }} disabled={!now} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="answer.save">Save</button>
        <button type="button" onClick={onClear} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="answer.clear">Clear my answer</button>
      </SheetButtons>
    </div>
  );
}

function ExtrasBody({ id, list, value, total, onSave, onBack }: { id: string; list: deals.JobExtra[]; value: BidDraft['extras']; total: number | null; onSave: (next: BidDraft['extras']) => void; onBack: () => void }) {
  const [now, setNow] = useState(value);
  const set = (key: string, part: Partial<{ quantity: string; amount: string }>) => setNow({ ...now, [key]: { ...(now[key] ?? { quantity: '1', amount: '' }), ...part } });
  const filled = Object.entries(now).filter(([, item]) => item.amount.trim());
  const wrong = filled.some(([key, item]) => centsOf(item.amount) === null || !Number.isInteger(Number(item.quantity || '1')) || Number(item.quantity || '1') < 1 || Number(item.quantity || '1') > (list.find((extra) => extra.key === key)?.max_quantity ?? 1));
  const sum = filled.reduce((all, [, item]) => all + (centsOf(item.amount) ?? 0), 0);
  const over = total !== null && sum >= total && sum > 0;
  return (
    <div className="space-y-3" data-testid="extras">
      <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Other paid extras</h2>
      <Note>An extra is part of your total, so the poster always sees one price. Say what part of it is for what.</Note>
      <div className={FIELDS}>
        {list.map((extra) => (
          <FieldRow key={extra.key} label={extra.label}>
            {(field) => (
              <span className="flex items-center gap-2 text-[15px] text-app-text-secondary">
                {extra.max_quantity > 1 ? (
                  <><input aria-label={`${extra.label}: how many, up to ${extra.max_quantity}. The price beside it is for all of them`} inputMode="numeric" autoComplete="off" placeholder="1" value={now[extra.key]?.quantity ?? ''} onChange={(event) => set(extra.key, { quantity: event.target.value.replace(/\D/g, '').slice(0, 3) })} className={`w-16 text-right ${FIELD}`} data-testid={`extras.${extra.key}.quantity`} /><span aria-hidden>for</span></>
                ) : null}
                <span aria-hidden>$</span>
                <input id={field} inputMode="decimal" autoComplete="off" placeholder="None" value={now[extra.key]?.amount ?? ''} onChange={(event) => set(extra.key, { amount: event.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} className={`w-24 text-right ${FIELD}`} data-testid={`extras.${extra.key}.amount`} />{extra.max_quantity > 1 ? <span aria-hidden>in all</span> : null}
              </span>
            )}
          </FieldRow>
        ))}
      </div>
      {wrong ? <InfoCard tone="warn" title="Check the number and the price." status /> : null}
      {over ? <InfoCard tone="warn" title="The extras are part of your total, so they have to be less than it." status /> : null}
      <SheetButtons>
        <button type="button" onClick={() => onSave(Object.fromEntries(filled))} disabled={wrong || over} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="extras.save">Save</button>
        <button type="button" onClick={onBack} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </SheetButtons>
    </div>
  );
}

type Sheet = { kind: 'answer'; key: string } | { kind: 'extras' } | { kind: 'review' } | { kind: 'trip' } | null;

function BidForm({ gig, bid, suggesting, onCancel, onSent, onTaskChanged, user }: {
  gig: BidGig; bid: deals.ScopedBid | null; suggesting: boolean; onCancel: (() => void) | null; onSent: (terms: deals.BidTerms, note: string) => Promise<void>; onTaskChanged: () => void; user: string;
}) {
  const fixed = gig.style === 'set_price' && !suggesting;
  const name = `bid.${gig.id}`;
  const start = (): BidDraft => ({ ...(bid ? draftOf(gig, bid) : emptyBid(gig)), ...(suggesting ? { amount: '' } : {}) });
  const [kept, setKept] = useState(() => readDraft<BidDraft>(name, user));
  const [written, setDraft] = useState<BidDraft>(() => readDraft<BidDraft>(name, user)?.data ?? start());
  // On a set price the total is always the task's own.
  const draft = useMemo<BidDraft>(() => (fixed ? { ...written, amount: String(gig.price) } : written), [written, fixed, gig.price]);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [list, setList] = useState<deals.JobList | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<ReactNode>(null);
  useEffect(() => {
    let current = true;
    if (gig.category) deals.getJobList(gig.category).then((next) => { if (current) setList(next); }, () => { /* no extras to offer: the rest of the form stands */ });
    return () => { current = false; };
  }, [gig.category]);

  const asked = useMemo(() => gig.requirements.filter((row) => row.by !== 'poster'), [gig.requirements]);
  const theirs = gig.requirements.filter((row) => row.by === 'poster');
  const total = centsOf(draft.amount);
  const change = (part: Partial<BidDraft>) => { setProblem(null); setDraft((now) => ({ ...now, ...part })); };
  // The hours: the end follows the start by the task's own length, until it is changed.
  const setFrom = (from: string) => {
    const at = draft.day && from ? fromField(`${draft.day}T${from}`, gig.zone) : null;
    change({ from, ...(at && gig.hours && !draft.ownEnd ? { to: timeField(new Date(at.getTime() + gig.hours * 3600000), gig.zone) } : {}) });
  };
  const oneDayOnly = oneDay(gig);
  const times = timesOf(gig, draft);
  const backwards = endsFirst(gig, draft);
  const outside = !!times && !backwards && ((!!gig.opens && times.from < new Date(gig.opens)) || (!!gig.closes && times.to > new Date(gig.closes)));
  const theirTime = whenText(gig.opens ? new Date(gig.opens) : null, gig.closes ? new Date(gig.closes) : null, gig.zone);
  const clock = otherClock(gig.zone, times?.from ?? new Date(gig.opens ?? Date.now()));
  const extras = extrasOf(draft);
  const extraLine = (extra: deals.JobExtra) => { const has = extras.find((item) => item.key === extra.key); return { label: extra.label, value: has ? `${has.quantity > 1 ? `${has.quantity} × ` : ''}${dollarsOf(has.amount_cents)}` : 'None' }; };
  const day = times ? dayText(times.from, gig.zone) : gig.opens ? dayText(new Date(gig.opens), gig.zone) : null;

  const reviewing = sheet?.kind === 'review' || sheet?.kind === 'trip';
  const terms = reviewing ? outgoing(gig, draft) : null;
  const { answer: preview, error, retry } = useBidPreview(gig.id, terms, draft.trip);
  // The task changed while the form was open: what is still asked keeps its answer.
  const changed = codeOf(error) === 'SCOPE_CHANGED';
  useEffect(() => { if (changed) { setSheet(null); onTaskChanged(); } }, [changed, onTaskChanged]);

  const review = () => {
    const wrong = bidProblem(gig, draft, suggesting) ?? (outside ? `That’s outside the time the poster chose: ${theirTime}.` : null);
    setProblem(wrong); setFailure(null); setTried(true);
    if (!wrong) setSheet({ kind: 'review' });
  };
  const keep = () => {
    if (!saveDraft(name, user, draft)) { toast.error('This browser couldn’t keep the draft.'); return; }
    setKept(readDraft<BidDraft>(name, user));
    toast.success('Draft saved on this device. Nothing is sent.');
  };
  const send = async () => {
    if (sending || !terms) return;
    setSending(true); setFailure(null);
    try {
      await onSent(terms, draft.note);
      dropDraft(name);
    } catch (failed) {
      if (codeOf(failed) === 'SCOPE_CHANGED') { setSheet(null); onTaskChanged(); } else {
        setFailure(isPayoutError(failed)
          ? <InfoCard tone="warn" title="Set up how you get paid first." status><Link href="/app/settings/payments" className={TEXT_BUTTON}>Open payments</Link></InfoCard>
          : <InfoCard tone="warn" title={isRefusal(failed) ? errorText(failed, NOT_CONFIRMED) : NOT_CONFIRMED} status testId="reviewBid.failure" />);
      }
    } finally {
      setSending(false);
    }
  };
  const row = sheet?.kind === 'answer' ? asked.find((item) => item.key === sheet.key) : undefined;
  const label = fixed ? `Review ${money(gig.price)} offer` : suggesting ? (total ? `Review ${dollarsOf(total)} offer` : 'Review your offer') : total ? `Review ${dollarsOf(total)} bid` : 'Review bid';
  return (
    <form className="space-y-3.5" data-testid="bidForm" onSubmit={(event) => { event.preventDefault(); review(); }}>
      <div>
        <h3 className="text-[19px] font-bold leading-6 text-app-text">{suggesting ? 'Suggest a different price' : fixed ? 'Send an offer' : 'Send a bid'}</h3>
        <p className="text-[15px] text-app-text-secondary">{[gig.title, day].filter(Boolean).join(' · ')}</p>
      </div>
      {kept ? (
        <Note testId="bidForm.kept">This is your draft. It isn’t sent. <button type="button" onClick={() => { dropDraft(name); setKept(null); setDraft(start()); }} className={`min-h-[28px] rounded font-semibold text-primary-600 hover:underline ${FOCUS}`}>Start over</button></Note>
      ) : null}
      <div className={FIELDS}>
        <div className="px-3.5 py-2">
          <div role="group" aria-label="Your time" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <span className="text-[15px] text-app-text">Your time</span>
            <span className="flex min-w-0 flex-1 basis-[14.5rem] flex-wrap items-center justify-end gap-1.5 max-[260px]:basis-full">
              {oneDayOnly ? null : <input type="date" aria-label="Day" value={draft.day} onChange={(event) => change({ day: event.target.value })} className={`basis-full ${FIELD}`} data-testid="bid.day" />}
              <input type="time" aria-label="From" value={draft.from} onChange={(event) => setFrom(event.target.value)} className={`min-w-0 max-w-[8rem] flex-1 !px-2 [&::-webkit-calendar-picker-indicator]:hidden max-[260px]:max-w-none max-[260px]:basis-full max-[260px]:!px-1 max-[260px]:!text-[14px] ${FIELD}`} data-testid="bid.from" />
              <span aria-hidden className="text-app-text-secondary">–</span>
              <input type="time" aria-label="Until" value={draft.to} onChange={(event) => change({ to: event.target.value, ownEnd: !!event.target.value })} className={`min-w-0 max-w-[8rem] flex-1 !px-2 [&::-webkit-calendar-picker-indicator]:hidden max-[260px]:max-w-none max-[260px]:basis-full max-[260px]:!px-1 max-[260px]:!text-[14px] ${FIELD}`} data-testid="bid.to" />
            </span>
          </div>
          {backwards ? <p className="pt-1 text-[14px] font-semibold leading-5 text-app-warning">{ENDS_FIRST}</p> : null}
          {theirTime ? <p className={`pt-1 text-[14px] leading-5 ${outside ? 'font-semibold text-app-warning' : 'text-app-text-secondary'}`}>{outside ? 'That’s outside the time the poster chose: ' : 'The poster chose '}{theirTime}.</p> : null}
          {clock ? <p className="pt-1 text-[14px] leading-5 text-app-text-secondary" data-testid="bid.clock">Times are at the task: {clock}.</p> : null}
        </div>
        {fixed ? <Lines rows={[{ label: 'Their price', value: money(gig.price) }]} /> : (
          <FieldRow label={suggesting ? 'Your price' : 'Total bid'}>
            {(field) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={field} inputMode="decimal" autoComplete="off" value={draft.amount} onChange={(event) => change({ amount: event.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} className={`w-28 min-w-0 text-right max-[260px]:w-20 max-[260px]:!px-2 ${FIELD}`} data-testid="bid.amount" /></span>}
          </FieldRow>
        )}
      </div>
      {asked.length || theirs.length ? (
        <div role="group" aria-label="What will you provide?" className="space-y-2">
          <Caption>What will you provide?</Caption>
          {asked.map((item) => <AnswerRow key={item.key} label={item.label} answer={draft.answers[item.key]} onPress={() => setSheet({ kind: 'answer', key: item.key })} testId={`bid.row.${item.key}`} />)}
          {theirs.map((item) => <Note key={item.key}>{item.label}</Note>)}
        </div>
      ) : null}
      {list?.extras.length ? <Lines rows={[{ label: 'Other paid extras', value: extras.length ? dollarsOf(extras.reduce((sum, item) => sum + item.amount_cents, 0)) : 'None', onPress: () => setSheet({ kind: 'extras' }), testId: 'bid.extras' }]} /> : null}
      {asked.length ? <Note>Each row opens Included, Excluded or Unsure. You can add notes about access or equipment.</Note> : null}
      <label className="block px-1 text-[15px] text-app-text">{suggesting ? 'Why?' : 'Notes (optional)'}
        <textarea rows={2} maxLength={500} value={draft.note} onChange={(event) => change({ note: event.target.value })} className={`mt-1 w-full resize-y !font-normal ${FIELD}`} data-testid="bid.note" /></label>
      {suggesting ? <Note>You can do this once. They’ll say yes or pass.</Note> : null}
      {/* Said once they have begun to answer, or tried to go on without. */}
      {tried || Object.keys(draft.answers).length ? <Covered asked={asked} answers={draft.answers} /> : null}
      {problem ? <p role="alert" className="px-1 text-[15px] font-semibold text-red-600" data-testid="bid.problem">{problem}</p> : null}
      <div className="space-y-1">
        <button type="submit" className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="bid.review">{label}</button>
        <div className="flex flex-wrap justify-center gap-x-3">
          <button type="button" onClick={keep} className={TEXT_BUTTON} data-testid="bid.saveDraft">Save draft</button>
          {onCancel ? <button type="button" onClick={onCancel} className={TEXT_BUTTON}>Not now</button> : null}
        </div>
      </div>
      <DecisionSheet onClose={() => { if (!sending) setSheet(null); }} opened={!sheet || (sheet.kind === 'answer' && !row) ? null : {
        kind: 'other', name: sheet.kind === 'answer' ? `answer:${sheet.key}` : sheet.kind, body: (id) => (
          sheet.kind === 'answer' && row ? (
            <AnswerBody id={id} row={row} excluded={list?.items.find((item) => item.key === row.key)?.excluded_line} answer={draft.answers[row.key]} total={total ? dollarsOf(total) : null} extras={(list?.extras ?? []).slice(0, 1).map(extraLine)} onExtras={() => setSheet({ kind: 'extras' })}
              onSave={(answer) => { change({ answers: { ...draft.answers, [row.key]: answer } }); setSheet(null); }}
              onClear={() => { const { [row.key]: _gone, ...rest } = draft.answers; change({ answers: rest }); setSheet(null); }} />
          ) : sheet.kind === 'extras' ? <ExtrasBody id={id} list={list?.extras ?? []} value={draft.extras} total={total} onSave={(next) => { change({ extras: next }); setSheet(null); }} onBack={() => setSheet(null)} />
            : sheet.kind === 'trip' && preview ? <TripBody id={id} trip={preview.trip} onBack={() => setSheet({ kind: 'review' })} onUse={(trip) => { change({ trip }); setSheet({ kind: 'review' }); }} />
              : <ReviewBody id={id} offer={gig.style === 'set_price'} preview={preview} error={error} onRetry={retry} onEditTrip={() => setSheet({ kind: 'trip' })} onSend={() => { void send(); }} onEdit={() => setSheet(null)} sending={sending} failure={failure} />
        ),
      }} />
    </form>
  );
}

/** What was sent, row by row, as the poster reads it. */
function Sent({ gig, bid }: { gig: BidGig; bid: deals.ScopedBid }) {
  const [list, setList] = useState<deals.JobList | null>(null);
  const extras = bid.scope?.extras ?? [];
  const named = extras.length > 0;
  useEffect(() => {
    if (!named || !gig.category) return undefined;
    let current = true;
    deals.getJobList(gig.category).then((next) => { if (current) setList(next); }, () => { /* their names are missing: the total stands */ });
    return () => { current = false; };
  }, [named, gig.category]);
  const answers = Object.fromEntries((bid.scope?.answers ?? []).map((item) => [item.key, item.answer]));
  const rows = gig.requirements.filter((row) => row.by !== 'poster');
  return (
    <>
      {bid.starts_at && bid.ends_at ? <p className="text-[15px] text-app-text-secondary">{dayText(new Date(bid.starts_at), gig.zone)} · {rangeText(new Date(bid.starts_at), new Date(bid.ends_at), gig.zone)}{otherClock(gig.zone, new Date(bid.starts_at)) ? `, ${otherClock(gig.zone, new Date(bid.starts_at))}` : ''}</p> : null}
      {rows.length ? <Lines rows={rows.map((row) => ({ label: row.label, value: answers[row.key] ? ANSWER_WORDS[answers[row.key]] : <span className="text-app-warning">Not answered yet</span> }))} testId="bid.sentRows" /> : null}
      {list && named ? <Lines rows={extras.map((item) => ({ label: `${list.extras.find((extra) => extra.key === item.key)?.label ?? 'Extra'}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`, value: dollarsOf(item.amount_cents) }))} testId="bid.sentExtras" /> : null}
    </>
  );
}

export default function ScopedBid({ gig, currentUserId, onChanged, onOpenChat, refreshKey }: {
  gig: BidGig; currentUserId?: string; onChanged: () => void; onOpenChat: () => void; /** Increment to read the bid again (a socket event). */ refreshKey?: number;
}) {
  const client = useQueryClient();
  const me = useMe().data?.id ?? currentUserId ?? null;
  const offline = !useOnlineStatus().isOnline;
  const [mine, setMine] = useState<{ bid: deals.ScopedBid | null; price_suggested?: boolean } | null>(null);
  const [lost, setLost] = useState(false);
  const [open, setOpen] = useState<'bid' | 'suggest' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The task changed under an open form, or since the bid. */
  const [moved, setMoved] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const gigId = gig.id;
  const load = useCallback(async () => {
    if (!currentUserId) return null;
    try {
      const next = await deals.getMyBid(gigId);
      if (mounted.current) { setMine(next); setLost(false); }
      return next;
    } catch (failed) {
      if (statusOf(failed) !== 404 && mounted.current) setLost(true);
      return null;
    }
  }, [gigId, currentUserId]);
  useEffect(() => { void load(); }, [load, gig.status, refreshKey]);

  const bid = mine?.bid ?? null;
  const waiting = bid && WAITING.includes(bid.status) ? bid : null;
  const isOpen = gig.status === 'open';
  const setPrice = gig.style === 'set_price';
  const quotes = gig.style === 'quotes';

  /** A change, then the bid as the server has it. A lost answer is decided by what it says now. */
  const run = async (what: string, work: () => Promise<unknown>, said: string, went: (now: deals.ScopedBid | null) => boolean) => {
    if (busy) return;
    setBusy(what); setError(null);
    try {
      await work();
      toast.success(said);
      await load();
      onChanged();
    } catch (failed) {
      const now = await load();
      if (!isRefusal(failed) && now && went(now.bid)) { toast.success(said); onChanged(); } else setError(isRefusal(failed) ? errorText(failed, NOT_CONFIRMED) : NOT_CONFIRMED);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const send = async (terms: deals.BidTerms, note: string, suggesting: boolean) => {
    const before = waiting?.updated_at;
    const data = { amount: terms.bid_amount, message: note.trim() || null, starts_at: terms.starts_at ?? null, ends_at: terms.ends_at ?? null, scope: terms.scope };
    let sent: deals.ScopedBid | null = null;
    try {
      sent = (await askingAdult(() => (waiting ? gigs.updateBid(gigId, waiting.id, data) : gigs.placeBid({ gig_id: gigId, ...data, message: data.message ?? undefined, ...(setPrice && !suggesting ? { at_posted_price: true } : {}) })))).bid;
    } catch (failed) {
      if (isRefusal(failed)) throw failed;
      const now = await load();
      if (!now?.bid || !WAITING.includes(now.bid.status) || now.bid.updated_at === before || Number(now.bid.bid_amount) !== terms.bid_amount) throw failed;
    }
    toast.success(setPrice && !suggesting ? 'They’ll see your yes.' : 'Bid sent.');
    // Its answer is the bid as it stands now: never the old one again, not even for a moment.
    if (sent) { const bid = sent; setMine((was) => ({ ...was, bid })); }
    setOpen(null); setMoved(false);
    await load();
    needsYouChanged(client);
    onChanged();
  };

  const takeBack = async () => {
    if (!waiting || !(await askFirst({ title: quotes ? 'Take your bid back?' : 'Take your offer back?', description: 'The poster won’t see it any more. You can send another while the task is open.', confirmLabel: 'Take it back', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    await run('back', () => gigs.withdrawBid(gigId, waiting.id), setPrice ? 'You took your offer back.' : 'You took your bid back.', (now) => !now || !WAITING.includes(now.status));
  };
  const include = waiting?.counter_include ?? [];
  const accept = () => run('accept', () => gigs.acceptCounter(gigId, String(waiting?.id), include.map((item) => item.key)), 'You said yes. They still pick and pay.', (now) => now?.counter_status === 'accepted');
  const decline = async () => {
    if (!(await askFirst({ title: 'Say no to this change?', description: 'Your own bid stays as you sent it.', confirmLabel: 'Say no', cancelLabel: 'Not now', variant: 'destructive' }))) return;
    await run('decline', () => gigs.declineCounter(gigId, String(waiting?.id)), 'You said no. Your bid stays.', (now) => now?.counter_status === 'declined');
  };

  if (!currentUserId || !me) return null;
  if (!isOpen && !bid && mine) return null;
  const box = 'space-y-3.5 rounded-xl border border-app-border bg-app-surface p-5';
  if (!mine) {
    return <section className={box} aria-label="Your bid">{lost ? <Note>We couldn’t load this. <button type="button" onClick={() => { void load(); }} className={TEXT_BUTTON}>Try again</button></Note> : <p role="status" className="text-[15px] text-app-text-secondary">Loading your bid…</p>}</section>;
  }
  const outdated = !!waiting?.scope_outdated;
  const asks = waiting?.status === 'countered' && waiting.counter_status === 'pending';
  const form = (suggesting: boolean, onCancel: (() => void) | null) => (
    // The task can change under it: what was answered stays, and only what is still asked goes out.
    <BidForm key={`${waiting?.updated_at ?? ''}:${suggesting}`} gig={gig} bid={waiting} suggesting={suggesting} user={me} onCancel={onCancel} onTaskChanged={() => { setMoved(true); onChanged(); }}
      onSent={(terms, note) => send(terms, note, suggesting)} />
  );
  return (
    <section id="your-bid" tabIndex={-1} className={`scroll-mt-20 outline-none ${box}`} aria-label="Your bid" data-testid="scopedBid">
      {moved || outdated ? <InfoCard tone="warn" title={outdated ? (setPrice ? 'The task changed. Check your offer.' : 'The task changed. Check your bid.') : 'The task changed. Check what it includes now.'} line={outdated ? 'The poster can’t take it until you send it again.' : undefined} status testId="bid.moved" /> : null}
      {asks && !open ? (
        <div className="space-y-3" data-testid="bid.asked">
          <h3 className="text-[19px] font-bold leading-6 text-app-text">They ask for {money(waiting.counter_amount)}</h3>
          <p className="text-[15px] text-app-text-secondary">Your bid is {money(waiting.bid_amount)}.</p>
          {include.length ? <p className="text-[15px] leading-6 text-app-text">They also ask you to: <span className="font-semibold">{include.map((item) => item.label).join(' · ')}</span></p> : null}
          {waiting.counter_message ? <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{waiting.counter_message}</blockquote> : null}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={() => { void accept(); }} disabled={busy !== null || offline} className={`flex-1 basis-32 ${FILLED_BUTTON}`} data-testid="bid.accept">{busy === 'accept' ? 'Saving…' : `Accept ${money(waiting.counter_amount)}`}</button>
            <button type="button" onClick={() => { void decline(); }} disabled={busy !== null || offline} className={`flex-1 basis-32 ${QUIET_BUTTON}`} data-testid="bid.decline">{busy === 'decline' ? 'Saving…' : 'Say no'}</button>
          </div>
        </div>
      ) : waiting && !open ? (
        <div className="space-y-3" data-testid="bid.sent">
          <h3 className="text-[19px] font-bold leading-6 text-app-text">{setPrice ? (waiting.is_suggested_price ? `You suggested ${money(waiting.bid_amount)}.` : `You said yes to ${money(waiting.bid_amount)}.`) : `You bid ${money(waiting.bid_amount)}.`}</h3>
          <Sent gig={gig} bid={waiting} />
          {waiting.status === 'pending_payment' ? <Note>They’re booking you now.</Note> : waiting.expires_at && !outdated ? <Note>They have until {pickBy(waiting.expires_at)} to pick.</Note> : null}
          {waiting.status !== 'pending_payment' && isOpen ? (
            <div className="flex flex-wrap gap-2.5">
              {setPrice && waiting.is_suggested_price
                ? <button type="button" onClick={() => setOpen('bid')} disabled={busy !== null} className={`flex-1 basis-40 ${FILLED_BUTTON}`}>Do it for {money(gig.price)} instead</button>
                : <button type="button" onClick={() => setOpen('bid')} disabled={busy !== null} className={`flex-1 basis-40 ${outdated ? FILLED_BUTTON : QUIET_BUTTON}`} data-testid="bid.change">{outdated ? (setPrice ? 'Check your offer' : 'Check your bid') : setPrice ? 'Change it' : 'Change bid'}</button>}
              <button type="button" onClick={() => { void takeBack(); }} disabled={busy !== null || offline} className={`flex-1 basis-32 ${DANGER_BUTTON}`} data-testid="bid.takeBack">{busy === 'back' ? 'Saving…' : 'Take it back'}</button>
            </div>
          ) : null}
        </div>
      ) : bid?.status === 'accepted' ? (
        <>
          <h3 className="text-[19px] font-bold leading-6 text-app-text">You were picked, for {money(bid.bid_amount)}.</h3>
          <Sent gig={gig} bid={bid} />
          <button type="button" onClick={onOpenChat} className={`w-full ${FILLED_BUTTON}`}>Open chat</button>
        </>
      ) : !isOpen ? <p className="text-[15px] text-app-text-secondary">Someone else was picked for this one.</p>
        : bid?.status === 'rejected' && !setPrice ? <p className="text-[15px] text-app-text-secondary">They passed on your {money(bid.bid_amount)} bid.</p>
          : setPrice && !open ? (
            <>
              {bid?.status === 'rejected' && bid.is_suggested_price ? <Note>They passed on {money(bid.bid_amount)}. You can still do it for {money(gig.price)}.</Note> : null}
              <button type="button" onClick={() => setOpen('bid')} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="bid.yes">I’ll do it for {money(gig.price)}</button>
              {mine.price_suggested ? null : <button type="button" onClick={() => setOpen('suggest')} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="bid.suggest">Suggest a different price</button>}
            </>
          ) : (
            <>
              {form(open === 'suggest', setPrice || waiting ? () => setOpen(null) : null)}
              <Note>Have questions? You can <button type="button" onClick={onOpenChat} className={`min-h-[28px] rounded font-semibold text-primary-600 hover:underline ${FOCUS}`}>send up to 3 messages</button> before bidding.</Note>
            </>
          )}
      {offline && waiting ? <Note>{OFFLINE_NOT_SENT}</Note> : null}
      {error ? <p role="alert" className="text-[15px] font-semibold text-red-600">{error}</p> : null}
    </section>
  );
}
