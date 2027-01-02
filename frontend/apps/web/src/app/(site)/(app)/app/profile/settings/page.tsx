'use client';

import { clearPendingPlaces } from '@/components/place/pendingPlace';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { getAuthToken, clearAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import AccountDeleteModal from '@/components/profile/AccountDeleteModal';
import StepUpPasswordModal from '@/components/settings/StepUpPasswordModal';
import StorageDataSection from '@/components/settings/StorageDataSection';
import ErrorState from '@/components/ui/ErrorState';
import { activityHref } from '@/lib/activityHub';
import { ACCOUNT_DELETED_NOTICE_KEY, hardNavigate } from '@/lib/session-refresh';
import { signOut } from '@/lib/signOut';
import { setMe, useMe } from '@/lib/me';
import { useProfileGuidance } from '@/components/guidance/profileGuidance';
import PenNameSettings from '@/components/penName/PenNameSettings';
import PantopusAiSetting from '@/components/reinvented/settings/PantopusAiSetting';
import PhoneSettingRow from '@/components/phone/PhoneSettingRow';
import AssistantSettings from '@/components/takenCareOf/AssistantSettings';
import WaysICanHelpSetting from '@/components/dispatch/help/WaysICanHelpSetting';

type SettingField = 'email_notifications' | 'push_notifications' | 'profile_visibility' | 'show_email' | 'show_phone';

export default function SettingsPage() {
  const router = useRouter();
  // The session cookie is readable only in the browser: until mount, the page
  // renders what the cache already has (nothing on a fresh load), like the server.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const signedIn = mounted && !!getAuthToken();
  useEffect(() => {
    if (mounted && !getAuthToken()) router.push('/login');
  }, [mounted, router]);

  // Your settings are part of your profile (lib/me.ts), so coming back shows them at once.
  const meQuery = useMe({ enabled: signedIn });
  const user = meQuery.data ?? null;
  // "Tips for each screen" shows while the guidance cards are on for this account.
  const guidance = useProfileGuidance(user?.id);
  // Never show the form on defaults: saving it would overwrite the real
  // settings (a private profile would turn public).
  const loadError = !user && meQuery.isError
    ? "We couldn't load your settings. Check your connection and try again."
    : null;
  const loading = !user && (!loadError || meQuery.isFetching);
  const loadSettings = () => { void meQuery.refetch(); };

  // A switch shows what you chose while its save is on the way; otherwise the profile as saved.
  const [pending, setPending] = useState<Partial<Record<SettingField, boolean | string>>>({});
  const emailNotifications = (pending.email_notifications ?? user?.email_notifications ?? true) as boolean;
  const pushNotifications = (pending.push_notifications ?? user?.push_notifications ?? true) as boolean;
  const profileVisibility = (pending.profile_visibility ?? (user?.profile_visibility || 'public')) as string;
  const showEmail = (pending.show_email ?? user?.show_email ?? false) as boolean;
  const showPhone = (pending.show_phone ?? user?.show_phone ?? false) as boolean;
  const [deleting, setDeleting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  // Why the last try to delete didn't go through: the dialog comes back with it, as it may say what to do first.
  const [deleteProblem, setDeleteProblem] = useState<{ text: string; code?: string } | null>(null);
  const deleteOperation = useRef<symbol | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    operation: symbol; hasPassword: boolean; current: () => boolean;
  } | null>(null);

  useEffect(() => () => { deleteOperation.current = null; }, []);

  // Each switch and the visibility menu saves when it changes; a bottom "Save Settings" button
  // lost every change made without it. Saves run one after another, so an older "on" can't land
  // after a newer "off" (as on Notification Preferences), and only the newest save of a setting
  // may undo the screen: when it fails, the switch goes back to the saved value.
  const saveSeq = useRef<Record<string, number>>({});
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveSetting = (field: SettingField, value: boolean | string) => {
    const seq = (saveSeq.current[field] ?? 0) + 1;
    saveSeq.current[field] = seq;
    setPending((current) => ({ ...current, [field]: value }));
    const settle = () => setPending(({ [field]: _settled, ...rest }) => rest);
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const { user: saved } = await api.users.updateProfile({ [field]: value } as Record<string, unknown>);
        setMe(saved);
        if (saveSeq.current[field] !== seq) return;
        settle();
        toast.success('Saved');
      } catch (err: unknown) {
        if (saveSeq.current[field] !== seq) return;
        settle();
        toast.error(err instanceof Error ? err.message : "Couldn't save that setting");
      }
    });
  };

  const handleLogout = signOut;

  const handleDeleteAccount = async () => {
    if (deleteOperation.current) return;
    const operation = Symbol('delete-account');
    deleteOperation.current = operation;
    const token = getAuthToken();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => deleteOperation.current === operation
      && token === getAuthToken() && marker === localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    setDeleting(true);
    try {
      const methods = await api.auth.getAuthMethods();
      if (!current()) return;
      setShowDeleteModal(false);
      setDeleteConfirmation({ operation, hasPassword: methods.hasPassword, current });
    } catch (err: unknown) {
      if (!current()) return;
      toast.error((err as { message?: string })?.message || 'Could not verify your sign-in methods. Please try again.');
      deleteOperation.current = null;
      setDeleting(false);
    }
  };

  const finishDeleteAccount = async (stepUpToken: string | null) => {
    const confirmation = deleteConfirmation;
    if (!confirmation?.current()) return;
    setDeleteConfirmation(null);
    if (!stepUpToken) {
      deleteOperation.current = null;
      setDeleting(false);
      return;
    }
    // /login shows the outcome, from a one-shot notice: a toast would be lost
    // with this page. The server signs this session out before it answers, so
    // other reads' 401s wait for that answer (accountDeletion). A session that
    // ends without one proves only that the deletion started.
    const leaveNotice = (kind: 'deleted' | 'unconfirmed') => {
      try {
        sessionStorage.setItem(ACCOUNT_DELETED_NOTICE_KEY, `${kind}:${Date.now()}`);
      } catch { /* storage disabled: /login simply shows no notice */ }
    };
    const stopWatching = api.onTokenChange((nextToken) => {
      if (nextToken === null) leaveNotice('unconfirmed');
    });
    api.accountDeletion.pending = true;
    try {
      await api.users.deleteAccount(stepUpToken);
      stopWatching();
      leaveNotice('deleted');
      if (!confirmation.current()) { api.accountDeletion.pending = false; return; }
      clearPendingPlaces();
      clearAuthToken();
      // The server leaves the session cookies behind on deletion. Drop the
      // JS-readable session flag (as /session/refresh does) so the middleware
      // serves /login rather than sending a "signed-in" visitor to /app/place,
      // then load it fresh, like that sign-out does, so the two can't race.
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `pantopus_session=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
      hardNavigate('/login');
    } catch (err: unknown) {
      api.accountDeletion.pending = false;
      const { message, code, statusCode = 0 } = (err || {}) as { message?: string; code?: string; statusCode?: number };
      // No answer, or none about the account: if the session has ended, this read leaves for /login with the notice.
      if (!statusCode || statusCode >= 500) await api.users.getMyProfile().catch(() => {});
      stopWatching();
      if (!confirmation.current()) return;
      setDeleteProblem({ text: message || 'Account deletion failed. Please try again.', code });
      deleteOperation.current = null;
      setDeleting(false);
      setShowDeleteModal(true);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto"></div>
          <p className="mt-4 text-app-secondary">Loading settings...</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="bg-app">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <h1 className="text-xl font-semibold text-app mb-6">Settings</h1>
          <ErrorState message={loadError} onRetry={loadSettings} />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-app">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <h1 className="text-xl font-semibold text-app mb-6">Settings</h1>
        <div className="space-y-6">
          {/* Notifications */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-4">Notifications</h2>
            <div className="space-y-4">
              <ToggleSetting
                label="Email Notifications"
                description="Receive email updates, like your monthly summary"
                checked={emailNotifications}
                onChange={(value) => saveSetting('email_notifications', value)}
              />
              <ToggleSetting
                label="Push Notifications"
                description="Receive push notifications on your device"
                checked={pushNotifications}
                onChange={(value) => saveSetting('push_notifications', value)}
              />
              <button
                onClick={() => router.push('/app/settings/notifications')}
                className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group mt-2"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xl">🔔</span>
                  <div className="text-left">
                    <span className="font-medium text-app group-hover:text-primary-600 block">Notification Preferences</span>
                    <span className="text-xs text-app-secondary">Daily briefing, weather alerts, quiet hours</span>
                  </div>
                </div>
                <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>

          {/* Privacy */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-4">Privacy</h2>
            <div className="space-y-4">
              <div>
                <label htmlFor="settings-profile-visibility" className="block text-sm font-medium text-app-strong mb-2">
                  Profile Visibility
                </label>
                <select
                  id="settings-profile-visibility"
                  value={profileVisibility}
                  onChange={(e) => saveSetting('profile_visibility', e.target.value)}
                  className="w-full px-4 py-2 border border-app-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="public">Public - Anyone can view</option>
                  <option value="registered">Registered Users Only</option>
                  <option value="private">Private - Only you</option>
                </select>
              </div>
              <ToggleSetting
                label="Show Email on Profile"
                description="Display your email address on your public profile"
                checked={showEmail}
                onChange={(value) => saveSetting('show_email', value)}
              />
              <ToggleSetting
                label="Show Phone Number"
                description="Display your phone number on your public profile"
                checked={showPhone}
                onChange={(value) => saveSetting('show_phone', value)}
              />
              <button
                onClick={() => router.push('/app/profile/settings/privacy')}
                className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group mt-2"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xl">🛡️</span>
                  <div className="text-left">
                    <span className="font-medium text-app group-hover:text-primary-600 block">Advanced Privacy & Blocks</span>
                    <span className="text-xs text-app-secondary">How others see you, search visibility, field privacy, and profile blocks</span>
                  </div>
                </div>
                <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>

          {/* Pulse, reinvented: the person's own Pantopus AI choice, drawn only while the switch is on (CONTRACT §7d) */}
          <PantopusAiSetting />

          {/* What Pantopus does for you, and what it remembers: drawn only while `taken_care_of` is on */}
          <AssistantSettings />

          {/* "Ways I Can Help" (Track A 2B): drawn only while dispatch is on for this person */}
          <WaysICanHelpSetting />

          {/* Security — where you're logged in, trusted devices, sign out everywhere */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-2">Security</h2>
            <p className="text-sm text-app-secondary mb-4">See where you&apos;re logged in, remove a lost phone, sign out everywhere, and review recent security activity.</p>
            <button
              onClick={() => router.push('/app/settings/security')}
              className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">🔐</span>
                <div className="text-left">
                  <span className="font-medium text-app group-hover:text-primary-600 block">Devices &amp; sessions</span>
                  <span className="text-xs text-app-secondary">Where you&apos;re logged in, trusted devices, security activity</span>
                </div>
              </div>
              <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          {/* Payments & Payouts */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-2">Payments & Payouts</h2>
            <p className="text-sm text-app-secondary mb-4">Manage payment methods, Stripe payouts, and view transaction history.</p>
            <button
              onClick={() => router.push('/app/settings/payments')}
              className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">💳</span>
                <span className="font-medium text-app group-hover:text-primary-600">Payment Settings</span>
              </div>
              <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            {/* Everything you have with businesses: orders, bookings, bills, quotes, receipts and rewards. */}
            <button
              onClick={() => router.push(activityHref())}
              data-testid="settings-invoices"
              className="mt-2 w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">🧾</span>
                <div className="text-left">
                  <span className="font-medium text-app group-hover:text-primary-600 block">Orders, bookings &amp; rewards</span>
                  <span className="text-xs text-app-secondary">What you ordered, booked and pay, and your receipts</span>
                </div>
              </div>
              <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          {/* Account */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-4">Account</h2>
            <div className="space-y-4">
              <div className="flex items-center justify-between py-3 border-b border-app">
                <div>
                  <p className="font-medium text-app">Email</p>
                  <p className="text-sm text-app-secondary">{user?.email}</p>
                  {/* There is no email-change flow yet; support changes it. The phones say the same words. */}
                  <p className="mt-0.5 text-xs text-app-secondary">To change it, write to support@pantopus.com from this address.</p>
                </div>
                <button
                  onClick={() => router.push('/contact')}
                  className="text-primary-600 hover:text-primary-700 font-medium"
                >
                  Contact support
                </button>
              </div>
              <PhoneSettingRow />
              <div className="flex items-center justify-between py-3 border-b border-app">
                <div>
                  <p className="font-medium text-app">Password</p>
                  <p className="text-sm text-app-secondary">••••••••</p>
                </div>
                <button
                  onClick={() => router.push('/app/profile/settings/password')}
                  className="text-primary-600 hover:text-primary-700 font-medium"
                >
                  Change
                </button>
              </div>
              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="font-medium text-app">Account Type</p>
                  <p className="text-sm text-app-secondary capitalize">{user?.accountType || (user as { account_type?: string } | null)?.account_type || 'Individual'}</p>
                </div>
                <button
                  onClick={() => router.push('/app/business/new')}
                  className="text-primary-600 hover:text-primary-700 font-medium"
                >
                  List a business
                </button>
              </div>
            </div>
          </div>

          {/* Made-up name (components/penName) */}
          <PenNameSettings />

          {/* Blocked Users */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-2">Blocked Users</h2>
            <p className="text-sm text-app-secondary mb-4">Manage people you&apos;ve blocked or muted.</p>
            <button
              onClick={() => router.push('/app/profile/settings/blocked')}
              className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">🚫</span>
                <span className="font-medium text-app group-hover:text-primary-600">Blocked Users</span>
              </div>
              <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          {/* Storage & data: what this browser keeps (contract §7) */}
          <StorageDataSection />

          {/* A copy of what Pantopus keeps about the person, as both phones offer it */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-2">Your data</h2>
            <p className="text-sm text-app-secondary mb-4">Ask for a copy of what Pantopus keeps about you.</p>
            <button
              onClick={() => router.push('/app/profile/settings/data')}
              data-testid="settings-data"
              className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">📦</span>
                <span className="font-medium text-app group-hover:text-primary-600">Get a copy of your data</span>
              </div>
              <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          {/* Legal */}
          <div className="bg-surface rounded-xl border border-app p-6">
            <h2 className="text-lg font-semibold text-app mb-4">Legal</h2>
            <div className="space-y-1">
              <a href="https://pantopus.com/terms" target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-between px-4 py-3 rounded-lg hover-bg-app transition">
                <span className="text-sm font-medium text-app">Terms of Service</span>
                <svg className="w-4 h-4 text-app-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
              </a>
              <a href="https://pantopus.com/privacy" target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-between px-4 py-3 rounded-lg hover-bg-app transition">
                <span className="text-sm font-medium text-app">Privacy Policy</span>
                <svg className="w-4 h-4 text-app-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
              </a>
            </div>
          </div>

          {/* Danger Zone */}
          <div className="bg-red-50 rounded-xl border border-red-200 p-6">
            <h2 className="text-lg font-semibold text-red-900 mb-4">Danger Zone</h2>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-app">Sign out</p>
                  <p className="text-sm text-app-secondary">Sign out of your account</p>
                </div>
                <button
                  onClick={handleLogout}
                  className="px-6 py-2 border border-app-strong text-app-strong rounded-lg hover-bg-app font-medium"
                >
                  Sign out
                </button>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-red-900">Delete Account</p>
                  <p className="text-sm text-red-600">Permanently delete your account and all data</p>
                </div>
                <button
                  onClick={() => { setDeleteProblem(null); setShowDeleteModal(true); }}
                  disabled={deleting}
                  className="px-6 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {deleting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>

          {/* The guidance cards for each tab, to read again (the apps keep this row in Help & Support). */}
          {guidance?.enabled && user?.accountType !== 'business' ? (
            <div className="bg-surface rounded-xl border border-app p-6">
              <h2 className="text-lg font-semibold text-app mb-4">Getting started</h2>
              <button
                type="button"
                data-testid="helpCenter.tips"
                onClick={() => router.push('/app/profile/settings/tips')}
                className="w-full flex items-center justify-between px-4 py-3 border border-app rounded-lg hover-bg-app transition group"
              >
                <span className="font-medium text-app group-hover:text-primary-600">Tips for each screen</span>
                <svg className="w-5 h-5 text-app-muted group-hover:text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {deleteConfirmation && <StepUpPasswordModal
        request={{ purpose: 'delete_account', title: 'Confirm account deletion',
          description: 'Confirm your password to permanently delete your account.',
          confirmLabel: 'Delete My Account', destructive: true }}
        hasPassword={deleteConfirmation.hasPassword}
        onResolve={finishDeleteAccount}
      />}
      <AccountDeleteModal
        open={showDeleteModal}
        problem={deleteProblem}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={handleDeleteAccount}
      />
    </div>
  );
}

function ToggleSetting({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-app last:border-0">
      <div className="flex-1">
        <p className="font-medium text-app">{label}</p>
        <p className="text-sm text-app-secondary">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${
          checked ? 'bg-primary-600' : 'bg-surface-muted'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-app-surface shadow ring-0 transition duration-200 ease-in-out ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}
