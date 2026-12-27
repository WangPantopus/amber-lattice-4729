'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dealHolds } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { InfoCard, Lines } from '../parts';
import { NOT_CONFIRMED, isRefusal, reasonOf } from '../words';
import { allowPath, hoursPath } from './paths';

/** What it may do by itself for this search, on the search's page: the way to allow it, or what is allowed with "Take this back" right beside it. */
export default function TakeBack({ dealId, permission, opens = false, done = 'Taken back. I ask you before I agree to anything.', onChanged }: { dealId: string; permission: dealHolds.HoldPermission; /** The card leads to its page. */ opens?: boolean; /** What is said once it is. */ done?: string; onChanged: () => void }) {
  const router = useRouter();
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { take_back: back, hours } = permission;
  const take = async () => {
    if (!back || busy || !(await askFirst({ title: back.confirm.title, description: back.confirm.body, confirmLabel: back.confirm.yes, cancelLabel: back.confirm.no }))) return;
    setBusy(true); setProblem(null);
    // It can be pressed again and changes nothing the second time, so a lost answer is simply said.
    try { await dealHolds.takeBackHold(dealId); toast.success(done); } catch (error) { setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); } finally { setBusy(false); onChanged(); }
  };
  return (
    <div className="space-y-2.5" data-testid="deal.permission" data-state={permission.state}>
      <InfoCard tone={permission.state === 'none' ? 'plain' : 'info'} title={permission.title} line={permission.line} href={opens ? allowPath(dealId) : null} testId="deal.permission.card" />
      {hours ? <Lines rows={[{ label: 'Hours', value: hours.change ? <>{hours.text}<span className="sr-only">. {hours.change.label}</span></> : hours.text, onPress: hours.change ? () => router.push(hoursPath(dealId, true)) : undefined, testId: 'deal.permission.hours' }]} /> : null}
      {back ? <button type="button" onClick={() => { void take(); }} disabled={busy || offline} className={`w-full ${QUIET_BUTTON}`} data-testid="deal.permission.takeBack">{busy ? 'Saving…' : back.label}</button> : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="deal.permission.problem" /> : null}
    </div>
  );
}
