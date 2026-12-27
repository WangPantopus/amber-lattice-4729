'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { removalLink } from '@/components/home/member-removals/removalModel';
import { useSavedRemoval } from '@/components/home/member-removals/useSavedRemoval';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, UserPlus, ShieldCheck, Shield, Key, User, Lock, Clock, ArrowLeftRight, UserMinus, Users, Mail } from 'lucide-react';
import * as api from '@pantopus/api';
import type { HouseholdAccessRequestRow, HouseholdRemovalVote } from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import ErrorState from '@/components/ui/ErrorState';
import InviteMemberModal from '@/components/home/InviteMemberModal';
import HouseholdVotes from '@/components/home/members/HouseholdVotes';
import MovedOutNotice from '@/components/home/members/MovedOutNotice';
import { failureMessage } from '@/components/home/share/shareFailure';
import { chosenUsername, usernameHandle } from '@pantopus/utils';
import { RETURN_REFRESH_MS, transientFailure } from '@/components/home/returnRefresh';
import { assignableRolesFor, mayRemoveMember } from '@/components/home/members/memberRoles';
import { useResidencyQueue } from '@/components/home/residency/queue/useResidencyQueue';
import { ResidencyQueueContent } from '@/components/home/residency/queue/ResidencyQueueContent';

const DISPLAY_ROLE_ORDER = ['owner', 'admin', 'manager', 'lease_resident', 'member', 'restricted_member', 'guest', 'service_provider'];
// `color` is a shade that keeps 12px bold text at WCAG AA (4.5:1) on the page and card backgrounds;
// `dark` is a lighter shade of the same hue, for text on dark mode's dark surfaces.
const ROLE_META: Record<string, { icon: typeof ShieldCheck; color: string; dark: string; label: string }> = {
  owner:             { icon: ShieldCheck, color: '#7c3aed', dark: '#a78bfa', label: 'Owner' },
  admin:             { icon: Shield,      color: '#0369a1', dark: '#38bdf8', label: 'Admin' },
  manager:           { icon: Key,         color: '#0e7490', dark: '#22d3ee', label: 'Manager' },
  lease_resident:    { icon: User,        color: '#047857', dark: '#34d399', label: 'Resident' },
  member:            { icon: User,        color: '#047857', dark: '#34d399', label: 'Member' },
  restricted_member: { icon: Lock,        color: '#b45309', dark: '#fbbf24', label: 'Restricted' },
  guest:             { icon: Clock,       color: '#6b7280', dark: '#9ca3af', label: 'Guest' },
  service_provider:  { icon: Key,         color: '#6b7280', dark: '#9ca3af', label: 'Service provider' },
};
const ACCENT_TEXT = 'text-[color:var(--accent)] dark:text-[color:var(--accent-dark)]';
const accentStyle = (meta: { color: string; dark: string }) => ({ '--accent': meta.color, '--accent-dark': meta.dark } as CSSProperties);

type MemberTab = 'members' | 'requests' | 'audit';

function formatRequestedIdentity(identity: string): string {
  const map: Record<string, string> = {
    owner: 'Owner',
    resident: 'Resident',
    household_member: 'Household member',
    guest: 'Guest',
  };
  return map[identity] || identity;
}

function requesterDisplayName(r: HouseholdAccessRequestRow): string {
  const u = r.requester;
  if (!u) return 'Unknown user';
  if (u.name) return u.name;
  const parts = [u.first_name, u.last_name].filter(Boolean);
  if (parts.length) return parts.join(' ');
  // A made-up username (user_…) says nothing about the person.
  return usernameHandle(u.username) || 'Unknown user';
}

function MembersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { id: homeId } = useParams<{ id: string }>();

  const [members, setMembers] = useState<any[]>([]);
  const savedRemoval = useSavedRemoval();
  const [auditLog, setAuditLog] = useState<any[]>([]);
  const [myAccess, setMyAccess] = useState<any>(null);
  const [accessRequests, setAccessRequests] = useState<HouseholdAccessRequestRow[]>([]);
  // Household removal votes (GET /:id/removal-votes): open votes this person decides or is the subject of, and the
  // members they could ask the household about now.
  const [removalVotes, setRemovalVotes] = useState<HouseholdRemovalVote[]>([]);
  const [canStartVoteFor, setCanStartVoteFor] = useState<string[]>([]);
  // "This person moved out" (GET /:id/moved-out-reports): a report about this person, and the members they reported or could.
  const [movedOut, setMovedOut] = useState<api.homeOwnership.MovedOutReports | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<MemberTab>('members');
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [busyConfirmId, setBusyConfirmId] = useState<string | null>(null);
  const [membersError, setMembersError] = useState('');
  const [requestsError, setRequestsError] = useState('');
  const [auditError, setAuditError] = useState('');
  const [roleMenuFor, setRoleMenuFor] = useState<string | null>(null);
  // Invite opens the Home's existing Invite Member panel, as on the dashboard.
  // ?invite=1 opens the invite at once (the guidance card "Invite your household").
  const [inviteOpen, setInviteOpen] = useState(() => searchParams.get('invite') === '1');
  const roleMenuRef = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const lastAttempt = useRef(0);
  const inFlight = useRef(0);
  const pageConfirmation = useRef<ReturnType<typeof confirmStore.getSnapshot>>(null);

  const tabFromUrl = searchParams.get('tab');
  const accessRequesterParam = searchParams.get('access_requester');

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const retire = useCallback(() => {
    generation.current++;
    const dialog = pageConfirmation.current;
    pageConfirmation.current = null;
    if (dialog && confirmStore.getSnapshot() === dialog) confirmStore.close(false);
    setRoleMenuFor(null); setMembers([]); setMyAccess(null); setAuditLog([]); setAuditError(''); setAccessRequests([]); setRequestsError(''); setMembersError(''); setBusyRequestId(null);
    setRemovalVotes([]); setCanStartVoteFor([]); setMovedOut(null);
  }, []);
  // A full load clears the page first. A background re-check (coming back to the page) keeps it and applies
  // only complete, verified answers; a refusal or an answer that doesn't verify reloads in full instead.
  const fetchData = useCallback(async (background = false) => {
    if (!homeId) return;
    if (!background) retire();
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker;
    lastAttempt.current = Date.now();
    if (!background) setLoading(true);
    inFlight.current++;
    const [membersRes, accessRes, auditRes, reqRes, votesRes, movedOutRes] = await Promise.allSettled([
      api.homeIam.getHomeMembers(homeId), api.homeIam.getMyHomeAccess(homeId),
      api.homeIam.getAuditLog(homeId), api.getHouseholdAccessRequests(homeId, { status: 'pending' }),
      api.homeOwnership.getRemovalVotes(homeId), api.homeOwnership.getMovedOutReports(homeId),
    ]).finally(() => { inFlight.current--; });
    if (!current()) return;
    const memberRows = (value: any) => {
      const rows = value?.occupants || value?.members;
      return Array.isArray(rows) && rows.every(m => m && m.home_id === homeId && typeof m.user_id === 'string' && m.is_active === true) ? rows : null;
    };
    const verifiedAccess = (access: any) => access?.hasAccess === true && Array.isArray(access.permissions) && access.permissions.every((p: unknown) => typeof p === 'string');
    if (background) {
      const settled = [membersRes, accessRes, auditRes, reqRes];
      if (settled.some(r => r.status === 'rejected' && !transientFailure(r.reason))
        || (membersRes.status === 'fulfilled' && !memberRows(membersRes.value))
        || (accessRes.status === 'fulfilled' && !verifiedAccess(accessRes.value))) { void fetchData(); return; }
      if (settled.some(r => r.status === 'rejected')) return;
      setMembersError(''); setAuditError(''); setRequestsError('');
    }
    if (membersRes.status === 'fulfilled') {
      const rows = memberRows(membersRes.value);
      if (rows) setMembers(rows);
      else setMembersError('The current member list could not be verified. Refresh to try again.');
    } else setMembersError((membersRes.reason as { statusCode?: number } | null)?.statusCode === 403
      ? 'You can’t see this household’s member list.'
      : 'The current member list could not be loaded. Refresh to check current household access.');
    if (accessRes.status === 'fulfilled' && verifiedAccess(accessRes.value)) setMyAccess(accessRes.value);
    if (auditRes.status === 'fulfilled') setAuditLog((auditRes.value as any)?.entries || (auditRes.value as any)?.log || []);
    else setAuditError(failureMessage(auditRes.reason, 'The audit log could not be loaded. Please try again.'));
    if (reqRes.status === 'fulfilled') setAccessRequests(reqRes.value.requests || []);
    else setRequestsError(failureMessage(reqRes.reason, 'Requests could not be loaded. Please try again.'));
    // Votes are extra: an answer that can't be read leaves them out rather than blocking the member list.
    if (votesRes.status === 'fulfilled' && Array.isArray(votesRes.value?.votes) && Array.isArray(votesRes.value?.can_start_for)) {
      setRemovalVotes(votesRes.value.votes); setCanStartVoteFor(votesRes.value.can_start_for);
    }
    if (movedOutRes.status === 'fulfilled' && Array.isArray(movedOutRes.value?.can_report)) setMovedOut(movedOutRes.value);
    setLoading(false);
  }, [homeId, retire]);

  useEffect(() => {
    let disposed = false;
    // Another account's household must never show, so an account change clears the page and reloads it.
    const refresh = () => { retire(); if (!disposed) void fetchData(); };
    // Coming back keeps the page (and any open dialog) and re-checks it behind the scenes.
    const resume = () => {
      if (disposed || document.visibilityState === 'hidden' || inFlight.current > 0
        || Date.now() - lastAttempt.current < RETURN_REFRESH_MS) return;
      void fetchData(true);
    };
    // Leaving the page (or the back/forward cache keeping it) clears it; a restored page loads in full.
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    const storage = (event: StorageEvent) => { if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) refresh(); };
    const unsubscribe = api.onTokenChange(refresh);
    window.addEventListener('focus', resume); window.addEventListener('pageshow', pageshow); window.addEventListener('pagehide', retire);
    window.addEventListener('storage', storage); document.addEventListener('visibilitychange', resume); void fetchData();
    return () => { disposed = true; retire(); unsubscribe(); window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', pageshow); window.removeEventListener('pagehide', retire);
      window.removeEventListener('storage', storage); document.removeEventListener('visibilitychange', resume); };
  }, [fetchData, retire]);

  useEffect(() => {
    if (tabFromUrl === 'requests') setTab('requests');
  }, [tabFromUrl]);

  const canManage = !membersError && myAccess?.hasAccess === true && myAccess.permissions.includes('members.manage');
  // Somebody who adds this address and says they live here waits in the residency queue; an invitation-link request waits
  // in accessRequests. Both are requests to join, so both are here.
  const residencyQueue = useResidencyQueue(homeId, canManage);
  const requestCount = accessRequests.length + residencyQueue.claims.length;

  const grouped = DISPLAY_ROLE_ORDER.reduce<Record<string, any[]>>((acc, role) => {
    const roleMembers = members.filter((m: any) => m.role === role || m.role_base === role);
    if (roleMembers.length > 0) acc[role] = roleMembers;
    return acc;
  }, {});

  useEffect(() => {
    if (!roleMenuFor) return;
    const pointer = (event: MouseEvent) => { if (!roleMenuRef.current?.contains(event.target as Node)) setRoleMenuFor(null); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setRoleMenuFor(null); };
    document.addEventListener('mousedown', pointer); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', pointer); document.removeEventListener('keydown', key); };
  }, [roleMenuFor]);

  // `role_question`: somebody invited as "Tenant / Roommate". Giving them a role, also the member's again, says which.
  const handleRoleChange = useCallback(async (member: any, nextRole: string, answers = false) => {
    setRoleMenuFor(null);
    const asked = answers && member.role_question === 'tenant_or_roommate';
    if (!canManage || !(assignableRolesFor(myAccess, member).includes(nextRole) || (asked && nextRole === 'member'))) return;
    const roleLabel = ROLE_META[nextRole]?.label || nextRole;
    const name = member.display_name || chosenUsername(member.user?.username || member.username) || 'this member';
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const confirmation = confirmStore.open({
      title: !asked ? 'Change Role' : nextRole === 'member' ? 'Roommate' : 'Tenant',
      description: !asked ? `Change ${member.display_name || member.email || 'this member'} to ${roleLabel}?`
        : nextRole === 'member' ? `Does ${name} share this home with the household? They can then also open the documents marked for members.`
        : `Does ${name} rent this home? They become a resident: tasks, who lives here, the Wi-Fi and the emergency information, without the documents.`,
      confirmLabel: !asked ? `Set as ${roleLabel}` : nextRole === 'member' ? 'Yes, a roommate' : 'Yes, a tenant',
      variant: 'primary',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    try {
      await api.homeIam.updateMemberRole(homeId!, member.user_id || member.id, { role_base: nextRole });
      if (!current()) return;
      toast.success(asked ? `${name} is ${nextRole === 'member' ? 'a roommate' : 'a tenant'}` : `Role changed to ${roleLabel}`);
      await fetchData();
    } catch (err: any) { if (current()) toast.error(err?.message || 'Failed to update role'); }
  }, [homeId, canManage, myAccess, fetchData]);

  // Someone who proved the address may remove a member whose access is a claim without managing members (claim_review).
  const handleRemove = useCallback((member: any) => {
    if ((!canManage && member.claim_review?.can_remove !== true) || typeof member.user_id !== 'string') return;
    router.push(removalLink(homeId, member.user_id));
  }, [homeId, canManage, router]);

  // "Yes, they live here": a claim steps back once someone proves the address, until one of them confirms it.
  const handleConfirmClaim = useCallback(async (member: any) => {
    if (member.claim_review?.can_confirm !== true || typeof member.user_id !== 'string' || !homeId) return;
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const name = member.display_name || chosenUsername(member.user?.username || member.username) || 'this member';
    const confirmation = confirmStore.open({
      title: 'Confirm they live here',
      // Somebody nobody answered never saw more than the overview; a claim that stepped back had its role's rights before.
      description: `Confirm that ${name} lives here? ${member.claim_review.reason === 'unanswered'
        ? 'They can then open what everybody who lives here can.' : 'What their role opens is open to them again.'} You can still remove them later.`,
      confirmLabel: 'Yes, they live here',
      variant: 'primary',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    setBusyConfirmId(member.user_id);
    try {
      await api.homeIam.confirmClaimMember(homeId, member.user_id);
      if (!current()) return;
      toast.success(`${name} is confirmed`);
      await fetchData();
    } catch (err: any) {
      if (current()) toast.error(err?.message || 'Could not confirm this member');
    } finally {
      if (current()) setBusyConfirmId(null);
    }
  }, [homeId, fetchData]);

  // Ask the household: a private vote on whether this member lives here (home claims plan, PR 5).
  const handleStartVote = useCallback(async (member: any) => {
    if (!homeId || typeof member.user_id !== 'string' || !canStartVoteFor.includes(member.user_id)) return;
    const name = member.display_name || chosenUsername(member.user?.username || member.username) || 'this member';
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const confirmation = confirmStore.open({
      title: 'Ask the household?',
      description: `This starts a private vote on whether ${name} lives here. Residents who have been here at least 7 days vote for 7 days; it needs most of them, and at least 2, to remove ${name}, and a removal takes effect only when the vote closes, so ${name} has time to contest it. ${name} keeps access while it’s open and is told a vote is open, but never who started it or how anyone voted. The household holds one vote at a time.`,
      confirmLabel: 'Start the vote',
      variant: 'destructive',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    try {
      await api.homeOwnership.startRemovalVote(homeId, member.user_id);
      if (!current()) return;
      toast.success('The vote is open. Your vote to remove them is counted.');
      await fetchData();
    } catch (err: any) { if (current()) toast.error(err?.message || 'The vote couldn’t start. Please try again.'); }
  }, [homeId, canStartVoteFor, fetchData]);

  // Tell Pantopus that a past tenant moved out. It changes nobody's access: Pantopus decides (homeMovedOutService).
  const handleMovedOut = useCallback(async (member: any) => {
    if (!homeId || typeof member.user_id !== 'string' || !movedOut?.can_report.includes(member.user_id)) return;
    const name = member.display_name || chosenUsername(member.user?.username || member.username) || 'this member';
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const confirmation = confirmStore.open({
      title: `Did ${name} move out?`,
      description: `We’ll tell Pantopus that ${name} doesn’t live here any more. ${name} keeps access until Pantopus decides, and is asked whether they still live here. They aren’t told who said so.`,
      confirmLabel: 'Tell Pantopus',
      variant: 'primary',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    try {
      await api.homeOwnership.reportMovedOut(homeId, member.user_id);
      if (!current()) return;
      toast.success('Thanks. Pantopus will look into it and tell you.');
      await fetchData();
    } catch (err: any) { if (current()) toast.error(err?.message || 'That wasn’t sent. Please try again.'); }
  }, [homeId, movedOut, fetchData]);

  const handleApproveAccessRequest = useCallback(async (requestId: string) => {
    if (!canManage || !homeId) return;
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const confirmation = confirmStore.open({
      title: 'Send invitation',
      description: 'This creates a personal invitation for them to accept in the app.',
      confirmLabel: 'Send invite',
      variant: 'primary',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    setBusyRequestId(requestId);
    try {
      await api.approveHouseholdAccessRequest(homeId, requestId);
      if (!current()) return;
      toast.success('Invitation sent');
      await fetchData();
    } catch (err: any) {
      if (current()) toast.error(err?.message || 'Failed to approve request');
    } finally {
      if (current()) setBusyRequestId(null);
    }
  }, [homeId, canManage, fetchData]);

  const handleRejectAccessRequest = useCallback(async (row: HouseholdAccessRequestRow) => {
    if (!canManage || !homeId) return;
    const revision = generation.current, token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const current = () => generation.current === revision && api.getAuthToken() === token && api.getApiBaseUrl() === origin
      && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker && document.visibilityState !== 'hidden';
    const confirmation = confirmStore.open({
      title: 'Decline request',
      description: `Decline ${requesterDisplayName(row)}'s request to join as ${formatRequestedIdentity(row.requested_identity)}?`,
      confirmLabel: 'Decline',
      variant: 'destructive',
    });
    const dialog = confirmStore.getSnapshot();
    pageConfirmation.current = dialog;
    const yes = await confirmation;
    if (pageConfirmation.current === dialog) pageConfirmation.current = null;
    if (!yes || !current()) return;
    setBusyRequestId(row.id);
    try {
      await api.rejectHouseholdAccessRequest(homeId, row.id);
      if (!current()) return;
      toast.success('Request declined');
      await fetchData();
    } catch (err: any) {
      if (current()) toast.error(err?.message || 'Failed to decline request');
    } finally {
      if (current()) setBusyRequestId(null);
    }
  }, [homeId, canManage, fetchData]);

  if (loading) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
          <h1 className="text-xl font-bold text-app-text">Members</h1>
        </div>
        {canManage && (
          <button onClick={() => setInviteOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition">
            <UserPlus className="w-4 h-4" /> Invite
          </button>
        )}
      </div>

      {savedRemoval && <div className="mb-4"><Link href="/app/homes/member-removals" className="text-sm text-blue-700 dark:text-blue-400 underline">Check an unfinished removal</Link></div>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void fetchData()} className="rounded-lg border border-app-border px-3 py-2 text-sm">Refresh members</button>
        {membersError && <p role="alert" className="text-sm text-amber-800">{membersError}</p>}
      </div>
      <HouseholdVotes homeId={homeId} votes={removalVotes} onChanged={() => void fetchData()} />
      {movedOut?.about_you && <MovedOutNotice homeId={homeId} report={movedOut.about_you} onChanged={() => void fetchData()} />}

      {/* Tabs */}
      <div className="flex border-b border-app-border mb-4 overflow-x-auto">
        <button type="button" onClick={() => setTab('members')} className={`px-4 py-2.5 text-sm font-medium transition whitespace-nowrap ${tab === 'members' ? 'text-emerald-600 border-b-2 border-emerald-600' : 'text-app-text-secondary hover:text-app-text'}`}>
          Members {membersError ? '(unavailable)' : `(${members.length})`}
        </button>
        {canManage && (
          <button type="button" onClick={() => setTab('requests')} className={`px-4 py-2.5 text-sm font-medium transition whitespace-nowrap ${tab === 'requests' ? 'text-emerald-600 border-b-2 border-emerald-600' : 'text-app-text-secondary hover:text-app-text'}`}>
            Requests {!requestsError && residencyQueue.phase !== 'error' && `(${requestCount})`}
          </button>
        )}
        {canManage && (
          <button type="button" onClick={() => setTab('audit')} className={`px-4 py-2.5 text-sm font-medium transition whitespace-nowrap ${tab === 'audit' ? 'text-emerald-600 border-b-2 border-emerald-600' : 'text-app-text-secondary hover:text-app-text'}`}>
            Audit Log
          </button>
        )}
      </div>

      {tab === 'members' ? (
        <div className="space-y-6">
          {Object.entries(grouped).map(([role, roleMembers]) => {
            const meta = ROLE_META[role] || ROLE_META.guest;
            const RoleIcon = meta.icon;
            return (
              <div key={role}>
                <div className="flex items-center gap-2 mb-3">
                  <RoleIcon className={`w-4 h-4 ${ACCENT_TEXT}`} style={accentStyle(meta)} />
                  <h2 className={`text-xs font-bold uppercase tracking-wide flex-1 ${ACCENT_TEXT}`} style={accentStyle(meta)}>{meta.label}s</h2>
                  <span className="text-xs text-app-text-muted bg-app-surface-sunken px-2 py-0.5 rounded-full">{roleMembers.length}</span>
                </div>
                <div className="space-y-1.5">
                  {roleMembers.map((member: any) => (
                    <div key={member.id || member.user_id} className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-3">
                      {/* The photo the member shows neighbors, as on the phones; their initial without one. */}
                      {member.avatar_url ? (
                        <Image src={member.avatar_url} alt="" width={40} height={40} sizes="40px" quality={75} className="w-10 h-10 rounded-full object-cover flex-shrink-0 bg-surface-muted" />
                      ) : (
                        <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: meta.color + '15' }}>
                          <span className={`text-sm font-bold ${ACCENT_TEXT}`} style={accentStyle(meta)}>
                            {(member.display_name || member.user?.name || chosenUsername(member.user?.username || member.username) || '?').charAt(0).toUpperCase()}
                          </span>
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-app-text truncate">{member.display_name || member.user?.name || chosenUsername(member.user?.username || member.username) || 'Household member'}</p>
                        {usernameHandle(member.username || member.user?.username) && <p className="text-xs text-app-text-muted">{usernameHandle(member.username || member.user?.username)}</p>}
                        {member.joined_at && <p className="text-[11px] text-app-text-muted mt-0.5">Joined {new Date(member.joined_at).toLocaleDateString()}</p>}
                        {member.claim_review && (
                          <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
                            {member.claim_review.reason === 'unanswered'
                              ? 'Proved the address by mail, and nobody at home answered. They see only the overview and tasks until you confirm they live here.'
                              : member.claim_review.set_aside
                              ? 'Joined this home before you verified your address. They see only the overview and tasks until you confirm they live here.'
                              : 'Claimed this home. A verified resident confirmed they live here.'}
                          </p>
                        )}
                        {canManage && member.role_question === 'tenant_or_roommate' && (
                          <div className="mt-1.5">
                            <p className="text-xs text-amber-800 dark:text-amber-300">
                              Invited as tenant or roommate. Which is it? Until you say so, the documents stay closed to them.
                            </p>
                            <div className="flex gap-2 mt-1.5">
                              {[['member', 'Roommate'], ['lease_resident', 'Tenant']].map(([role, label]) => (
                                <button key={role} type="button" onClick={() => void handleRoleChange(member, role, true)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 border border-emerald-600 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950 transition">
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {movedOut?.reported.includes(member.user_id) && (
                          <p className="text-xs text-app-text-secondary mt-1">You said they moved out. Pantopus is looking into it.</p>
                        )}
                      </div>
                      {movedOut?.can_report.includes(member.user_id) && (
                        <button type="button" onClick={() => void handleMovedOut(member)}
                          aria-label={`Tell Pantopus that ${member.display_name || chosenUsername(member.user?.username || member.username) || 'this member'} moved out`}
                          className="px-2 py-1 text-xs font-medium text-app-text-secondary border border-app-border rounded-lg hover:bg-app-hover transition flex-shrink-0">
                          Moved out?
                        </button>
                      )}
                      {canStartVoteFor.includes(member.user_id) && (
                        <button type="button" onClick={() => void handleStartVote(member)}
                          aria-label={`Ask the household whether ${member.display_name || chosenUsername(member.user?.username || member.username) || 'this member'} lives here`}
                          className="px-2 py-1 text-xs font-medium text-app-text-secondary border border-app-border rounded-lg hover:bg-app-hover transition flex-shrink-0">
                          Ask household
                        </button>
                      )}
                      {(canManage || member.claim_review) && role !== 'owner' && (
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {member.claim_review?.can_confirm && (
                            <button type="button" onClick={() => void handleConfirmClaim(member)} disabled={busyConfirmId === member.user_id}
                              className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 border border-emerald-600 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950 transition disabled:opacity-50">
                              Yes, they live here
                            </button>
                          )}
                          {canManage && assignableRolesFor(myAccess, member).length > 0 && (
                            <div className="relative" ref={roleMenuFor === member.user_id ? roleMenuRef : undefined}>
                              <button onClick={() => setRoleMenuFor(roleMenuFor === member.user_id ? null : member.user_id)} title="Change role"
                                aria-haspopup="menu" aria-expanded={roleMenuFor === member.user_id} className="p-1.5 text-app-text-secondary hover:bg-app-hover rounded-lg transition">
                                <ArrowLeftRight className="w-4 h-4" />
                              </button>
                              {roleMenuFor === member.user_id && (
                                <div className="absolute right-0 top-full mt-1 bg-app-surface border border-app-border rounded-lg shadow-lg py-1 z-20 min-w-[180px]" role="menu" aria-label="Change role">
                                  <p className="px-3 py-1.5 text-xs text-app-text-muted">Current role: {ROLE_META[member.role_base || member.role]?.label || member.role_base || member.role}</p>
                                  {assignableRolesFor(myAccess, member).map((r) => {
                                    const ChoiceIcon = ROLE_META[r].icon;
                                    return (
                                      <button key={r} onClick={() => handleRoleChange(member, r)} role="menuitem"
                                        className="w-full text-left px-3 py-2 text-sm text-app-text hover:bg-app-hover transition-colors focus-visible:outline-none focus-visible:bg-app-hover flex items-center gap-2">
                                        <ChoiceIcon className={`w-4 h-4 ${ACCENT_TEXT}`} style={accentStyle(ROLE_META[r])} />
                                        {/* Beside "Member" the word alone doesn't say what sets the two apart. */}
                                        {r === 'lease_resident' ? 'Resident (tenant)' : ROLE_META[r].label}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                          {((canManage && mayRemoveMember(myAccess, member)) || member.claim_review?.can_remove) && (
                            <button onClick={() => handleRemove(member)} title="Remove" aria-label={`Review removal of ${member.display_name || chosenUsername(member.user?.username || member.username) || 'this member'}`} className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition">
                              <UserMinus className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {!membersError && members.length === 0 && (
            <div className="text-center py-16"><Users className="w-10 h-10 mx-auto text-app-text-muted mb-3" /><p className="text-sm text-app-text-secondary">No members yet</p></div>
          )}

          {canManage && (
            <button onClick={() => setInviteOpen(true)}
              className="w-full flex items-center justify-center gap-2 py-3.5 bg-emerald-600 text-white rounded-xl font-semibold hover:bg-emerald-700 transition mt-4">
              <UserPlus className="w-5 h-5" /> Invite New Member
            </button>
          )}
        </div>
      ) : tab === 'requests' ? (
        canManage ? (
          <>
          {(residencyQueue.phase === 'error' || residencyQueue.claims.length > 0) && (
            <div className="mb-3"><ResidencyQueueContent homeId={homeId} queue={residencyQueue} fromMembers /></div>
          )}
          {requestsError ? (
            <ErrorState message={requestsError} onRetry={() => void fetchData()} />
          ) : requestCount > accessRequests.length && accessRequests.length === 0 ? null : accessRequests.length === 0 ? (
            <div className="text-center py-16 px-4">
              <Mail className="w-10 h-10 mx-auto text-app-text-muted mb-3" />
              <p className="text-sm text-app-text-secondary">No pending requests</p>
              <p className="text-xs text-app-text-muted mt-2 max-w-sm mx-auto">
                When someone adds this address and asks to join, their request appears here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {accessRequests.map((req) => {
                const highlight =
                  accessRequesterParam && accessRequesterParam === req.requester_user_id;
                return (
                  <div
                    key={req.id}
                    className={`flex flex-col sm:flex-row sm:items-start gap-3 bg-app-surface border rounded-xl p-4 ${
                      highlight ? 'border-emerald-500 ring-1 ring-emerald-500/30' : 'border-app-border'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-app-text">{requesterDisplayName(req)}</p>
                      <p className="text-xs text-app-text-secondary mt-0.5">
                        Wants to join as {formatRequestedIdentity(req.requested_identity)}
                      </p>
                      {req.created_at && (
                        <p className="text-[11px] text-app-text-muted mt-1">
                          Requested {new Date(req.created_at).toLocaleString()}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        disabled={busyRequestId === req.id}
                        onClick={() => handleRejectAccessRequest(req)}
                        className="px-3 py-1.5 text-sm font-medium rounded-lg border border-app-border text-app-text-secondary hover:bg-app-hover disabled:opacity-50"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busyRequestId === req.id}
                        onClick={() => handleApproveAccessRequest(req.id)}
                        className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 min-w-[88px]"
                      >
                        {busyRequestId === req.id ? '…' : 'Invite'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          </>
        ) : (
          <div className="text-center py-16 text-sm text-app-text-secondary">
            You don&apos;t have access to review requests.
          </div>
        )
      ) : (
        <div className="space-y-2">
          {auditError ? (
            <ErrorState message={auditError} onRetry={() => void fetchData()} />
          ) : auditLog.length === 0 ? (
            <div className="text-center py-16"><p className="text-sm text-app-text-secondary">No audit log entries</p></div>
          ) : auditLog.map((entry: any, idx: number) => (
            <div key={entry.id || idx} className="flex items-start gap-3 bg-app-surface border border-app-border rounded-lg p-3">
              <div className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-app-text">{entry.description || entry.action}</p>
                <p className="text-xs text-app-text-secondary mt-0.5">
                  {entry.actor_name || chosenUsername(entry.actor?.username) || 'System'}
                  {entry.target_name ? ` \u2192 ${entry.target_name}` : ''}
                </p>
                {entry.created_at && <p className="text-[11px] text-app-text-muted mt-0.5">{new Date(entry.created_at).toLocaleString()}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      <InviteMemberModal open={inviteOpen} onClose={() => setInviteOpen(false)} homeId={homeId} />
    </div>
  );
}

export default function MembersPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>}>
      <MembersContent />
    </Suspense>
  );
}
