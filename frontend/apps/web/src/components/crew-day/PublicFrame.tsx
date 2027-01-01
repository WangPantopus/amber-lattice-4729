'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { authPageHref } from '@/lib/auth-utils';

/** The page around everything a person sees without an account: Pantopus's name, a way to sign in, and who does the work. */
export default function PublicFrame({ signInTo, onSignIn, crewName, children }: {
  /** Where signing in leads back to; null once somebody is signed in. */
  signInTo: string | null; onSignIn?: () => void; /** Left out: no line about who does the work yet. */ crewName?: string | null; children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-app text-app-text">
      <header className="border-b border-app-border bg-app-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-lg font-bold tracking-tight text-app-text">
            {/* eslint-disable-next-line @next/next/no-img-element -- the small mark, as it is */}
            <img src="/favicon.svg" alt="" className="h-7 w-7" />Pantopus
          </Link>
          {signInTo ? <Link href={authPageHref('/login', signInTo)} onClick={onSignIn} className="-mr-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-app-link hover:underline">Sign in</Link>
            : <Link href="/app/crew-days" className="-mr-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-app-link hover:underline">Your Crew Days</Link>}
        </div>
      </header>
      {children}
      {crewName !== undefined && <footer className="mx-auto max-w-5xl px-4 pb-10 pt-4 text-center text-xs leading-5 text-app-text-secondary">{crewName ?? 'The crew'} does the work. Pantopus takes the payment for the crew and helps if something goes wrong.</footer>}
    </main>
  );
}
