'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import * as api from '@pantopus/api';
import ErrorState from '@/components/ui/ErrorState';
import { failureMessage } from '../share/shareFailure';
import { toast } from '@/components/ui/toast-store';
import { notifyHomesChanged } from '@/components/ProfileToggle';
import { launchFeatures } from '@/lib/featureFlags';

// ---- Constants ----

const HOME_TYPES = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'townhouse', label: 'Townhouse' },
  { value: 'studio', label: 'Studio' },
  { value: 'rv', label: 'RV' },
  { value: 'mobile_home', label: 'Mobile Home' },
  { value: 'multi_unit', label: 'Multi-unit' },
  { value: 'other', label: 'Other' },
];

const GUEST_EXPIRY_OPTIONS = [
  { value: '2', label: '2 hours' },
  { value: '8', label: '8 hours' },
  { value: '24', label: '1 day' },
  { value: '48', label: '2 days' },
  { value: '168', label: '1 week' },
];

const VISIBILITY_OPTIONS = [
  { value: 'members', label: 'Members Only' },
  { value: 'managers', label: 'Managers Only' },
  { value: 'sensitive', label: 'Sensitive' },
];

const DAYS_OF_WEEK = [
  { value: '', label: 'Not set' },
  { value: 'monday', label: 'Monday' },
  { value: 'tuesday', label: 'Tuesday' },
  { value: 'wednesday', label: 'Wednesday' },
  { value: 'thursday', label: 'Thursday' },
  { value: 'friday', label: 'Friday' },
  { value: 'saturday', label: 'Saturday' },
  { value: 'sunday', label: 'Sunday' },
];

// ---- Form values and unsaved edits ----

type SettingsForm = {
  name: string;
  home_type: string;
  house_rules: string;
  parking_instructions: string;
  entry_instructions: string;
  trash_day: string;
  local_tips: string;
  guest_welcome_message: string;
  default_visibility: string;
  default_guest_pass_hours: string;
  notifications: { bills: boolean; tasks: boolean; mail: boolean; delivery: boolean; guest_pass: boolean };
};

/** Unsaved edits: only the fields that differ from the settings they were typed over, as typed. */
export type SettingsDraft = Partial<SettingsForm>;

// What Save sends for these form values (the same shape as the settings read).
function settingsPayload(form: SettingsForm): Record<string, unknown> {
  return {
    name: form.name.trim() || null,
    home_type: form.home_type,
    house_rules: form.house_rules.trim(),
    parking_instructions: form.parking_instructions.trim(),
    entry_instructions: form.entry_instructions.trim(),
    trash_day: form.trash_day,
    local_tips: form.local_tips.trim(),
    guest_welcome_message: form.guest_welcome_message.trim(),
    default_visibility: form.default_visibility,
    default_guest_pass_hours: Number(form.default_guest_pass_hours) || 48,
    preferences: { notifications: form.notifications },
  };
}

// The fields whose Save value differs from the loaded settings, or null when nothing is unsaved.
function unsavedEdits(form: SettingsForm, loaded: Record<string, unknown>): SettingsDraft | null {
  const payload = settingsPayload(form);
  const edits: SettingsDraft = {};
  for (const key of Object.keys(payload)) {
    if (JSON.stringify(payload[key]) === JSON.stringify(loaded[key])) continue;
    if (key === 'preferences') edits.notifications = form.notifications;
    else (edits as Record<string, unknown>)[key] = form[key as keyof SettingsForm];
  }
  return Object.keys(edits).length > 0 ? edits : null;
}

// ============================================================
// Main Component
// ============================================================

