'use client';

import { useState, useEffect, useCallback, useRef, useId } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { removalLink } from '../member-removals/removalModel';
import * as api from '@pantopus/api';
import SlidePanel from '../SlidePanel';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import ErrorState from '@/components/ui/ErrorState';
import { failureMessage } from '../share/shareFailure';
import { useHomePermissions } from '../useHomePermissions';
import { assignableRolesFor, mayRemoveMember } from './memberRoles';
import { toast } from '@/components/ui/toast-store';
import { accessEndLabel, homeInviteDates, lastAccessDay } from '@/lib/homeInviteDates';
import { chosenUsername, usernameHandle } from '@pantopus/utils';
import { launchFeatures } from '@/lib/featureFlags';

// ---- Permission display groups ----

const PERMISSION_GROUPS = [
  {
    label: 'Home',
    permissions: [
      { key: 'home.view', label: 'View home info' },
      { key: 'home.edit', label: 'Edit home profile' },
    ],
  },
  {
    label: 'Members',
    permissions: [
      { key: 'members.view', label: 'View members' },
      { key: 'members.manage', label: 'Manage members' },
    ],
  },
  {
    label: 'Calendar & Tasks',
    permissions: [
      { key: 'calendar.view', label: 'View calendar' },
      { key: 'calendar.edit', label: 'Edit calendar' },
      { key: 'tasks.view', label: 'View tasks' },
      { key: 'tasks.edit', label: 'Edit tasks' },
      { key: 'tasks.manage', label: 'Manage tasks' },
    ],
  },
  {
    label: 'Maintenance',
    permissions: [
      { key: 'maintenance.view', label: 'View issues' },
      { key: 'maintenance.edit', label: 'Edit issues' },
    ],
  },
  {
    label: 'Documents & Mailbox',
    permissions: [
      { key: 'docs.view', label: 'View docs' },
      { key: 'docs.upload', label: 'Upload docs' },
      { key: 'mailbox.view', label: 'View mailbox' },
    ],
  },
  {
    label: 'Access & Security',
    permissions: [
      { key: 'access.view_wifi', label: 'View WiFi' },
      { key: 'access.view_codes', label: 'View access codes' },
      { key: 'access.manage', label: 'Manage access' },
    ],
  },
  {
    label: 'Finance & Sensitive',
    permissions: [
      { key: 'finance.view', label: 'View finance' },
      { key: 'finance.manage', label: 'Manage finance' },
      { key: 'sensitive.view', label: 'View sensitive data' },
    ],
  },
];

const ROLE_CONFIG: Record<string, { color: string; icon: string; label: string }> = {
  owner:             { color: 'bg-amber-50 text-amber-700 border-amber-200', icon: '👑', label: 'Owner' },
  admin:             { color: 'bg-purple-50 text-purple-700 border-purple-200', icon: '🛡️', label: 'Admin' },
  manager:           { color: 'bg-indigo-50 text-indigo-700 border-indigo-200', icon: '🔧', label: 'Manager' },
  lease_resident:    { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: '🏠', label: 'Resident' },
  member:            { color: 'bg-blue-50 text-blue-700 border-blue-200', icon: '🏠', label: 'Member' },
  restricted_member: { color: 'bg-pink-50 text-pink-700 border-pink-200', icon: '👶', label: 'Restricted' },
  guest:             { color: 'bg-app-surface-raised text-app-text-secondary border-app-border', icon: '🎟️', label: 'Guest' },
  service_provider:  { color: 'bg-app-surface-raised text-app-text-secondary border-app-border', icon: '🔧', label: 'Service provider' },
};

