'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useCrewAccess, type CrewScope } from './useCrewAccess';
import { useTurns } from '../newest';
import { Users } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Choice, Problem, crewButton, quietButton, secondaryButton } from '../parts';

/** Homes this crew worked for that said they want to hear when it is back: which of them hear about this day. A street, the work and a date, never a name or an address. */
export default function PastCustomers({ dayId, businessId, choose, board, refresh }: { board: CrewScope; businessId: string; dayId: string; /** Opened to choose at once. */ choose: boolean; refresh: () => Promise<crewDays.CrewDayDetail | null> }) {
  const { ask, current, revoke } = useCrewAccess(board.revoke, board.current);
  const turns = useTurns();
  const [now, setNow] = useState<crewDays.CrewDayPastCustomers | null>(null);
  const [behind, setBehind] = useState(false);
  const [choosing, setChoosing] = useState(choose);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    const latest = turns.begin();
    try {
      const list = await ask(() => crewDays.pastCustomers(dayId), isServerBehind);
      if (!latest()) return;
      setNow(list);
      setPicked((before) => before.filter((id) => list.homes.some((home) => home.id === id)));
    } catch (error) {
      if (!current() || !latest()) return;
      setNow(null);
      setPicked([]);
      if (isServerBehind(error)) setBehind(true);
      else setProblem(apiError(error).message);
    }
  }, [dayId, ask, current, turns]);
  useEffect(() => { void load(); }, [load]);
  // Whoever came to choose lands here, below the link and its buttons.
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = now !== null;
  useEffect(() => { if (choose && ready) { heading.current?.scrollIntoView({ block: 'start' }); heading.current?.focus({ preventScroll: true }); } }, [choose, ready]);
  // A server from before the homes' yes would write to every past customer: then nobody is offered here.
  if (behind) return choose || choosing ? <section aria-labelledby="crew-day-past"><h3 id="crew-day-past" className="text-base font-bold leading-6 text-app-text">Past customers nearby</h3><p role="status" className="mt-1 text-sm leading-5 text-app-text-secondary">Choosing who hears isn&apos;t ready yet. Please try again in a little while.</p></section> : null;
  const homes = now?.homes ?? [];
  const all = homes.length > 0 && picked.length === homes.length;
  const invite = async () => {
    if (busy || !now || !current()) return;
    if (!picked.length) { setProblem('Choose at least one home.'); return; }
    setBusy(true);
    setProblem('');
    try {
      turns.settle();
      const { crew_day: day, result } = await ask(() => crewDays.inviteChosen(dayId, picked), isServerBehind);
      if (day.id !== dayId || day.business_user_id !== businessId || day.can_edit !== true) { revoke(); return; }
      setNow(null);
      setPicked([]);
      setChoosing(false);
      const fresh = await refresh();
      if (!current()) return;
      if (fresh?.can_edit !== true || fresh.can.share !== true) {
        setProblem('Refresh to check who has already heard about this day.');
        return;
      }
      toast[result.invited ? 'success' : 'info'](`${result.text.replace(/\.$/, '')}.`);
      await load();
      if (current()) heading.current?.focus();
    } catch (error) {
      if (current()) {
        if (isServerBehind(error)) { setNow(null); setPicked([]); setBehind(true); }
        else { setNow(null); setPicked([]); setProblem(apiError(error).message); }
      }
    } finally { if (current()) setBusy(false); }
  };
  return (
    <section className="space-y-3" aria-labelledby="crew-day-past">
      <h3 id="crew-day-past" ref={heading} tabIndex={-1} className="scroll-mt-4 outline-none text-base font-bold leading-6 text-app-text">Past customers nearby</h3>
      {!now ? !problem && <p role="status" className="text-sm leading-5 text-app-text-secondary">Looking who asked to hear from you…</p>
        : !homes.length ? <div><p className="text-sm font-semibold leading-5 text-app-text">{now.empty_title}</p><p className="mt-0.5 text-sm leading-5 text-app-text-secondary">{now.empty_text}</p></div>
        : <p className="text-sm leading-5 text-app-text-secondary">{homes.length === 1 ? '1 home you’ve worked for asked to hear from you and is close enough.' : `${homes.length} homes you’ve worked for asked to hear from you and are close enough.`} Each hears once about this day.</p>}
      {homes.length > 0 && !choosing && <button type="button" className={secondaryButton} onClick={() => { setChoosing(true); heading.current?.focus({ preventScroll: true }); }}><Users className="h-4 w-4 flex-none" aria-hidden />Choose who to invite</button>}
      {homes.length > 0 && choosing && (
        <fieldset disabled={busy} className="space-y-2">
          <legend className="sr-only">Who hears about this day?</legend>
          {homes.map((home) => <Choice key={home.id} crew type="checkbox" checked={picked.includes(home.id)} onChange={() => { setProblem(''); setPicked(picked.includes(home.id) ? picked.filter((id) => id !== home.id) : [...picked, home.id]); }} title={home.street_text} detail={`${home.service_text}. ${home.last_text}`} />)}
          {homes.length > 1 && <button type="button" className={`${quietButton} -ml-3`} onClick={() => { setProblem(''); setPicked(all ? [] : homes.map((home) => home.id)); }}>{all ? 'Choose nobody' : `Choose all ${homes.length}`}</button>}
        </fieldset>
      )}
      <Problem>{problem}</Problem>
      {!now && problem && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => { setProblem(''); void load(); }}>Try again</button>}
      {homes.length > 0 && choosing && <button type="button" className={crewButton} disabled={busy} onClick={() => void invite()}><Busy on={busy}>{picked.length ? `Invite ${picked.length} ${picked.length === 1 ? 'home' : 'homes'}` : 'Invite'}</Busy></button>}
    </section>
  );
}
