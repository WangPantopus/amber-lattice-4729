'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BadgeCheck, Store } from 'lucide-react';

/** The pay pages' frame: the business as the payer sees it (name, logo, verified badge, city), then the content. */
export function PayShell({ business, children }: {
  business: { name: string; logo_url: string | null; verified: boolean; place: string | null } | null;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-app">
      <div className="mx-auto max-w-md px-4 py-8">
        {business && (
          <header className="mb-6 flex items-center gap-3">
            {business.logo_url
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={business.logo_url} alt="" className="h-14 w-14 rounded-2xl object-cover" />
              : <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-100"><Store className="h-7 w-7 text-violet-600" aria-hidden /></span>}
            <div className="min-w-0">
              <h1 className="flex items-center gap-1.5 truncate text-lg font-semibold text-app-text">
                <span className="truncate">{business.name}</span>
                {business.verified && <BadgeCheck className="h-5 w-5 flex-shrink-0 text-blue-600" aria-label="Verified business" />}
              </h1>
              {business.place && <p className="text-sm text-app-text-secondary">{business.place}</p>}
            </div>
          </header>
        )}
        {children}
        <p className="mt-8 text-center text-xs text-app-text-muted">
          Pantopus takes the payment for the business and keeps your receipt. <Link href="/" className="underline">Pantopus</Link>
        </p>
      </div>
    </main>
  );
}

export function SignInToPay({ returnPath, totalText, reason }: { returnPath: string; totalText: string; reason?: string }) {
  const redirect = encodeURIComponent(returnPath);
  return (
    <div className="space-y-3">
      {reason && <p className="text-sm font-medium text-app-text">{reason}</p>}
      <p className="text-sm text-app-text-secondary">Sign in to pay {totalText}. You can use Apple, Google or your email; no app needed. Your receipt is saved to your account.</p>
      <Link href={`/login?redirectTo=${redirect}`} className="flex h-12 w-full items-center justify-center rounded-xl bg-emerald-600 font-semibold text-white hover:bg-emerald-700">Sign in to pay</Link>
      <Link href={`/register?redirectTo=${redirect}`} className="flex h-12 w-full items-center justify-center rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover">Create an account</Link>
    </div>
  );
}

export function Notice({ tone = 'neutral', children }: { tone?: 'neutral' | 'warn' | 'error'; children: ReactNode }) {
  const style = tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-800'
    : 'border-app-border bg-app-surface text-app-text';
  return <div role={tone === 'neutral' ? 'status' : 'alert'} className={`rounded-xl border p-4 text-sm ${style}`}>{children}</div>;
}
