import type { Metadata } from 'next';
import { Landmark } from 'lucide-react';

export const metadata: Metadata = { title: 'Back to Pantopus', robots: { index: false, follow: false } };

/**
 * Where Stripe leads somebody who opened its page for the bank account in the iPhone or Android app (backend/services/payoutSetup.js,
 * returnPages): the app's browser isn't signed in, so nothing about them is here. Stripe leads here from the end of its pages and
 * from halfway, too, so this can't say that anything is done: the app asks Stripe once this is closed. `again`: its page had run out.
 */
export default async function PayoutSetupDonePage({ searchParams }: { searchParams: Promise<{ again?: string }> }) {
  const { again } = await searchParams;
  return (
    <main className="min-h-screen bg-app-surface-raised flex items-center justify-center px-4 py-12">
      <div className="max-w-sm text-center">
        <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-primary-100 flex items-center justify-center">
          <Landmark className="w-8 h-8 text-primary-700" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold text-app-text mb-3">{again ? 'This page has run out' : 'Back to Pantopus'}</h1>
        <p className="text-app-text-secondary leading-relaxed">
          {again ? 'Close it and press the button in the app again.' : 'Close this page. The app shows you how things stand.'}
        </p>
      </div>
    </main>
  );
}
