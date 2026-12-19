'use client';

import { useRouter } from 'next/navigation';
import { useDispatchOn } from '@/lib/dispatch';

/** The way to "Ways I Can Help" in Settings (Track A 2B), drawn only while dispatch is on for this person. */
export default function WaysICanHelpSetting() {
  const router = useRouter();
  if (!useDispatchOn()) return null;
  return (
    <div className="bg-surface rounded-xl border border-app p-6" data-testid="settings-ways-i-can-help">
      <h2 className="text-lg font-semibold text-app mb-2">Ways I Can Help</h2>
      <p className="text-sm text-app-secondary mb-4">Free favors, lending and paid help for people near you. All off until you turn something on; only you see it.</p>
      <button
        onClick={() => router.push('/app/settings/ways-i-can-help')}
        className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
      >
        <div className="flex items-center gap-3">
          <span className="text-xl">🤝</span>
          <span className="font-medium text-app group-hover:text-primary-600">Ways I Can Help</span>
        </div>
        <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}
