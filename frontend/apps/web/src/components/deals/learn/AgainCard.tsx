'use client';

// "Would you choose this again?" (drawing 66; contract 10, section 3), once after something is finished. A tap on Yes or No is the
// answer; the reasons are extra. No answer means nothing, and something that went wrong has a way of its own.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Choice, InfoCard } from '../parts';
import { FIND_ITEM_PATH, FIND_WORK_PATH } from '../paths';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import { backTo, useLearningChanged } from './learning';
import { keepRepeat } from './handed';
import { REPEAT_TASKS_PATH } from './paths';

export default function AgainCard({ again, onAnswered }: { again: dealLearning.Again; /** Answered on this visit: it stays there. */ onAnswered?: () => void }) {
  const router = useRouter();
  const offline = !useOnlineStatus().isOnline;
  const changed = useLearningChanged();
  /** As the server has it: the list may already ask about something else. */
  const [mine, setMine] = useState(again);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const said = mine.answer;
  const send = async (answer: 'yes' | 'no', reasons: string[]) => {
    if (busy) return;
    setBusy(true); setProblem(null);
    const at = document.activeElement as HTMLElement | null;
    try { setMine(await dealLearning.answerAgain({ type: mine.type, id: mine.id, answer, reasons })); onAnswered?.(); } catch (error) {
      if (codeOf(error) === 'NOTHING_TO_ANSWER') { setGone(true); await changed(); return; }
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally { setBusy(false); backTo(at); }
  };
  const takeBack = async () => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try { await dealLearning.takeBackAgain(mine.type, mine.id); setMine({ ...mine, answer: null, repeat: null }); } catch (error) { setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); } finally { setBusy(false); }
  };
  const repeat = () => {
    if (!mine.repeat) return;
    // The terms go along in memory: they may hold what only this person may see.
    keepRepeat(mine.repeat.role, mine.repeat.terms, mine.repeat.repeat);
    router.push(mine.repeat.role === 'poster' ? REPEAT_TASKS_PATH : `${mine.repeat.role === 'helper' ? FIND_WORK_PATH : FIND_ITEM_PATH}?repeat=1`);
  };
  const trouble = webPathForAppLink(mine.problem?.link);
  return (
    <section aria-labelledby="again" className="mt-3 space-y-3 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="again" data-answer={said?.answer ?? 'none'}>
      <div>
        <h3 id="again" className="text-[17px] font-bold leading-6 text-app-text">{mine.title}</h3>
        <p className="break-words text-[15px] leading-6 text-app-text-secondary">{mine.about}</p>
      </div>
      <div className="flex flex-wrap gap-2">{mine.answers.map((one) => <button key={one.answer} type="button" aria-pressed={said?.answer === one.answer} onClick={() => { void send(one.answer, said?.answer === one.answer ? said.reasons : []); }} disabled={busy || offline} className={`flex-1 basis-28 ${QUIET_BUTTON} ${said?.answer === one.answer ? '!border-2 !border-primary-600 !bg-primary-50 !text-primary-700' : ''}`} data-testid={`again.${one.answer}`}>{one.label}</button>)}</div>
      {said ? (
        <div role="group" aria-label={mine.reasons_title[said.answer]} className="space-y-2" data-testid="again.reasons">
          <p className="text-[15px] font-semibold leading-6 text-app-text">{mine.reasons_title[said.answer]} <span className="font-normal text-app-text-secondary">You don’t have to say.</span></p>
          {mine.reasons[said.answer].map((one) => <Choice key={one.id} on={said.reasons.includes(one.id)} disabled={busy || offline} title={one.label} onChange={(on) => { void send(said.answer, on ? [...said.reasons, one.id] : said.reasons.filter((id) => id !== one.id)); }} testId={`again.reason.${one.id}`} />)}
        </div>
      ) : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="again.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <p className="text-[14px] leading-5 text-app-text-secondary">{mine.line}</p>
      <div className="flex flex-wrap gap-x-3">
        {mine.repeat ? <button type="button" onClick={repeat} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="again.repeat">{mine.repeat.label}</button> : null}
        {said ? <button type="button" onClick={() => { void takeBack(); }} disabled={busy || offline} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="again.takeBack">Take my answer back</button> : null}
        {mine.problem && trouble ? <Link href={trouble} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="again.trouble">{mine.problem.label}</Link> : null}
      </div>
    </section>
  );
}
