'use client';

import { useId } from 'react';
import Link from 'next/link';
import EmailSlip from './EmailSlip';

export interface GuestPerson {
  email: string;
  name: string;
}

// The server decides; this only catches a typing slip before the card form opens.
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const guestEmailOk = (email: string) => LOOKS_LIKE_EMAIL.test(email.trim());

/** Who pays without an account: the email the receipt goes to, and a name for the business if they like. */
export default function GuestDetails({ value, onChange, signInHref, disabled, nameRequired = false }: {
  value: GuestPerson;
  onChange: (value: GuestPerson) => void;
  signInHref: string;
  disabled?: boolean;
  nameRequired?: boolean;
}) {
  const id = useId();
  const field = 'h-11 w-full rounded-xl border border-app-border bg-app px-3 text-base text-app-text sm:text-sm';
  return (
    <fieldset className="space-y-3" disabled={disabled} data-testid="guest-details">
      <legend className="sr-only">Your details</legend>
      <div>
        <label htmlFor={`${id}-email`} className="mb-1 block text-sm font-medium text-app-text">Email for your receipt</label>
        <input id={`${id}-email`} type="email" inputMode="email" autoComplete="email" maxLength={320} placeholder="you@example.com" value={value.email}
          onChange={(e) => onChange({ ...value, email: e.target.value })} className={field} />
        {value.email.trim() !== '' && !guestEmailOk(value.email) && <p className="mt-1 text-xs text-app-text-secondary">Enter a full email address.</p>}
        <EmailSlip email={value.email} disabled={disabled} field={`${id}-email`} onUse={(email) => onChange({ ...value, email })} />
      </div>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium text-app-text">
          Name {!nameRequired && <span className="font-normal text-app-text-secondary">(optional)</span>}
        </label>
        <input id={`${id}-name`} autoComplete="name" maxLength={80} value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })} className={field} />
      </div>
      <p className="text-xs text-app-text-secondary">
        No account needed. <Link href={signInHref} className="font-semibold text-app-text underline">Sign in instead</Link>
      </p>
    </fieldset>
  );
}
