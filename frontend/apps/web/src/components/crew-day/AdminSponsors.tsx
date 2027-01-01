'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from './lostTap';
import { Busy, Card, Problem, Rows, dollars, quietButton, secondaryButton } from './parts';

type Sponsor = crewDays.AdminCrewSponsor;
type Sponsors = crewDays.AdminCrewSponsors;
type Unsettled = crewDays.AdminCrewUnsettledCredit;
type Day = Pick<crewDays.AdminCrewDayDetail['day'], 'id' | 'title' | 'date_text' | 'status'>;
type Check = ReturnType<typeof askingAs>;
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

function Ledger({ item, check }: { item: Sponsor; check: Check }) {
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
      </div>)}
      {item.entries.length > 0 && <details>
        <summary className={summary}>Staff records</summary>
        <ul className="divide-y divide-app-border">{item.entries.map((entry, index) => <li key={index} className={`${text} break-words py-2`}>
          {[time(entry.at), entry.kind, dollars(entry.cents), entry.ref, entry.note].filter(Boolean).join(' · ')}
        </li>)}</ul>
      </details>}
      <Report id={item.id} check={check} />
    </div>
  </details>;
}

async function optional<T>(read: () => Promise<T>) {
  try { return await read(); }
  catch (error) { if (apiError(error).status === 404) return null; throw error; }
}

/** Both lists are private. A server may expose the season credits independently of sponsors. */
export default function AdminSponsors({ day }: { day?: Day }) {
  const [person] = useState(() => personOf(null));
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
  return <>
    {credits.length > 0 && <Card title="Credits to settle">
      {credits.map((one) => <div key={one.id} className="space-y-2 border-t border-app-border py-3">
        <p className={text}>{one.text}</p>
        <p className={text}>{one.kind === 'season' ? 'Season plan' : one.payer_name} · {time(one.since)}</p>
        {one.crew_day_id && <Link className={quietButton} href={dayUrl(one.crew_day_id) + (one.booking_id ? `#visit-${one.booking_id}` : '')}>Review the day</Link>}
      </div>)}
    </Card>}
    {page && <Card title={day ? 'Sponsor for this day' : 'Crew Day sponsors'}>
      {page.text && <p className={text}>{page.text}</p>}
      {!day && <p className={text}>Open a day to check its sponsor terms.</p>}
      {sponsors.map((item) => <Ledger key={item.id} item={item} check={check} />)}
    </Card>}
  </>;
}
