'use client';

// A Moment that never left (no connection, or the page closed while it was going up) is kept in this browser for a day.
// It showed only when "+" and Moment were pressed again, so a person thought it was posted: Pulse says so over its list.

import { useCallback, useEffect, useState } from 'react';
import { discardJob, unsentIds } from '@/components/moments/momentOutbox';
import { confirmStore } from '@/components/ui/confirm-store';

export default function UnsentMoments({ account, making, onContinue }: {
  account: string;
  /** The Studio is open: read again when it closes. */
  making: boolean;
  /** Opens the Studio, which lists them with "Continue sharing" and "Discard". */
  onContinue: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const read = useCallback(async () => {
    setIds(await unsentIds(account).catch(() => []));
  }, [account]);
  useEffect(() => {
    if (making) return undefined;
    // One that has just been handed over takes a moment to be on its way.
    const soon = setTimeout(() => void read(), 1500);
    const back = () => {
      if (document.visibilityState === 'visible') void read();
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearTimeout(soon);
      document.removeEventListener('visibilitychange', back);
    };
  }, [making, read]);
  if (making || !ids.length) return null;
  const one = ids.length === 1;
  const discard = async () => {
    const yes = await confirmStore.open({
      title: 'Discard this Moment?',
      description: 'Its picture and words are only in this browser. They will be gone.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep',
      variant: 'destructive',
    });
    if (yes) await discardJob(ids[0]).catch(() => {});
    void read();
  };
  return (
    <div className="rp-unsent" role="status" data-testid="reinvented-unsent">
      <p>{one ? 'One Moment wasn’t posted.' : `${ids.length} Moments weren’t posted.`}</p>
      <div>
        <button type="button" className="rp-button" onClick={onContinue}>{one ? 'Continue' : 'See them'}</button>
        {one && <button type="button" className="rp-button rp-button-quiet" onClick={() => void discard()}>Discard</button>}
      </div>
    </div>
  );
}
