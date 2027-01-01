'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from './lostTap';
import { Busy, Card, Choice, Field, Problem, Rows, TextArea, TextInput, dollars, quietButton, secondaryButton } from './parts';

type Sponsor = crewDays.AdminCrewSponsor;
type Sponsors = crewDays.AdminCrewSponsors;
type Unsettled = crewDays.AdminCrewUnsettledCredit;
type Day = Pick<crewDays.AdminCrewDayDetail['day'], 'id' | 'title' | 'date_text' | 'status'>;
type Check = ReturnType<typeof askingAs>;
type SponsorAction = keyof Sponsor['can'];
type Decision =
  | { kind: 'create'; day: Day; page: Sponsors }
  | { kind: SponsorAction; item: Sponsor }
  | { kind: 'fraud'; item: Sponsor; credit: Sponsor['credits'][number] }
  | { kind: 'settle'; one: Unsettled; how: 'paid' | 'given_up' };
const labels = {
  create: 'Add a sponsor', paid: 'Record the payment', returned: 'Record money returned',
  taken_back: 'Record a bank reversal', stop: 'Stop new credits', finish: 'End sponsorship',
  fraud: 'Confirm fraud', settle: 'Record a settlement',
};
const text = 'text-sm leading-5 text-app-text-strong';
const summary = 'cursor-pointer py-2 text-sm font-semibold text-app-text';
const dayUrl = (id: string) => `/app/admin/crew-days/d/${encodeURIComponent(id)}`;
const time = (value: string) => new Date(value).toLocaleString();
const unavailable = 'We could not check this right now.';

function Sums({ sums }: { sums: crewDays.AdminCrewSponsorSums }) {
  return <Rows rows={[
    { label: 'Price', value: dollars(sums.price_cents) },
    { label: 'Credits for homes', value: dollars(sums.credits_cents) },
    { label: 'Crew bonuses', value: dollars(sums.bonuses_cents) },
    { label: sums.collection_estimate ? 'Estimated collection cost' : 'Collection cost', value: dollars(sums.collection_cents) },
    { label: 'Coordination', value: dollars(sums.coordination_cents) },
    { label: 'Left for Pantopus', value: dollars(sums.left_cents), strong: true },
  ]} />;
}