export default function HomeSettingsTab({
  homeId,
  home,
  members,
  can,
  currentUserId,
  onHomeUpdate,
  draft,
  onDraftUnmount,
}: {
  homeId: string;
  home: Record<string, any>;
  members: Record<string, any>[];
  can: (perm: string) => boolean;
  currentUserId: string | null;
  onHomeUpdate: () => void;
  /** Unsaved edits to put back over the next settings read (kept across the dashboard's access re-check). */
  draft?: SettingsDraft | null;
  /** Receives the unsaved edits if the tab unmounts with any (the dashboard's access re-check). */
  onDraftUnmount?: (draft: SettingsDraft) => void;
}) {
  const canManageDataDestruction =
    home?.can_delete_home === true ||
    (home?.can_delete_home === undefined && home?.owner_id === currentUserId);
  const canEdit = can('home.edit');
  // Entry and parking instructions follow access.view_codes, as the settings read does:
  // an editor without it gets no instructions to read, so none to type over unseen.
  const canViewInstructions = can('access.view_codes');

  // Loading
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loadGeneration = useRef(0);
  const loadedSettings = useRef<Record<string, unknown> | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // Section 1: Home Info
  const [homeName, setHomeName] = useState('');
  const [homeType, setHomeType] = useState('house');

  // Section 2: Guest Defaults
  const [defaultGuestHours, setDefaultGuestHours] = useState('48');
  const [defaultVisibility, setDefaultVisibility] = useState('members');
  const [guestWelcome, setGuestWelcome] = useState('');

  // Section 3: Home Details
  const [houseRules, setHouseRules] = useState('');
  const [parkingInstructions, setParkingInstructions] = useState('');
  const [entryInstructions, setEntryInstructions] = useState('');
  const [trashDay, setTrashDay] = useState('');
  const [localTips, setLocalTips] = useState('');

  // Section 4: Notifications
  const [notifBills, setNotifBills] = useState(true);
  const [notifTasks, setNotifTasks] = useState(true);
  const [notifMail, setNotifMail] = useState(true);
  const [notifDelivery, setNotifDelivery] = useState(true);
  const [notifGuestPass, setNotifGuestPass] = useState(true);

  // Section 5: Data Management
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteStep, setDeleteStep] = useState(0);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  // Unsaved edits handed back after an access re-check go over the next read, once.
  const restore = useRef<SettingsDraft | null>(null);
  const applyDraft = useCallback((kept: SettingsDraft) => {
    if (kept.name !== undefined) setHomeName(kept.name);
    if (kept.home_type !== undefined) setHomeType(kept.home_type);
    if (kept.house_rules !== undefined) setHouseRules(kept.house_rules);
    if (kept.parking_instructions !== undefined) setParkingInstructions(kept.parking_instructions);
    if (kept.entry_instructions !== undefined) setEntryInstructions(kept.entry_instructions);
    if (kept.trash_day !== undefined) setTrashDay(kept.trash_day);
    if (kept.local_tips !== undefined) setLocalTips(kept.local_tips);
    if (kept.guest_welcome_message !== undefined) setGuestWelcome(kept.guest_welcome_message);
    if (kept.default_visibility !== undefined) setDefaultVisibility(kept.default_visibility);
    if (kept.default_guest_pass_hours !== undefined) setDefaultGuestHours(kept.default_guest_pass_hours);
    if (kept.notifications) {
      setNotifBills(kept.notifications.bills);
      setNotifTasks(kept.notifications.tasks);
      setNotifMail(kept.notifications.mail);
      setNotifDelivery(kept.notifications.delivery);
      setNotifGuestPass(kept.notifications.guest_pass);
    }
  }, []);
  useEffect(() => {
    if (!draft) return;
    if (loadedSettings.current) applyDraft(draft);
    else restore.current = draft;
  }, [draft, applyDraft]);

  // Load settings
  const loadSettings = useCallback(async () => {
    const revision = ++loadGeneration.current;
    loadedSettings.current = null;
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.homeProfile.getHomeSettings(homeId);
      if (revision !== loadGeneration.current) return;
      const h = (res as Record<string, any> | null)?.home;
      const prefs = (res as Record<string, any> | null)?.preferences;
      if (
        !h || typeof h !== 'object' || Array.isArray(h) ||
        !prefs || typeof prefs !== 'object' || Array.isArray(prefs) ||
        (h.name !== null && typeof h.name !== 'string') ||
        (h.home_type !== null && typeof h.home_type !== 'string')
      ) {
        throw new Error('Home settings could not be loaded. Please try again.');
      }

      setHomeName(h.name ?? '');
      setHomeType(h.home_type || home?.home_type || 'house');

      setDefaultGuestHours(String(prefs.default_guest_pass_hours || h.default_guest_pass_hours || 48));
      setDefaultVisibility(prefs.default_visibility || h.default_visibility || 'members');
      setGuestWelcome(h.guest_welcome_message || '');

      setHouseRules(h.house_rules || '');
      setParkingInstructions(h.parking_instructions || '');
      setEntryInstructions(h.entry_instructions || '');
      setTrashDay(h.trash_day || '');
      setLocalTips(h.local_tips || '');

      const notifications = {
        bills: prefs.notifications?.bills !== false,
        tasks: prefs.notifications?.tasks !== false,
        mail: prefs.notifications?.mail !== false,
        delivery: prefs.notifications?.delivery !== false,
        guest_pass: prefs.notifications?.guest_pass !== false,
      };
      setNotifBills(notifications.bills);
      setNotifTasks(notifications.tasks);
      setNotifMail(notifications.mail);
      setNotifDelivery(notifications.delivery);
      setNotifGuestPass(notifications.guest_pass);

      // Compare the submitted values with this read, including empty fields.
      loadedSettings.current = {
        name: (h.name ?? '').trim() || null,
        home_type: h.home_type || home?.home_type || 'house',
        house_rules: (h.house_rules || '').trim(),
        parking_instructions: (h.parking_instructions || '').trim(),
        entry_instructions: (h.entry_instructions || '').trim(),
        trash_day: h.trash_day || '',
        local_tips: (h.local_tips || '').trim(),
        guest_welcome_message: (h.guest_welcome_message || '').trim(),
        default_visibility: prefs.default_visibility || h.default_visibility || 'members',
        default_guest_pass_hours: Number(prefs.default_guest_pass_hours || h.default_guest_pass_hours || 48),
        preferences: { notifications },
      };
      if (restore.current) {
        applyDraft(restore.current);
        restore.current = null;
      }
    } catch (error: unknown) {
      if (revision !== loadGeneration.current) return;
      setLoadError(failureMessage(error, 'Home settings could not be loaded. Please try again.'));
    } finally {
      if (revision === loadGeneration.current) setLoading(false);
    }
  }, [homeId, home, applyDraft]);

  useEffect(() => {
    void loadSettings();
    return () => { loadGeneration.current++; };
  }, [loadSettings, canEdit]);

  const form: SettingsForm = {
    name: homeName,
    home_type: homeType,
    house_rules: houseRules,
    parking_instructions: parkingInstructions,
    entry_instructions: entryInstructions,
    trash_day: trashDay,
    local_tips: localTips,
    guest_welcome_message: guestWelcome,
    default_visibility: defaultVisibility,
    default_guest_pass_hours: defaultGuestHours,
    notifications: { bills: notifBills, tasks: notifTasks, mail: notifMail, delivery: notifDelivery, guest_pass: notifGuestPass },
  };

  // The dashboard unmounts this tab while it re-checks access (a hidden tab, a refresh), so the last rendered
  // form's unsaved edits, if any, are handed up then.
  const latestForm = useRef(form);
  const handUp = useRef(onDraftUnmount);
  useEffect(() => { latestForm.current = form; handUp.current = onDraftUnmount; });
  useEffect(() => () => {
    const edits = loadedSettings.current ? unsavedEdits(latestForm.current, loadedSettings.current) : null;
    if (edits) handUp.current?.(edits);
  }, []);

  // Save all settings
  const handleSave = async () => {
    if (loading || loadError || saving || !canEdit || !loadedSettings.current) return;
    setSaving(true);
    setSaveMsg('');
    try {
      const draft = settingsPayload(form);
      // Omit untouched values so another editor's unrelated changes survive.
      const changes = Object.fromEntries(Object.entries(draft).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(loadedSettings.current?.[key])
          && (canViewInstructions || (key !== 'entry_instructions' && key !== 'parking_instructions')),
      ));
      if (Object.keys(changes).length > 0) {
        await api.homeProfile.updateHomeSettings(homeId, changes);
        if ('name' in changes) notifyHomesChanged();
      }
      // What was saved is no longer an unsaved edit.
      loadedSettings.current = draft;

      // The Home reload below remounts this tab, so confirm with a toast.
      toast.success('Settings saved');
      onHomeUpdate();
    } catch (err: unknown) {
      setSaveMsg(failureMessage(err, 'Failed to save settings. Please try again.'));
    }
    setSaving(false);
  };

  // Delete home
  const handleDelete = async () => {
    if (deleteConfirmText !== 'DELETE') return;
    setDeleting(true);
    try {
      await api.homes.deleteHome(homeId);
      window.location.href = '/app';
    } catch (err: unknown) {
      setSaveMsg(failureMessage(err, 'Failed to delete home'));
      setDeleting(false);
    }
  };

  if (loading) {
    return <div className="text-center py-12 text-app-text-muted text-sm">Loading settings...</div>;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={loadSettings} />;
  }

  const address = [home?.address, home?.address_line1, home?.address2].filter(Boolean).join(' ');
  const cityLine = [home?.city, home?.state, home?.zipcode, home?.zip_code].filter(Boolean).join(', ');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-app-text">Home Settings</h2>
          <p className="text-xs text-app-text-secondary mt-0.5">Manage your home&apos;s profile, defaults, and preferences</p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-3">
            {saveMsg && (
              <span className="text-xs text-red-600">
                {saveMsg}
              </span>
            )}
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 bg-gray-900 text-white text-sm font-medium rounded-lg hover:bg-gray-800 disabled:opacity-50 transition"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </div>

      {/* ===== Section 1: Home Info ===== */}
      <SettingsSection title="Home Info" icon="🏠">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-app-text-secondary mb-1">Home Name</label>
            {canEdit ? (
              <input
                value={homeName}
                disabled={saving}
                onChange={(e) => setHomeName(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
                placeholder="e.g., My Camas Home"
                maxLength={120}
              />
            ) : (
              <p className="text-sm text-app-text">{homeName || '—'}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-app-text-secondary mb-1">Address</label>
            <p className="text-sm text-app-text">{address || '—'}</p>
            {cityLine && <p className="text-xs text-app-text-secondary">{cityLine}</p>}
            {home?.verified && (
              <span className="inline-flex items-center gap-1 mt-1 text-[10px] text-green-600 font-medium">
                <span>✅</span> Verified — address cannot be changed
              </span>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-app-text-secondary mb-1">Home Type</label>
            {canEdit ? (
              <select
                value={homeType}
                disabled={saving}
                onChange={(e) => setHomeType(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
              >
                {HOME_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            ) : (
              <p className="text-sm text-app-text capitalize">{homeType?.replace('_', ' ') || '—'}</p>
            )}
          </div>

          {canEdit && (
            <Link href={`/app/homes/${homeId}/edit`} data-testid="home-settings-details"
              className="flex min-h-[44px] items-center justify-between rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text-strong transition hover:bg-app-hover">
              Rooms, size, year built, location and who can see it
              <ChevronRight className="h-4 w-4 text-app-text-muted" aria-hidden="true" />
            </Link>
          )}
        </div>
      </SettingsSection>

      {/* ===== Section 2: Guest Defaults ===== */}
      {canEdit && (
        <SettingsSection title="Guest Defaults" icon="🔗">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Default Guest Pass Expiry</label>
              <select
                value={defaultGuestHours}
                disabled={saving}
                onChange={(e) => setDefaultGuestHours(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
              >
                {GUEST_EXPIRY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Default Visibility for New Items</label>
              <select
                value={defaultVisibility}
                disabled={saving}
                onChange={(e) => setDefaultVisibility(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
              >
                {VISIBILITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              {/* Launch cut #7 (Household extras): the copy leaves bills out. */}
              <p className="text-[10px] text-app-text-muted mt-0.5">{launchFeatures.householdExtras ? 'Applies to new tasks, bills, documents, etc.' : 'Applies to new tasks, documents, etc.'}</p>
            </div>

            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Guest Welcome Message</label>
              <textarea
                value={guestWelcome}
                disabled={saving}
                onChange={(e) => setGuestWelcome(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
                placeholder="Welcome to our home! Please make yourself comfortable..."
                maxLength={2000}
              />
              <p className="text-[10px] text-app-text-muted mt-0.5">Shown at the top of guest passes</p>
            </div>
          </div>
        </SettingsSection>
      )}

      {/* ===== Section 3: Home Details ===== */}
      {canEdit && (
        <SettingsSection title="Home Details" icon="📋">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">House Rules</label>
              <textarea
                value={houseRules}
                disabled={saving}
                onChange={(e) => setHouseRules(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
                placeholder="e.g., No shoes inside, quiet hours after 10pm..."
                maxLength={2000}
              />
              <p className="text-[10px] text-app-text-muted mt-0.5">Shown to guests via guest passes</p>
            </div>

            {canViewInstructions && (
              <>
                <div>
                  <label className="block text-xs font-medium text-app-text-secondary mb-1">Parking Instructions</label>
                  <textarea
                    value={parkingInstructions}
                    disabled={saving}
                    onChange={(e) => setParkingInstructions(e.target.value)}
                    rows={2}
                    className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
                    placeholder="e.g., Park in driveway, street parking on Main St..."
                    maxLength={2000}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-app-text-secondary mb-1">Entry Instructions</label>
                  <textarea
                    value={entryInstructions}
                    disabled={saving}
                    onChange={(e) => setEntryInstructions(e.target.value)}
                    rows={2}
                    className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
                    placeholder="e.g., Front door code is 1234, ring bell twice..."
                    maxLength={2000}
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Trash day, for guests</label>
              <select
                value={trashDay}
                disabled={saving}
                onChange={(e) => setTrashDay(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
              >
                {DAYS_OF_WEEK.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
              <p className="mt-0.5 text-[10px] text-app-text-muted">
                Only people with a guest pass see this. Your own reminders come from the{' '}
                <Link href="/app/today#pickup-schedule" className="font-semibold text-primary-600 hover:underline">pickup days on Today</Link>.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Local Tips</label>
              <textarea
                value={localTips}
                disabled={saving}
                onChange={(e) => setLocalTips(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
                placeholder="e.g., Best coffee shop is 2 blocks north, grocery store on Oak Ave..."
                maxLength={2000}
              />
              <p className="text-[10px] text-app-text-muted mt-0.5">Helpful for Airbnb guests and visitors</p>
            </div>
          </div>
        </SettingsSection>
      )}

      {/* ===== Section 4: Notifications ===== */}
      <SettingsSection title="Notifications" icon="🔔">
        <div className="space-y-1">
          {/* Launch cut #7 (Household extras): bill and package-delivery toggles are hidden. */}
          {launchFeatures.householdExtras && <NotificationToggle label="Bill reminders" description="Get notified about upcoming due dates" checked={notifBills} onChange={setNotifBills} />}
          <NotificationToggle label="Task reminders" description="Reminders for assigned and overdue tasks" disabled={saving} checked={notifTasks} onChange={setNotifTasks} />
          <NotificationToggle label="Mail alerts" description={launchFeatures.householdExtras ? 'New mail and package notifications' : 'New mail notifications'} checked={notifMail} onChange={setNotifMail} />
          {launchFeatures.householdExtras && <NotificationToggle label="Delivery alerts" description="Package delivery status updates" checked={notifDelivery} onChange={setNotifDelivery} />}
          <NotificationToggle label="Guest pass activity" description="When someone views a guest pass" disabled={saving} checked={notifGuestPass} onChange={setNotifGuestPass} />
        </div>
        {/* These choices are saved, but no notification reads them yet (the same
            caption as the iOS and Android Home notifications screens). */}
        <p className="text-xs text-app-text-secondary mt-2">
          Per-home notification routing isn&apos;t live yet — these switches don&apos;t change what you receive.
        </p>
      </SettingsSection>

      {/* ===== Security & Privacy (security.manage) =====
          Discoverability and the owner-claim policy live on their own page, which
          nothing else in the app links to; iOS and Android list them in Home settings. */}
      {can('security.manage') && (
        <SettingsSection title="Security & Privacy" icon="🔒">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-app-text">Discoverability and owner claims</div>
              <div className="text-[10px] text-app-text-muted">Who can find this home, and whether ownership claims need review</div>
            </div>
            <Link
              href={`/app/homes/${homeId}/settings/security`}
              className="px-3 py-1.5 rounded-lg border border-app-border text-xs font-medium text-app-text-strong hover:bg-app-hover transition"
            >
              Manage
            </Link>
          </div>
        </SettingsSection>
      )}

      {/* ===== Leaving: done from My Homes, where every home of theirs has it ===== */}
      <SettingsSection title="Leaving" icon="🚪">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-app-text">Leave this home</div>
            <div className="text-[10px] text-app-text-muted">You lose what the household shares. The home stays for the others.</div>
          </div>
          <Link href="/app/homes" className="shrink-0 rounded-lg border border-app-border px-3 py-1.5 text-xs font-medium text-app-text-strong transition hover:bg-app-hover">
            Open My Homes
          </Link>
        </div>
      </SettingsSection>

      {/* ===== Section 5: Data Management (admins only) ===== */}
      {canManageDataDestruction && (
        <SettingsSection title="Data Management" icon="⚙️">
          <div className="space-y-4">
            {/* Ownership transfer is the apps' verified Owners flow (the API refuses the old
                admin hand-off), so this card offers deletion only. */}
            {/* Delete */}
            <div>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-red-700">Delete Home</div>
                  <div className="text-[10px] text-red-400">Permanently delete this home and all its data</div>
                </div>
                {!showDeleteConfirm && (
                  <button
                    onClick={() => { setShowDeleteConfirm(true); setDeleteStep(1); }}
                    className="px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100 transition"
                  >
                    Delete Home
                  </button>
                )}
              </div>

              {showDeleteConfirm && (
                <div className="mt-3 space-y-3">
                  {/* Step 1 */}
                  {deleteStep === 1 && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3 space-y-2">
                      <p className="text-sm font-semibold text-red-800">Are you sure?</p>
                      <p className="text-xs text-red-600">
                        This will permanently delete the home, all tasks, bills, documents, access codes,
                        guest passes, and member associations. This cannot be undone.
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setDeleteStep(2)}
                          className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700"
                        >
                          Yes, I understand
                        </button>
                        <button
                          onClick={() => { setShowDeleteConfirm(false); setDeleteStep(0); }}
                          className="px-3 py-1.5 border border-app-border text-app-text-secondary text-xs rounded-lg hover:bg-app-hover"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 2 */}
                  {deleteStep === 2 && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3 space-y-2">
                      <p className="text-sm font-semibold text-red-800">Final Confirmation</p>
                      <p className="text-xs text-red-600">
                        All {members.length} member{members.length !== 1 ? 's' : ''} will lose access.
                        All data will be permanently erased.
                      </p>
                      <div>
                        <label className="block text-[10px] text-red-600 mb-1">Type DELETE to confirm</label>
                        <input
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value.toUpperCase())}
                          className="w-full rounded-lg border border-red-300 px-3 py-2 text-sm font-mono"
                          placeholder="DELETE"
                          autoFocus
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setDeleteStep(3)}
                          disabled={deleteConfirmText !== 'DELETE'}
                          className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50"
                        >
                          Continue
                        </button>
                        <button
                          onClick={() => { setShowDeleteConfirm(false); setDeleteStep(0); setDeleteConfirmText(''); }}
                          className="px-3 py-1.5 border border-app-border text-app-text-secondary text-xs rounded-lg hover:bg-app-hover"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 3 */}
                  {deleteStep === 3 && (
                    <div className="bg-red-100 border border-red-300 rounded-lg p-4 text-center space-y-3">
                      <div className="text-3xl">⚠️</div>
                      <p className="text-sm font-bold text-red-800">
                        This is your last chance. Click below to permanently delete &ldquo;{home?.name || home?.address_line1 || 'this home'}&rdquo;.
                      </p>
                      <div className="flex gap-2 justify-center">
                        <button
                          onClick={handleDelete}
                          disabled={deleting}
                          className="px-4 py-2 bg-red-700 text-white text-sm font-bold rounded-lg hover:bg-red-800 disabled:opacity-50"
                        >
                          {deleting ? 'Deleting...' : 'Permanently Delete Home'}
                        </button>
                        <button
                          onClick={() => { setShowDeleteConfirm(false); setDeleteStep(0); setDeleteConfirmText(''); }}
                          className="px-4 py-2 border border-app-border text-app-text-secondary text-sm rounded-lg hover:bg-app-hover"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </SettingsSection>
      )}

      {/* Bottom Save button (mobile friendly) */}
      {canEdit && (
        <div className="flex items-center gap-3">
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex-1 py-2.5 bg-gray-900 text-white text-sm font-medium rounded-lg hover:bg-gray-800 disabled:opacity-50 transition"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          {saveMsg && (
            <span className="text-xs text-red-600">
              {saveMsg}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ---- Settings Section wrapper ----

function SettingsSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-app-surface rounded-xl border border-app-border p-5">
      <h3 className="text-sm font-semibold text-app-text mb-4 flex items-center gap-2">
        <span>{icon}</span>
        {title}
      </h3>
      {children}
    </div>
  );
}

// ---- Notification Toggle ----

function NotificationToggle({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center justify-between px-1 py-2.5 cursor-pointer hover:bg-app-hover rounded-lg transition">
      <div>
        <div className="text-sm text-app-text">{label}</div>
        <div className="text-[10px] text-app-text-muted">{description}</div>
      </div>
      <div
        aria-disabled={disabled}
        onClick={(e) => { e.preventDefault(); if (!disabled) onChange(!checked); }}
        className={`relative w-10 h-6 rounded-full transition-colors ${
          checked ? 'bg-gray-900' : 'bg-gray-300'
        }`}
      >
        <div
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-app-surface shadow transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-0.5'
          }`}
        />
      </div>
    </label>
  );
}
