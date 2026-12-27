'use client';

// "Change who can see it", on the seller's page of either kind (drawing 42; contract 08, section 7). First what ends, in the server's words. Looking changes nothing, and
// neither does the form that comes next, until its own last button.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useAudienceChange } from '@/lib/takenCareOf';
import { Caption, InfoCard, Note, SheetButtons } from '../parts';
import { NOT_LOADED, isRefusal, reasonOf } from '../words';
import { CHANGE_OFF, handReplacing, isChangeOff } from './replacing';

const Part = ({ title, lines, testId }: { title: string; lines: string[]; testId: string }) => (lines.length ? (
  <section aria-label={title} className="space-y-1.5" data-testid={testId}><Caption>{title}</Caption><ul className="space-y-1.5 px-1 text-[15px] leading-6 text-app-text">{lines.map((line) => <li key={line} className="break-words">{line}</li>)}</ul></section>
) : null);

function Body({ id, from, to, onClose }: { id: string; from: privateItems.ItemRef; to: privateItems.Audience; onClose: () => void }) {
  const router = useRouter();
  const [read, setRead] = useState<privateItems.AudienceReview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(null);
    privateItems.reviewAudience(from, to).then((next) => { if (current) setRead(next); }, (error) => { if (current) setFailed(isChangeOff(error) ? CHANGE_OFF : isRefusal(error) ? reasonOf(error) : NOT_LOADED); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what it is about
  }, [from.type, from.id, to, round]);
  const go = () => { if (!read || read.problems.length) return; handReplacing(read); onClose(); router.push('/app/marketplace?create=true'); };
  return (
    <div className="space-y-4" data-testid="changeAudience">
      <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{read?.title ?? 'Who can see it'}</h2>
      {failed ? <InfoCard tone="warn" title={failed} status><button type="button" onClick={() => setRound((n) => n + 1)} className={`-ml-2 ${TEXT_BUTTON}`}>Try again</button></InfoCard>
        : !read ? <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p> : (
          <>
            <Part title="What ends" lines={read.ends} testId="changeAudience.ends" />
            <Part title="What changes" lines={read.changes} testId="changeAudience.changes" />
            <Part title="What stays" lines={read.stays} testId="changeAudience.stays" />
            <Note>{read.photos_note}</Note>
          </>
        )}
      <SheetButtons>
        {read?.problems.map((one) => <InfoCard key={one.line} tone="warn" title={one.line} status testId="changeAudience.problem" />)}
        <button type="button" onClick={go} disabled={!read || read.problems.length > 0} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="changeAudience.go">{read?.button ?? 'Review it'}</button>
        <button type="button" onClick={onClose} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="changeAudience.keep">Keep it as it is</button>
      </SheetButtons>
    </div>
  );
}

export default function ChangeAudience({ from, className = '' }: { from: privateItems.ItemRef; className?: string }) {
  const { on } = useAudienceChange();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <div className={className}>
      <button type="button" onClick={() => setOpen(true)} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="changeAudience.open">Change who can see it</button>
      <DecisionSheet onClose={() => setOpen(false)} opened={open ? { kind: 'other', name: 'change-audience', body: (id) => <Body id={id} from={from} to={from.type === 'listing' ? 'private' : 'public'} onClose={() => setOpen(false)} /> } : null} />
    </div>
  );
}
