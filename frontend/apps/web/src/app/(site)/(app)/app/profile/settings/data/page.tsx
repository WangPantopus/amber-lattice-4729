'use client';

// Settings → Get a copy of your data: the page both phones have (iOS DataExportView, Android settings/data_export). There
// is no export by itself yet: the privacy team answers a request by email.

import { useRouter } from 'next/navigation';
import { ArrowLeft, Mail } from 'lucide-react';
import { useMe } from '@/lib/me';

const PRIVACY = 'privacy@pantopus.com';

export default function CopyOfYourDataPage() {
  const router = useRouter();
  const { data: me } = useMe();
  const words = encodeURIComponent(`Please send me a copy of the personal data Pantopus keeps about me.${me?.username ? `\n\nMy username: ${me.username}` : ''}`);
  return (
    <div className="max-w-xl mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Back">
          <ArrowLeft className="w-5 h-5 text-app-text" />
        </button>
        <h1 className="text-xl font-bold text-app-text">Get a copy of your data</h1>
      </div>
      <div className="space-y-5 rounded-xl border border-app bg-surface p-6 text-sm text-app-secondary">
        <p>You can ask for a copy of the personal data Pantopus keeps about you. For now a person answers each request by email.</p>
        <div>
          <h2 className="font-semibold text-app">What&apos;s included</h2>
          <p className="mt-1">Your profile, homes, posts, wallet history and settings, and when you sent messages, as files you can read.</p>
        </div>
        <div>
          <h2 className="font-semibold text-app">How long it takes</h2>
          <p className="mt-1">We answer within 30 days, at the email address of your account{me?.email ? `: ${me.email}` : ''}.</p>
        </div>
        <a
          href={`mailto:${PRIVACY}?subject=${encodeURIComponent('A copy of my data')}&body=${words}`}
          data-testid="copy-of-data-email"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 px-5 py-2.5 font-semibold text-white transition hover:bg-primary-700"
        >
          <Mail className="h-4 w-4" aria-hidden="true" /> Email the privacy team
        </a>
        <p className="text-xs">No email program here? Write to <span className="font-medium text-app">{PRIVACY}</span> from the address above.</p>
      </div>
    </div>
  );
}