/** Only the aggregate report returned by the report endpoint belongs in this section. */
function Report({ id, check }: { id: string; check: Check }) {
  const [report, setReport] = useState<crewDays.AdminCrewSponsorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const read = async () => {
    if (report) { setReport(null); return; }
    setBusy(true);
    setProblem('');
    try { setReport((await check(() => crewDays.adminSponsorReport(id))).report); }
    catch (error) { setProblem(apiError(error).message); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2">
    <button type="button" className={secondaryButton} disabled={busy} aria-expanded={Boolean(report)} onClick={() => void read()}>
      <Busy on={busy}>{report ? 'Close report' : 'View sponsor report'}</Busy>
    </button>
    <Problem>{problem}</Problem>
    {report && <Card title={report.payer_name}>
      <p className={text}>{[report.day?.title, report.day?.date_text, report.ended ? 'Final report' : 'So far'].filter(Boolean).join(', ')}</p>
      <Rows rows={report.lines.map((line) => ({ label: line.label, value: dollars(line.amount_cents) }))} />
      <p className={text}>{report.text}</p>
    </Card>}
  </div>;
}

function Ledger({ item, check, choose, ready }: { item: Sponsor; check: Check; choose: (choice: Decision) => void; ready: boolean }) {
  const { day, credits, money, places } = item;
  return <details className="border-t border-app-border py-2">
    <summary className={summary}>{[item.payer_name, day?.title, day?.date_text].filter(Boolean).join(', ')}</summary>
    <div className="space-y-3">
      <p className={text}>{item.text}</p>
      {day && <Link href={dayUrl(day.id)} className={quietButton}>Open the day</Link>}
      <Sums sums={item.sums} />
      <Rows rows={[
        { label: 'Received', value: dollars(money.received_cents) },
        { label: 'Returned', value: dollars(money.returned_cents) },
        { label: 'Covered', value: dollars(money.covered_cents) },
        { label: 'Used', value: dollars(money.used_cents) },
        { label: 'Promised', value: dollars(money.promised_cents) },
        { label: 'Due back', value: dollars(money.due_back_cents), strong: true },
      ]} />
      {money.result_text && <p className={text}>{money.result_text}</p>}
      <p className={text}>{places.all} places. {places.free} free, {places.promised} promised, {places.used} used, {places.taken_back} taken back.</p>
      {credits.map((credit) => <div key={credit.id} className="space-y-1 rounded-xl border border-app-border p-3">
        <p className={text}>{credit.home} · {credit.state}</p>
        {credit.reason && <p className={text}>{credit.reason}</p>}
        {credit.home_sent_at && <p className={text}>Home credit sent {time(credit.home_sent_at)}</p>}
        {credit.crew_sent_at && <p className={text}>Crew bonus sent {time(credit.crew_sent_at)}</p>}
        {credit.waits && <p className={text}>Automatic payment pending.</p>}
        {credit.to_settle && <p className={text}>A staff member needs to settle this credit in the queue.</p>}
        {credit.sign && <p className={text}>Check needed. {credit.sign} This alone does not establish fraud.</p>}
        {['claimed', 'used'].includes(credit.state) && <button className={quietButton} type="button"
          onClick={() => choose({ kind: 'fraud', item, credit })}>Review for fraud</button>}
      </div>)}
      {item.entries.length > 0 && <details>
        <summary className={summary}>Staff records</summary>
        <ul className="divide-y divide-app-border">{item.entries.map((entry, index) => <li key={index} className={`${text} break-words py-2`}>
          {[time(entry.at), entry.kind, dollars(entry.cents), entry.ref, entry.note].filter(Boolean).join(' · ')}
        </li>)}</ul>
      </details>}
      <div className="flex flex-wrap gap-2">
        {(['paid', 'stop', 'finish', 'returned', 'taken_back'] as const).map((kind) =>
          item.can?.[kind] === true && (kind !== 'paid' || ready) && <button key={kind} type="button"
            className={`${secondaryButton} !w-auto`} onClick={() => choose({ kind, item })}>{labels[kind]}</button>)}
      </div>
      <Report id={item.id} check={check} />
    </div>
  </details>;
}

const matches = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Re-read the private record and the specific permission. A changed answer requires a new review. */
async function stillCurrent(action: Decision, check: Check) {
  if (action.kind === 'settle') {
    const { credits } = await check(crewDays.adminUnsettledCredits);
    return matches(credits.find((one) => one.id === action.one.id), action.one);
  }
  if (action.kind === 'create') {
    const { day } = await check(() => crewDays.adminDay(action.day.id));
    const latest = await check(crewDays.adminSponsors);
    return day.id === action.day.id && day.status === action.day.status && day.title === action.day.title && day.date_text === action.day.date_text
      && latest.text === null && matches(latest.terms, action.page.terms) && matches(latest.sums, action.page.sums)
      && !latest.sponsors.some((item) => item.day?.id === day.id);
  }
  const { sponsor } = await check(() => crewDays.adminSponsor(action.item.id));
  if (!matches(sponsor, action.item)) return false;
  if (action.kind === 'fraud') return sponsor.credits.some((one) => one.id === action.credit.id && ['claimed', 'used'].includes(one.state));
  if (action.kind === 'paid' && (await check(crewDays.adminSponsors)).text !== null) return false;
  return sponsor.can?.[action.kind] === true;
}

const cents = (value: string) => /^\d{1,8}$/.test(value) && Number(value) <= 10000000 ? Number(value) : -1;

function RecordDecision({ action, check, close }: { action: Decision; check: Check; close: () => void }) {
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [cost, setCost] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [locked, setLocked] = useState(false);
  const [sameReceipt, setSameReceipt] = useState(false);
  const sending = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const { kind } = action;
  const bank = kind === 'paid' || kind === 'returned' || kind === 'taken_back';
  const needsNote = kind === 'stop' || kind === 'fraud' || kind === 'settle';
  const sum = cents(amount);
  const fee = cents(cost);
  const ref = reference.trim();
  const reason = note.trim();
  const label = labels[kind];
  const exact = action.kind === 'paid' ? action.item.terms.price_cents : action.kind === 'returned' ? action.item.money.due_back_cents : null;
  const subject = action.kind === 'create' ? [action.day.title, action.day.date_text].join(', ')
    : action.kind === 'settle' ? action.one.text
    : [action.item.payer_name, action.item.day?.title, action.item.day?.date_text, action.kind === 'fraud' && action.credit.home].filter(Boolean).join(', ');
  const effect = action.kind === 'settle'
    ? action.how === 'paid' ? 'The home already received this money another way. This only records it.' : 'The home gave up this credit. Its share goes back to the payer.'
    : kind === 'fraud' ? 'This home loses this sponsor’s credit. A matching card number alone is insufficient.'
    : kind === 'taken_back' ? 'The bank took this money back. New credits stop.'
    : kind === 'stop' ? 'New credits stop. Existing promises remain.'
    : kind === 'finish' ? 'This ends the sponsorship and calculates what is due back.'
    : kind === 'create' ? 'Homes may see this name once the sponsor’s payment is recorded.'
    : kind === 'paid' ? 'Only record money that has already arrived. This can make credits available.'
    : 'Only record money that has already gone back to the sponsor.';
  const valid = (!needsNote || reason.length >= 3) && (kind !== 'create' || (agreed && name.trim().length >= 2))
    && (kind !== 'fraud' || agreed) && (!bank || (sum > 0 && (exact === null || sum === exact) && /^[\w .:/#-]{3,100}$/.test(ref)))
    && (kind !== 'paid' || (fee >= 0 && fee <= sum))
    && (action.kind !== 'taken_back' || sum <= action.item.money.received_cents - action.item.money.returned_cents);
  const record = async () => {
    if (!valid || sending.current || (locked && !sameReceipt)) return;
    sending.current = true;
    setProblem('');
    setBusy(true);
    const ask: Check = (read) => check(() => {
      if (!active.current) throw new Error('This review is closed.');
      return read();
    });
    let sent = false;
    try {
      if (!await stillCurrent(action, ask)) {
        setSameReceipt(false);
        setProblem('This record changed. Close and review it again.');
        setLocked(true);
        return;
      }
      const message = [subject, effect, kind === 'create' && name.trim(), bank && `${dollars(sum)} · ${ref}`,
        kind === 'paid' && `Collection cost ${dollars(fee)}`, reason, `${label}? This cannot be undone.`].filter(Boolean).join('\n\n');
      if (!active.current || !window.confirm(message)) return;
      sent = true;
      switch (action.kind) {
        case 'create': await ask(() => crewDays.adminSponsorCreate({ crew_day_id: action.day.id, payer_name: name.trim(), crew_agreed: true })); break;
        case 'paid': await ask(() => crewDays.adminSponsorPaid(action.item.id, { cents: sum, collection_cents: fee, ref })); break;
        case 'returned': await ask(() => crewDays.adminSponsorReturned(action.item.id, { cents: sum, ref })); break;
        case 'taken_back': await ask(() => crewDays.adminSponsorTakenBack(action.item.id, { cents: sum, ref })); break;
        case 'stop': await ask(() => crewDays.adminSponsorStop(action.item.id, reason)); break;
        case 'finish': await ask(() => crewDays.adminSponsorFinish(action.item.id)); break;
        case 'fraud': await ask(() => crewDays.adminSponsorFraud(action.item.id, action.credit.id, reason)); break;
        case 'settle': {
          const answer = await ask(() => crewDays.adminSettleCredit(action.one.id, action.how, reason));
          if (answer.settled !== true || answer.how !== action.how) throw new Error('Check the credit again.');
          break;
        }
      }
      if (active.current) close();
    } catch (error) {
      const { message, status } = apiError(error);
      if (!active.current) return;
      if (status === 401 || status === 403) { close(); return; }
      const unknown = sent && (!status || status >= 500);
      setSameReceipt(unknown && bank);
      setProblem(!unknown ? message : bank
        ? 'The result is unknown. Check the record before trying again with the same bank reference.'
        : 'The result is unknown. Close and check the record before making another decision.');
      if (unknown || status !== 422) setLocked(true);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return <BottomSheet open title={label} onClose={() => { if (!sending.current) close(); }} tall>
    <div className="space-y-3 pb-4">
      <p className="break-words font-semibold text-app-text">{subject}</p>
      <p className={text}>{effect}</p>
      {action.kind === 'create' && action.page.sums && <>
        <Sums sums={action.page.sums} />
        <Field label="Sponsor name for homes">{(p) => <TextInput {...p} value={name} maxLength={60} disabled={busy || locked}
          onChange={(e) => { setName(e.target.value); setAgreed(false); }} />}</Field>
        <Choice type="checkbox" title="The crew agreed to this sponsor and these terms" checked={agreed} disabled={busy || locked} onChange={() => setAgreed(!agreed)} />
      </>}
      {bank && <>
        <Field label="Amount in cents" hint={exact === null ? 'As recorded by the bank.' : `Enter ${exact} cents (${dollars(exact)}).`}>
          {(p) => <TextInput {...p} inputMode="numeric" value={amount} disabled={busy || locked} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
        {kind === 'paid' && <Field label="Cost of collection in cents" hint="Enter zero if there was no cost.">
          {(p) => <TextInput {...p} inputMode="numeric" value={cost} disabled={busy || locked} onChange={(e) => setCost(e.target.value)} />}
        </Field>}
        <Field label="Bank reference" hint="Use the same reference if you try again. Do not enter account numbers.">
          {(p) => <TextInput {...p} autoComplete="off" value={reference} maxLength={100} disabled={busy || locked} onChange={(e) => setReference(e.target.value)} />}
        </Field>
      </>}
      {needsNote && <Field label={kind === 'fraud' ? 'What you verified' : 'Staff note'} hint="At least 3 characters.">
        {(p) => <TextArea {...p} rows={3} value={note} maxLength={200} disabled={busy || locked} onChange={(e) => setNote(e.target.value)} />}
      </Field>}
      {kind === 'fraud' && <Choice type="checkbox" title="I independently verified fraud on this credit" checked={agreed} disabled={busy || locked} onChange={() => setAgreed(!agreed)} />}
      <Problem>{problem}</Problem>
      {(!locked || sameReceipt) && <button type="button" className={secondaryButton} disabled={busy || !valid} onClick={() => void record()}><Busy on={busy}>{sameReceipt ? 'Check again with this reference' : label}</Busy></button>}
      <button type="button" className={quietButton} disabled={busy} onClick={close}>Close and refresh</button>
    </div>
  </BottomSheet>;
}

async function optional<T>(read: () => Promise<T>) {
  try { return await read(); }
  catch (error) { if (apiError(error).status === 404) return null; throw error; }
}

/** Both lists are private. A server may expose the season credits independently of sponsors. */
export default function AdminSponsors({ day }: { day?: Day }) {
  const [person] = useState(() => personOf(null));
  const [choice, choose] = useState<Decision | null>(null);
  const [page, setPage] = useState<Sponsors | null>(null);
  const [credits, setCredits] = useState<Unsettled[]>([]);
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  const active = useRef(false);
  const mine = useCallback(() => active.current && isPerson(null, person), [person]);
  const reload = () => setRound((now) => now + 1);
  useEffect(() => {
    let live = true;
    active.current = true;
    const hide = () => {
      if (mine()) return;
      live = false;
      choose(null);
      setPage(null);
      setCredits([]);
      setProblem('Your sign-in changed. Reload the page to check access.');
    };
    window.addEventListener('storage', hide);
    window.addEventListener('focus', hide);
    const check = askingAs(() => live && mine());
    Promise.all([
      check(() => optional(crewDays.adminSponsors)),
      day?.id ? null : check(() => optional(crewDays.adminUnsettledCredits)),
    ]).then(([result, waiting]) => {
      if (!live) return;
      setPage(result);
      setCredits(waiting?.credits ?? []);
      setProblem('');
    }).catch((error) => {
      if (!live) return;
      setPage(null);
      setCredits([]);
      setProblem(apiError(error).message || unavailable);
    });
    return () => {
      live = false;
      active.current = false;
      window.removeEventListener('storage', hide);
      window.removeEventListener('focus', hide);
    };
  }, [day?.id, mine, round]);
  if (problem) return <Card title="Sponsors and credits">
    <Problem>{problem}</Problem>
    <button type="button" className={secondaryButton} onClick={reload}>Refresh</button>
  </Card>;
  const sponsors = page?.sponsors.filter((item) => !day || item.day?.id === day.id) ?? [];
  const check: Check = (read) => askingAs(mine)(read);
  if (!page && !credits.length) return null;
  const ready = Boolean(page && page.terms && page.sums && page.text === null);
  const close = () => {
    choose(null);
    setPage(null);
    setCredits([]);
    reload();
  };
  return <>
    {credits.length > 0 && <Card title="Credits to settle">
      {credits.map((one) => <div key={one.id} className="space-y-2 border-t border-app-border py-3">
        <p className={text}>{one.text}</p>
        <p className={text}>{one.kind === 'season' ? 'Season plan' : one.payer_name} · {time(one.since)}</p>
        {one.crew_day_id && <Link className={quietButton} href={dayUrl(one.crew_day_id) + (one.booking_id ? `#visit-${one.booking_id}` : '')}>Review the day</Link>}
        <div className="flex flex-wrap gap-2">
          {(['paid', 'given_up'] as const).map((how) => <button type="button" key={how} className={`${secondaryButton} !w-auto`}
            onClick={() => choose({ kind: 'settle', one, how })}>{how === 'paid' ? 'Paid another way' : 'Home gave up the credit'}</button>)}
        </div>
      </div>)}
    </Card>}
    {page && <Card title={day ? 'Sponsor for this day' : 'Crew Day sponsors'}>
      {page.text && <p className={text}>{page.text}</p>}
      {!day && <p className={text}>Open a day to check its sponsor terms.</p>}
      {day && !sponsors.length && ready && page.sums && ['draft', 'awaiting_crew', 'pending_review', 'open'].includes(day.status)
        && <div className="space-y-3"><Sums sums={page.sums} />
          <button type="button" className={secondaryButton} onClick={() => choose({ kind: 'create', day, page })}>Add a sponsor</button>
        </div>}
      {sponsors.map((item) => <Ledger key={item.id} item={item} check={check} choose={choose} ready={ready} />)}
    </Card>}
    {choice && <RecordDecision action={choice} check={check} close={close} />}
  </>;
}
