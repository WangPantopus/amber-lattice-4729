'use client';

// "Keeping your address private" (VERIFY2). Words only: opening it asks the server nothing and records nothing, so
// it opens in place and has no address of its own. Its one button opens the upload that only a person reads.

import { useEffect, useRef } from 'react';
import { ChevronLeft } from 'lucide-react';
import { PRIVATE_ADDRESS_WORDS } from './fastVerifyWords';
import { chooseReadByPerson } from './readByPerson';

export default function PrivateAddress({ homeId, onAdd, onBack, titleId, level: Heading = 'h1' }: {
  homeId: string;
  /** Opens the upload a person reads. */
  onAdd: (href: string) => void;
  onBack: () => void; titleId?: string; level?: 'h1' | 'h2';
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div data-testid="private-address">
      <button type="button" onClick={onBack} aria-label="Back" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-app-text hover:bg-app-hover">
        <ChevronLeft size={22} strokeWidth={2.25} />
      </button>
      <Heading id={titleId} ref={heading} tabIndex={-1} className="mt-1 text-[22px] font-bold leading-7 -tracking-[0.02em] text-app-text outline-none">
        {PRIVATE_ADDRESS_WORDS.title}
      </Heading>
      <div className="mt-3 space-y-3 text-[15px] leading-[22px] text-app-text-strong">
        <p>Some people need their address kept out of records checks, for example in an address confidentiality program. Don&apos;t use the phone, ID or location checks.</p>
        <p>A lease or bill works. When you add it from here, only a person at Pantopus reads it. You can cover the account numbers.</p>
        <p>
          You can also write to{' '}
          <a href="mailto:help@pantopus.com" className="font-semibold text-primary-600 underline underline-offset-2 dark:text-primary-300">help@pantopus.com</a>.
          You don&apos;t have to tell us why.
        </p>
      </div>
      <button type="button" onClick={() => { chooseReadByPerson(homeId); onAdd(`/app/homes/${homeId}/verify-residency`); }}
        className="mt-5 h-[52px] w-full rounded-xl bg-primary-600 text-base font-semibold text-white transition-colors hover:bg-primary-700">
        {PRIVATE_ADDRESS_WORDS.add}
      </button>
    </div>
  );
}