// What each role gives (supabase/migrations/20261229400000_household_roles.sql). Bills and the calendar are named only where
// the website shows them (launch cut #7, Household extras).
const extras = launchFeatures.householdExtras;
const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin', description: `Everything except ownership: settings, members, door codes, repairs${extras ? ', bills' : ''}` },
  { value: 'manager', label: 'Manager', description: `Repairs${extras ? ', bills and the calendar' : ''}, and what a member sees. No member control` },
  // For somebody who rents the home from its owner: without the household's documents.
  { value: 'lease_resident', label: 'Resident', description: `Rents the home. Tasks, and sees members, Wi-Fi${extras ? ', the calendar, packages' : ''} and emergency info, not the documents` },
  { value: 'member', label: 'Member', description: `Tasks, and sees members, documents${extras ? ', emergency info and the calendar' : ' and emergency info'}` },
  { value: 'restricted_member', label: 'Restricted', description: 'Basic home information; additional access by permission' },
  { value: 'guest', label: 'Guest', description: 'Read-only access to shared info' },
];

interface MemberData {
  user_id: string;
  role?: string;
  role_base?: string;
  name?: string | null;
  display_name?: string | null;
  created_at?: string;
  start_at?: string | null;
  end_at?: string | null;
  access_end_at?: string | null;
  user?: {
    id?: string;
    name?: string;
    username?: string;
    displayName?: string;
    handle?: string;
    avatarUrl?: string | null;
    profile_picture_url?: string | null;
    avatar_url?: string;
  };
}

