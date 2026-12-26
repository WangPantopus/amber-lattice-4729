'use client';

// The owner's part of a search that can be shared at home (drawing 48A; contract 11, section 4): a tap does it, at once and without reading
// the instructions again. Who joined is theirs alone to read.

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { homeSearches } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { toast } from '@/components/ui/toast-store';
import { InfoCard } from '../parts';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import WhoseSearch from './WhoseSearch';

export default function HomeShare({ dealId, household, onChanged }: { dealId: string; household: homeSearches.HouseholdShare; onChanged: () => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  /** What was tapped, until the page says how it stands. */
  const [sending, setSending] = useState<homeSearches.Whose | null>(null);
  /** What the server answered, until the page is read again. */
  const [said, setSaid] = useState<homeSearches.Whose | null>(null);
  useEffect(() => { setSaid(null); }, [household.choice]);
  const [problem, setProblem] = useState<string | null>(null);
  const change = async (next: homeSearches.Whose) => {
    if (sending || next === (said ?? household.choice)) return;
    setSending(next); setProblem(null);
    try {
      const answer = await homeSearches.shareAtHome(dealId, next === 'home');
      setSaid(answer.household?.choice ?? next);
      if (next === 'me') toast.success('Just yours now. Nobody at home sees it any more.');
    } catch (error) {
      if (codeOf(error) === 'HOUSEHOLD_OFF') void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_household'] });
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally {
      onChanged();
      setSending(null);
    }
  };
  return (
    <section className="space-y-2.5" aria-busy={sending !== null} data-testid="homeShare">
      <WhoseSearch options={household.options} value={sending ?? said ?? household.choice} onChange={(next) => { void change(next); }} disabled={sending !== null || offline} />
      {household.joined_line ? <p className="break-words px-1 text-[15px] font-semibold leading-6 text-app-text" data-testid="homeShare.joined">{household.joined_line}</p> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="homeShare.problem" /> : null}
    </section>
  );
}
