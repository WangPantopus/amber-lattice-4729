'use client';

// "We couldn't confirm this automatically" (VERIFY2): the same page after any check that didn't match. It never says
// which part didn't.

import { useEffect, useRef, useState } from 'react';
import type { VerifyOptions } from '@pantopus/api';
import ConfirmWays, { waysLeft } from './ConfirmWays';
import PrivateAddress from './PrivateAddress';
import type { WebWay } from './version2';
import { CONFIRM_WORDS, FAST_VERIFY_WORDS } from './fastVerifyWords';

export default function NoMatch({ homeId, options, tried, onOpen, onLeave }: {
  homeId: string; options: VerifyOptions; tried: WebWay; onOpen: (href: string) => void; onLeave: () => void;
}) {
  const [view, setView] = useState<'ways' | 'private' | 'back'>('ways');
  // The answer replaces what was on screen: the heading takes the focus, so it is read out.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  if (view === 'private') return <PrivateAddress homeId={homeId} onAdd={onOpen} onBack={() => setView('back')} />;
  const some = waysLeft(options, tried).length > 0;
  return (
    <div className="space-y-5" data-testid="confirm-no-match">
      <div>
        <h1 ref={heading} tabIndex={-1} className="text-[26px] font-bold -tracking-[0.02em] leading-[32px] outline-none">{CONFIRM_WORDS.noMatchTitle}</h1>
        <p className="mt-2 text-[15px] leading-[22px] text-app-text-secondary">
          {some ? CONFIRM_WORDS.noMatchBody : CONFIRM_WORDS.noMatchBody.replace(' Pick another way.', '')}
        </p>
      </div>
      <ConfirmWays homeId={homeId} options={options} without={tried} onOpen={onOpen} onPrivate={() => setView('private')} focusPrivate={view === 'back'} />
      <button type="button" onClick={onLeave} className="w-full min-h-[48px] rounded-xl text-primary-600 dark:text-primary-300 font-semibold hover:bg-app-hover">
        {FAST_VERIFY_WORDS.notNow}
      </button>
    </div>
  );
}