export default function MemberDetail({
  open,
  onClose,
  member,
  homeId,
  isOwner,
  onUpdate,
}: {
  open: boolean;
  onClose: () => void;
  member: MemberData | null;
  homeId: string;
  /** Owners also see the date access ends and the handover of the home. */
  isOwner: boolean;
  members: MemberData[];
  onUpdate: () => void;
  onRemoved: () => void;
}) {
  const router = useRouter();
  const { access, can } = useHomePermissions();
  const [permissions, setPermissions] = useState<string[]>([]);
  const [roleBase, setRoleBase] = useState('member');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const generation = useRef(0);
  const readSequence = useRef(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferConfirmText, setTransferConfirmText] = useState('');
  // When their access ends as saved, and the last day chosen in the field.
  const [accessEndsAt, setAccessEndsAt] = useState<string | null>(null);
  const [expiryDate, setExpiryDate] = useState('');
  const expiryInputId = useId();

  // The name the member's row shows: the one they show neighbors (display_name) first.
  const memberName = member?.display_name || member?.user?.displayName || chosenUsername(member?.user?.handle) || member?.user?.name || chosenUsername(member?.user?.username) || member?.name || 'Member';
  const memberUsername = chosenUsername(member?.user?.handle || member?.user?.username);
  const profilePic = member?.user?.avatarUrl || member?.user?.profile_picture_url || member?.user?.avatar_url;
  const isTargetOwner = member?.role === 'owner' || member?.role_base === 'owner';
  const joinedDate = member?.start_at || member?.created_at;
  // Whoever manages members may change somebody below their own role, as on the Members page.
  const assignable = member && can('members.manage') ? assignableRolesFor(access, member) : [];
  const canChange = assignable.length > 0;
  const canRemove = !!member && can('members.manage') && mayRemoveMember(access, member);

  const loadPermissions = useCallback(async (revision: number) => {
    if (!member) return;
    const sequence = ++readSequence.current;
    const current = () => revision === generation.current && sequence === readSequence.current;
    setLoading(true);
    setReadError('');
    try {
      const res = await api.homeIam.getMemberPermissions(homeId, member.user_id);
      if (!current()) return;
      setPermissions(res.permissions || []);
      setRoleBase(res.role_base || member.role_base || 'member');
    } catch (err: unknown) {
      if (!current()) return;
      setPermissions([]);
      setReadError(failureMessage(err, 'Member permissions could not be loaded. Please try again.'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [homeId, member]);

  // Retire reads and mutations when this panel no longer represents that member.
  useEffect(() => {
    const revision = ++generation.current;
    setPermissions([]);
    setError('');
    setReadError('');
    setSaving(false);
    setShowAdvanced(false);
    setShowTransfer(false);
    setTransferConfirmText('');
    setAccessEndsAt(member?.access_end_at || null);
    setExpiryDate(lastAccessDay(member?.access_end_at));
    if (open && member) void loadPermissions(revision);
    return () => { generation.current++; };
  }, [open, member, homeId, isOwner, loadPermissions]);

  const handleRoleChange = async (newRole: string) => {
    if (!member || saving || loading || readError) return;
    const revision = generation.current;
    setSaving(true);
    setError('');
    try {
      // A role change never carries access dates (ACCESS_WINDOW_CHANGE_FORBIDDEN):
      // the field below has its own request.
      await api.homeIam.updateMemberRole(homeId, member.user_id, {
        role_base: newRole,
      });
      if (revision !== generation.current) return;
      await loadPermissions(revision);
      if (revision === generation.current) onUpdate();
    } catch (err: unknown) {
      if (revision === generation.current) setError(failureMessage(err, 'Failed to change role'));
    } finally {
      if (revision === generation.current) setSaving(false);
    }
  };

  const handleTogglePermission = async (perm: string, allowed: boolean) => {
    if (!member || saving || loading || readError) return;
    const revision = generation.current;
    setSaving(true);
    setError('');
    try {
      await api.homeIam.toggleMemberPermission(homeId, member.user_id, { permission: perm, allowed });
      if (revision !== generation.current) return;
      if (allowed) {
        setPermissions((prev) => [...new Set([...prev, perm])]);
      } else {
        setPermissions((prev) => prev.filter((p) => p !== perm));
      }
    } catch (err: unknown) {
      if (revision === generation.current) setError(failureMessage(err, 'Failed to update permission'));
    } finally {
      if (revision === generation.current) setSaving(false);
    }
  };

  const handleRemove = () => {
    if (member) router.push(removalLink(homeId, member.user_id));
  };

  const handleTransfer = async () => {
    if (!member || saving || loading || readError || transferConfirmText.trim() !== 'TRANSFER') return;
    const revision = generation.current;
    setSaving(true);
    setError('');
    try {
      await api.homeProfile.transferAdmin(homeId, { new_admin_user_id: member.user_id });
      if (revision !== generation.current) return;
      setShowTransfer(false);
      onUpdate();
      onClose();
    } catch (err: unknown) {
      if (revision === generation.current) setError(failureMessage(err, 'Failed to transfer ownership'));
    } finally {
      if (revision === generation.current) setSaving(false);
    }
  };

  const saveAccessEnd = async (endsAt: string | null) => {
    if (!member || saving || loading || readError) return;
    const revision = generation.current;
    setSaving(true);
    setError('');
    try {
      const saved = await api.homeIam.setMemberAccessEnd(homeId, member.user_id, endsAt);
      if (revision !== generation.current) return;
      setAccessEndsAt(saved.access_end_at);
      setExpiryDate(lastAccessDay(saved.access_end_at));
      // The page loads again after a change and this panel closes with it, so say what is saved.
      toast.success(saved.access_end_at ? `${memberName} has access ${accessEndLabel(saved.access_end_at)}` : `${memberName} keeps access: no end day`);
      onUpdate();
    } catch (err: unknown) {
      if (revision === generation.current) setError(failureMessage(err, 'Failed to update when their access ends'));
    } finally {
      if (revision === generation.current) setSaving(false);
    }
  };

  // Human-readable permission summary. Emergency info comes with living here, so it has no switch of its own.
  const permSummary = PERMISSION_GROUPS
    .map((g) => ({
      label: g.label,
      perms: [...g.permissions, ...(g.label === 'Finance & Sensitive' ? [{ key: 'emergency.view', label: 'View emergency info' }] : [])]
        .filter((p) => permissions.includes(p.key)).map((p) => p.label),
    }))
    .filter((g) => g.perms.length > 0);

  const roleCfg = ROLE_CONFIG[roleBase] || ROLE_CONFIG.member;

  return (
    <SlidePanel open={open} onClose={onClose} title={memberName} subtitle={usernameHandle(memberUsername) || undefined}>
      <div className="space-y-5">
        {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</div>}

        {loading ? (
          <div className="flex justify-center py-8">
            <div className="w-6 h-6 border-2 border-app-border border-t-gray-700 rounded-full animate-spin" />
          </div>
        ) : readError ? (
          <ErrorState message={readError} onRetry={() => loadPermissions(generation.current)} />
        ) : (
          <>
            {/* Profile Header */}
            <div className="flex items-center gap-4">
              {/* The photo opens the profile the name links to. */}
              <UserAvatarLink href={memberUsername ? `/${memberUsername}` : null}>
                {profilePic ? (
                  <Image src={profilePic} alt={memberName} width={64} height={64} sizes="64px" quality={75} className="w-16 h-16 rounded-full object-cover" />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-app-surface-sunken flex items-center justify-center text-xl font-bold text-app-text-secondary">
                    {memberName[0]?.toUpperCase() || '?'}
                  </div>
                )}
              </UserAvatarLink>
              <div>
                <UserIdentityLink
                  userId={member?.user_id || member?.user?.id}
                  username={memberUsername}
                  displayName={memberName}
                  avatarUrl={profilePic}
                  textClassName="text-lg font-semibold text-app-text hover:text-primary-600"
                />
                <div className="flex items-center gap-2 mt-1">
                  <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full border ${roleCfg.color}`}>
                    {roleCfg.icon} {roleCfg.label}
                  </span>
                  {isTargetOwner && <span className="text-[10px] text-amber-600 font-medium">Primary Admin</span>}
                </div>
                {joinedDate && (
                  <p className="text-[10px] text-app-text-muted mt-1">
                    Joined {new Date(joinedDate).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}
                  </p>
                )}
                {accessEndsAt && (
                  <p className="text-[10px] text-orange-600 mt-0.5">
                    Has access {accessEndLabel(accessEndsAt)}
                  </p>
                )}
              </div>
            </div>

            {/* Permissions Summary */}
            <div>
              <h4 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-2">Permissions</h4>
              {permSummary.length > 0 ? (
                <div className="space-y-2">
                  {permSummary.map((group) => (
                    <div key={group.label} className="bg-app-surface-raised rounded-lg px-3 py-2">
                      <p className="text-[10px] font-semibold text-app-text-muted uppercase tracking-wider">{group.label}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {group.perms.map((p) => (
                          <span key={p} className="text-xs text-app-text-secondary bg-app-surface rounded px-2 py-0.5 border border-app-border">
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-app-text-muted">No specific permissions assigned</p>
              )}
            </div>

            {/* ===== Admin Actions ===== */}
            {!isTargetOwner && (canChange || canRemove) && (
              <div className="border-t border-app-border-subtle pt-4 space-y-4">
                <h4 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider">Admin Actions</h4>

                {/* Role Change */}
                {canChange && <div>
                  <label className="block text-xs font-medium text-app-text-secondary mb-1.5">Change Role</label>
                  <div className="space-y-1.5">
                    {ROLE_OPTIONS.filter((r) => r.value === roleBase || assignable.includes(r.value)).map((r) => (
                      <button
                        key={r.value}
                        onClick={() => handleRoleChange(r.value)}
                        disabled={saving || roleBase === r.value}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition text-sm ${
                          roleBase === r.value
                            ? 'bg-gray-900 text-white border-gray-900'
                            : 'bg-app-surface text-app-text-strong border-app-border hover:border-app-border disabled:opacity-50'
                        }`}
                      >
                        <div className="font-medium text-xs">{r.label}</div>
                        <div className={`text-[10px] mt-0.5 ${roleBase === r.value ? 'text-gray-300' : 'text-app-text-muted'}`}>
                          {r.description}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>}

                {/* Access Expiry */}
                {canChange && <div>
                  <label htmlFor={expiryInputId} className="block text-xs font-medium text-app-text-secondary mb-1">Last day with access</label>
                  <div className="flex items-center gap-2">
                    <input
                      id={expiryInputId}
                      type="date"
                      value={expiryDate}
                      min={lastAccessDay(new Date().toISOString())}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="flex-1 rounded-lg border border-app-border px-3 py-2 text-sm"
                    />
                    {/* The chosen day counts in full, as in an invitation. */}
                    <button
                      onClick={() => saveAccessEnd(homeInviteDates('', expiryDate).end_at!)}
                      disabled={saving || !expiryDate || expiryDate === lastAccessDay(accessEndsAt)}
                      className="px-3 py-2 rounded-lg bg-gray-900 text-white text-xs font-medium hover:bg-gray-800 disabled:opacity-50 transition"
                    >
                      Set
                    </button>
                  </div>
                  <p className="text-[10px] text-app-text-muted mt-0.5">
                    {!accessEndsAt && 'No end day: they keep access until somebody changes it.'}
                    {accessEndsAt && (
                      <button onClick={() => saveAccessEnd(null)} disabled={saving} className="font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50">
                        Remove the end day
                      </button>
                    )}
                  </p>
                </div>}

                {/* Advanced Permissions */}
                {canChange && <div>
                  <button
                    onClick={() => setShowAdvanced(!showAdvanced)}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    {showAdvanced ? '— Hide' : '+ Show'} advanced permissions
                  </button>

                  {showAdvanced && (
                    <div className="mt-3 space-y-3">
                      {PERMISSION_GROUPS.map((group) => (
                        <div key={group.label}>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-app-text-muted mb-1">
                            {group.label}
                          </p>
                          <div className="space-y-0.5">
                            {group.permissions.map((perm) => {
                              const hasIt = permissions.includes(perm.key);
                              return (
                                <label
                                  key={perm.key}
                                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-app-hover cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={hasIt}
                                    onChange={() => handleTogglePermission(perm.key, !hasIt)}
                                    disabled={saving}
                                    className="w-4 h-4 rounded border-app-border text-blue-600 focus:ring-blue-500"
                                  />
                                  <span className="text-sm text-app-text-strong">{perm.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>}

                {/* Remove Member */}
                {canRemove && <div className="border-t border-app-border-subtle pt-3">
                  <button onClick={handleRemove} className="text-sm text-red-600 hover:text-red-700 font-medium">
                    Review removal from home
                  </button>
                </div>}

                {/* Transfer Ownership */}
                {isOwner && <div className="border-t border-app-border-subtle pt-3">
                  {!showTransfer ? (
                    <button
                      onClick={() => setShowTransfer(true)}
                      className="text-[10px] text-app-text-muted hover:text-app-text-secondary font-medium"
                    >
                      Transfer primary admin to this member...
                    </button>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                      <p className="text-sm font-semibold text-amber-800">Transfer Home Ownership</p>
                      <p className="text-xs text-amber-700">
                        This will make <strong>{memberName}</strong> the primary admin. You will be demoted to admin.
                        This action cannot be easily undone.
                      </p>
                      <div>
                        <label className="block text-[10px] text-amber-600 mb-1">Type TRANSFER to confirm</label>
                        <input
                          value={transferConfirmText}
                          onChange={(e) => setTransferConfirmText(e.target.value)}
                          className="w-full rounded-lg border border-amber-300 px-3 py-2 text-sm font-mono"
                          placeholder="TRANSFER"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={handleTransfer}
                          disabled={saving || transferConfirmText.trim() !== 'TRANSFER'}
                          className="px-3 py-1.5 bg-amber-600 text-white text-xs font-semibold rounded-lg hover:bg-amber-700 disabled:opacity-50"
                        >
                          {saving ? 'Transferring...' : 'Transfer Ownership'}
                        </button>
                        <button
                          onClick={() => { setShowTransfer(false); setTransferConfirmText(''); }}
                          className="px-3 py-1.5 border border-app-border text-app-text-secondary text-xs font-medium rounded-lg hover:bg-app-hover"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>}
              </div>
            )}
          </>
        )}
      </div>
    </SlidePanel>
  );
}
