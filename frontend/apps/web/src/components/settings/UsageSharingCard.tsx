'use client';

import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { setPrivacySettings } from '@/lib/me';

/**
 * "Share how I use Pantopus" (Settings → Privacy, off unless the person turns it on). The phones say the same words
 * (`PrivacyViewModel.swift`, `SettingsViewModels.kt`). The switch saves at once.
 */
export default function UsageSharingCard({ on }: { on: boolean }) {
  // What was asked for, until the server has answered.
  const [asked, setAsked] = useState<boolean | null>(null);
  const shown = asked ?? on;
  const change = async () => {
    if (asked !== null) return;
    const next = !on;
    setAsked(next);
    try {
      setPrivacySettings((await api.privacy.updatePrivacySettings({ usage_analytics: next })).settings);
      toast.success(next ? 'Thank you. This helps us see what to make easier.' : 'Off. What was linked to your account no longer is.');
    } catch {
      toast.error('Couldn’t save that. Try again.');
    } finally {
      setAsked(null);
    }
  };
  return (
    <div className="bg-surface rounded-xl border border-app p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="usage-sharing-title" className="flex items-center gap-2 text-lg font-semibold text-app">
            <BarChart3 className="h-5 w-5 flex-shrink-0 text-app-secondary" aria-hidden /> Share how I use Pantopus
          </h2>
          <p id="usage-sharing-detail" className="mt-2 text-sm text-app-secondary">
            Links the screens and buttons you use to your account, so we can see what to make easier. Never what you write,
            your address or where you are.
          </p>
          <p className="mt-2 text-sm text-app-secondary">
            While it’s off we still count how often things are used, without knowing it was you. Error reports are separate.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          aria-labelledby="usage-sharing-title"
          aria-describedby="usage-sharing-detail"
          disabled={asked !== null}
          onClick={change}
          data-testid="usage-sharing-switch"
          className={`relative mt-0.5 inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition before:absolute before:-inset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 ${
            shown ? 'bg-primary-600' : 'bg-gray-400 dark:bg-gray-600'
          }`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${shown ? 'translate-x-6' : 'translate-x-1'}`} aria-hidden />
        </button>
      </div>
    </div>
  );
}
