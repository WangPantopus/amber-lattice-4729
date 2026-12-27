// @ts-nocheck
'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { ChevronLeft, Wallet, Package, Users, AlertCircle, Home, ClipboardList, AlertTriangle, Hammer, Clock, Building2, Folder, Key, Siren } from 'lucide-react';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

import { ShareCenter } from '@/components/home/share';
import type { GuestPassDraft } from '@/components/home/share/CreateGuestPass';
import { MembersSecurityTab as MembersSecurityTabComponent } from '@/components/home/members';
import { HomeSettingsTab } from '@/components/home/settings';
import type { SettingsDraft } from '@/components/home/settings/HomeSettingsTab';

import TaskSlidePanel from '@/components/home/TaskSlidePanel';
import { useHomeTaskActions } from '@/components/home/tasks/useHomeTaskActions';
import IssueSlidePanel, { type IssueDraft } from '@/components/home/IssueSlidePanel';
import BillSlidePanel from '@/components/home/BillSlidePanel';
import PackageSlidePanel from '@/components/home/PackageSlidePanel';

import InviteMemberModal from '@/components/home/InviteMemberModal';

import HomeHeader from '@/components/home/HomeHeader';
import DashboardCard from '@/components/home/DashboardCard';
import TodayCard from '@/components/home/TodayCard';
import UnifiedFAB from '@/components/UnifiedFAB';
import { QuickCreateIcons } from '@/lib/icons';
import { launchFeatures } from '@/lib/featureFlags';
import VerificationCenter from '@/components/home/VerificationCenter';
import HomeRecordEntry from '@/components/homeRecord/HomeRecordEntry';
import { HomeSaleQuestion } from '@/components/place/fastVerify/SaleQuestionCard';
import VendorsTab from '@/components/home/VendorsTab';
import { HomePermissionsProvider, useHomePermissions } from '@/components/home/useHomePermissions';

import {
  PropertyDetailsCardPreview,
  TasksCard, TasksCardPreview,
  HomeHelpCard, HomeHelpCardPreview,
  BillsBudgetCard, BillsBudgetCardPreview,
  CalendarCard, CalendarCardPreview,
  DeliveriesCard, DeliveriesCardPreview,
  MaintenanceCard, MaintenanceCardPreview,
  DocsCard, DocsCardPreview,
  AccessCard, AccessCardPreview,
  EmergencyCard, EmergencyCardPreview,
  PetsCard, PetsCardPreview,
  PollsCard, PollsCardPreview,
} from '@/components/home/cards';

import { useHomeData, type UseHomeDataReturn } from '@/hooks/useHomeData';
import { homeAccessFingerprint } from '@/components/home/homeAccessFingerprint';
import { useHomePanels } from '@/hooks/useHomePanels';
import { useHomeIntelligence } from '@/hooks/useHomeIntelligence';

import HealthScoreRing from '@/components/home/HealthScoreRing';
import SeasonalChecklist from '@/components/home/SeasonalChecklist';
import PropertyValueCard from '@/components/home/PropertyValueCard';
import BillTrendChart from '@/components/home/BillTrendChart';
import HomeTimeline from '@/components/home/HomeTimeline';
import HomeSummaryBoundary from '@/components/home/HomeSummaryBoundary';

type HighLevelTab = 'dashboard' | 'share' | 'security' | 'settings';

/** Sidebar items (Overview, Tasks, Issues, etc.) map to dashboard or a specific card/header tab */
const SIDEBAR_CARD_TABS = ['tasks', 'issues', 'bills', 'packages', 'documents', 'vendors', 'emergency'] as const;
const SIDEBAR_TO_EXPANDED_CARD: Record<string, string> = {
  tasks: 'tasks',
  issues: 'maintenance',
  bills: 'bills',
  packages: 'deliveries',
  documents: 'documents',
  vendors: 'vendors',
  emergency: 'emergency',
};

// The SDK rejects with a plain { message } object; keep the server's reason.
function writeFailureMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message
    : typeof (err as { message?: unknown } | null)?.message === 'string' ? (err as { message: string }).message : '';
  return message || fallback;
}

export default function HomeDashboardPage() {
  const params = useParams();
  const homeId = params.id as string;

  return (
    <HomePermissionsProvider key={homeId} homeId={homeId} keepsCopy>
      <InvitationsLink homeId={homeId} />
      <HomeDashboardContent />
    </HomePermissionsProvider>
  );
}

// The invitations page only manages household invitations, which needs members.manage
// (the dashboard's other invite entry points are gated the same way).
function InvitationsLink({ homeId }: { homeId: string }) {
  const { can } = useHomePermissions();
  if (!can('members.manage')) return null;
  return <div className="max-w-5xl mx-auto px-4 pt-4 md:pr-24 flex justify-end"><Link href={`/app/homes/${homeId}/invitations`} className="text-sm text-blue-600 dark:text-blue-400 underline">Manage invitations</Link></div>;
}

// A member's own typed new-issue draft, held above the access re-check that remounts the dashboard.
type KeptIssueDraft = { homeId: string; userId: string | null; draft: IssueDraft };
// The same for unsaved edits on the Settings tab.
type KeptSettingsDraft = { homeId: string; userId: string | null; draft: SettingsDraft };
// The same for a guest pass being set up on the Share tab.
type KeptGuestPassDraft = { homeId: string; userId: string | null; draft: GuestPassDraft };

function HomeDashboardContent() {
  const router = useRouter();
  const homeId = useParams().id as string;
  const { access, error: permissionsError, denied, needsVerification, loading: permissionsLoading, reload: reloadPermissions } = useHomePermissions();
  const data = useHomeData(homeId);
  const issueDraft = useRef<KeptIssueDraft | null>(null);
  const settingsDraft = useRef<KeptSettingsDraft | null>(null);
  const guestPassDraft = useRef<KeptGuestPassDraft | null>(null);
  const { loading, error } = data;
  const accessError = error || permissionsError || (!loading && !permissionsLoading &&
    (!access || (!access.hasAccess && !access.verification_required) || homeAccessFingerprint(access) !== data.accessFingerprint)
    ? 'Home access changed while loading. Reload to check current access.' : null);

  if (loading || permissionsLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-600 mx-auto" />
          <p className="mt-4 text-app-secondary">Loading home dashboard…</p>
        </div>
      </div>
    );
  }

  if (accessError && denied) {
    return (
      <div className="mx-auto max-w-md space-y-3 px-4 py-20 text-center">
        <h1 className="text-lg font-semibold text-app-text">You can’t open this home</h1>
        <p role="alert" className="text-sm text-app-text-secondary">You aren’t in this household, or not any more. Somebody who lives there can invite you.</p>
        <Link href="/app/homes" className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800">Open My Homes</Link>
      </div>
    );
  }

  if (accessError) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="mb-3 flex justify-center"><AlertCircle className="w-10 h-10 text-red-500" /></div>
          <p role="alert" className="text-red-600 font-medium">{accessError}</p>
          <button onClick={() => void Promise.all([data.refresh(), reloadPermissions()])} className="mt-4 mr-3 rounded-lg border border-app-border px-4 py-2 text-sm">Try again</button>
          <button
            onClick={() => router.push('/app')}
            className="mt-4 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm hover:bg-slate-800"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (!permissionsLoading && needsVerification) {
    return (
      <>
        {/* A person still verifying here can open the home's record too: the server shows them its open part. */}
        <div className="mx-auto max-w-lg px-4 pt-6"><HomeRecordEntry homeId={homeId} /></div>
        <VerificationCenter homeId={homeId} onRefresh={async () => { await Promise.all([data.refresh(), reloadPermissions()]); }} />
      </>
    );
  }

  // Unmount private panels, deferred summaries and local edits whenever authority retires.
  return <HomeDashboardReady key={homeId} homeId={homeId} data={data} issueDraft={issueDraft} settingsDraft={settingsDraft} guestPassDraft={guestPassDraft} />;
}

function HomeDashboardReady({ homeId, data, issueDraft, settingsDraft, guestPassDraft }: {
  homeId: string;
  data: UseHomeDataReturn;
  issueDraft: MutableRefObject<KeptIssueDraft | null>;
  settingsDraft: MutableRefObject<KeptSettingsDraft | null>;
  guestPassDraft: MutableRefObject<KeptGuestPassDraft | null>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    home, members, tasks, issues, bills, packages, documents, events,
    secrets, emergencies, nearbyGigs, homeGigs, pets, polls,
    currentUserId, taskSession, myAccess, can, refresh,
    setTasks, setIssues, setBills, setPackages, setSecrets,
  } = data;

  const { reload: reloadPermissions } = useHomePermissions();
  const reloadAccess = useCallback(() => { void Promise.all([refresh(), reloadPermissions()]); }, [refresh, reloadPermissions]);
  const intelligence = useHomeIntelligence(homeId, can, reloadAccess, data.keepsCopy);
  const { reloadSummary } = intelligence;
  const [selectedBillType, setSelectedBillType] = useState<string | null>(null);

  // Show toast when the season transitions
  useEffect(() => {
    if (intelligence.seasonTransition) {
      toast.info(`New season! Your ${intelligence.seasonTransition.toLabel} checklist is ready.`);
      intelligence.clearSeasonTransition();
    }
  }, [intelligence.seasonTransition, intelligence.clearSeasonTransition]);

  const {
    taskPanel, issuePanel, billPanel, packagePanel,
    inviteModal, expandedCard,
    openTaskPanel, closeTaskPanel,
    openIssuePanel, closeIssuePanel,
    openBillPanel, closeBillPanel,
    openPackagePanel, closePackagePanel,
    openInviteModal, closeInviteModal,
    setExpandedCard,
  } = useHomePanels();

  // A new-issue draft typed before an access re-check comes back only for the same member, the same Home and while
  // they can still report issues; otherwise it is dropped. Existing issues never reopen on their own.
  const canReportIssue = can('maintenance.edit') || can('maintenance.manage');
  const [restoredIssueDraft, setRestoredIssueDraft] = useState<IssueDraft | null>(null);
  const issueDraftChecked = useRef(false);
  useEffect(() => {
    if (issueDraftChecked.current) return;
    issueDraftChecked.current = true;
    const kept = issueDraft.current;
    issueDraft.current = null;
    if (!kept || kept.homeId !== homeId || kept.userId !== currentUserId || !canReportIssue) return;
    const { title, description, estimatedCost } = kept.draft;
    if (!title.trim() && !description.trim() && !estimatedCost.trim()) return;
    setRestoredIssueDraft(kept.draft);
    openIssuePanel();
  }, [issueDraft, homeId, currentUserId, canReportIssue, openIssuePanel]);
  const keepIssueDraft = useCallback((draft: IssueDraft) => {
    issueDraft.current = { homeId, userId: currentUserId, draft };
  }, [issueDraft, homeId, currentUserId]);
  const closeIssue = useCallback(() => {
    issueDraft.current = null;
    setRestoredIssueDraft(null);
    closeIssuePanel();
  }, [issueDraft, closeIssuePanel]);

  const tabFromUrl = searchParams.get('tab') || 'dashboard';
  const linkedType = searchParams.get('linkedType');
  const linkedId = searchParams.get('linkedId') || '';

  // Map sidebar tabs to content: members -> security; tasks/issues/bills/etc. -> dashboard (with card expanded)
  const effectiveTab: HighLevelTab =
    tabFromUrl === 'members'
      ? 'security'
      : SIDEBAR_CARD_TABS.includes(tabFromUrl as (typeof SIDEBAR_CARD_TABS)[number])
        ? 'dashboard'
        : (['dashboard', 'share', 'security', 'settings'].includes(tabFromUrl) ? tabFromUrl : 'dashboard') as HighLevelTab;
  const tab = effectiveTab;

  // Unsaved Settings edits come back after an access re-check only into the Settings tab, for the same member and the
  // same Home, while they can still edit it. Leaving the Settings tab drops them, as it always has.
  const canEditSettings = can('home.edit');
  const [restoredSettingsDraft, setRestoredSettingsDraft] = useState<SettingsDraft | null>(null);
  const settingsDraftChecked = useRef(false);
  useEffect(() => {
    if (settingsDraftChecked.current) return;
    settingsDraftChecked.current = true;
    const kept = settingsDraft.current;
    settingsDraft.current = null;
    if (!kept || tab !== 'settings' || kept.homeId !== homeId || kept.userId !== currentUserId || !canEditSettings) return;
    setRestoredSettingsDraft(kept.draft);
  }, [settingsDraft, tab, homeId, currentUserId, canEditSettings]);
  useEffect(() => {
    if (tab === 'settings') return;
    settingsDraft.current = null;
    setRestoredSettingsDraft(null);
  }, [tab, settingsDraft]);
  const keepSettingsDraft = useCallback((draft: SettingsDraft) => {
    settingsDraft.current = { homeId, userId: currentUserId, draft };
  }, [settingsDraft, homeId, currentUserId]);

  // A guest pass being set up comes back the same way: only into the Share tab, for the same member and the same Home,
  // while they can still manage guest passes. Leaving the Share tab drops it.
  const canManageGuestPasses = can('members.manage');
  const [restoredGuestPassDraft, setRestoredGuestPassDraft] = useState<GuestPassDraft | null>(null);
  const guestPassDraftChecked = useRef(false);
  useEffect(() => {
    if (guestPassDraftChecked.current) return;
    guestPassDraftChecked.current = true;
    const kept = guestPassDraft.current;
    guestPassDraft.current = null;
    if (!kept || tab !== 'share' || kept.homeId !== homeId || kept.userId !== currentUserId || !canManageGuestPasses) return;
    setRestoredGuestPassDraft(kept.draft);
  }, [guestPassDraft, tab, homeId, currentUserId, canManageGuestPasses]);
  useEffect(() => {
    if (tab === 'share') return;
    guestPassDraft.current = null;
    setRestoredGuestPassDraft(null);
  }, [tab, guestPassDraft]);
  const keepGuestPassDraft = useCallback((draft: GuestPassDraft) => {
    guestPassDraft.current = { homeId, userId: currentUserId, draft };
  }, [guestPassDraft, homeId, currentUserId]);

  // When sidebar links to a card (e.g. ?tab=tasks), expand that card; when Overview, collapse
  useEffect(() => {
    if (effectiveTab === 'dashboard' && SIDEBAR_CARD_TABS.includes(tabFromUrl as (typeof SIDEBAR_CARD_TABS)[number])) {
      const card = SIDEBAR_TO_EXPANDED_CARD[tabFromUrl];
      if (card) setExpandedCard(card);
    } else if (tabFromUrl === 'dashboard' || tabFromUrl === 'overview' || !tabFromUrl) {
      setExpandedCard(null);
    }
  }, [effectiveTab, tabFromUrl, setExpandedCard]);

  // Deferred intelligence data: load below-the-fold components when dashboard tab is active
  useEffect(() => {
    if (tab === 'dashboard') {
      // The Home's value is its confirmed owner's, as on Place.
      if (myAccess.isOwner) intelligence.ensurePropertyValue();
      intelligence.ensureBillTrends();
    }
  }, [tab, myAccess.isOwner, intelligence.ensurePropertyValue, intelligence.ensureBillTrends]);

  // Timeline loads separately (further below the fold)
  useEffect(() => {
    if (tab === 'dashboard') {
      intelligence.ensureTimeline();
    }
  }, [tab, intelligence.ensureTimeline]);

  const currentTaskAction = useHomeTaskActions(homeId, taskSession);
  const taskActionBusy = useRef(false);

  // ── Task handlers ──

  // Task saves and deletions are Home activity entries.
  const handleTaskSaved = useCallback((saved: import('@/components/home/tasks/homeTaskModel').HomeTask) => {
    setTasks(previous => previous.some(task => task.id === saved.id)
      ? previous.map(task => task.id === saved.id ? { ...task, ...saved } : task) : [saved, ...previous]);
    void reloadSummary('timeline');
  }, [setTasks, reloadSummary]);

  const handleTaskStatusChange = useCallback(async (taskId: string, newStatus: string) => {
    if (taskActionBusy.current) return;
    taskActionBusy.current = true;
    try {
      const client = currentTaskAction(); const revision = client.revision;
      const saved = await client.edit(taskId, { status: newStatus });
      client.requireCurrent(revision);
      if (currentTaskAction() === client) handleTaskSaved(saved);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Task update was not confirmed. Reload before retrying.');
    } finally { taskActionBusy.current = false; }
  }, [currentTaskAction, handleTaskSaved]);

  const handleTaskDelete = useCallback(async (taskId: string) => {
    if (taskActionBusy.current) return;
    taskActionBusy.current = true;
    try {
      const client = currentTaskAction(); const revision = client.revision;
      const yes = await confirmStore.open({ title: 'Delete this task?', confirmLabel: 'Delete', variant: 'destructive' });
      if (!yes) return;
      client.requireCurrent(revision);
      if (currentTaskAction() !== client) return;
      await client.delete(taskId);
      client.requireCurrent(revision);
      if (currentTaskAction() === client) {
        setTasks(previous => previous.filter(task => task.id !== taskId));
        void reloadSummary('timeline');
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Task deletion was not confirmed. Reload before retrying.');
    } finally { taskActionBusy.current = false; }
  }, [currentTaskAction, setTasks, reloadSummary]);

  // ── Issue handler ──

  const handleIssueSave = useCallback(
    async (data: Record<string, any>) => {
      if (issuePanel.issue) {
        const result = await api.homeProfile.updateHomeIssue(homeId, issuePanel.issue.id, data);
        setIssues((prev) => prev.map((i) => (i.id === issuePanel.issue.id ? { ...i, ...result.issue } : i)));
      } else {
        const result = await api.homeProfile.createHomeIssue(homeId, data);
        setIssues((prev) => [result.issue, ...prev]);
      }
      // Open issues are part of Home health.
      void reloadSummary('health');
    },
    [homeId, issuePanel.issue, setIssues, reloadSummary]
  );

  // ── Bill handlers ──

  const handleBillSave = useCallback(
    async (data: Record<string, any>) => {
      if (billPanel.bill) {
        const result = await api.homeProfile.updateHomeBill(homeId, billPanel.bill.id, data);
        setBills((prev) => prev.map((b) => (b.id === billPanel.bill.id ? { ...b, ...result.bill } : b)));
      } else {
        const result = await api.homeProfile.createHomeBill(homeId, data);
        setBills((prev) => [result.bill, ...prev]);
      }
    },
    [homeId, billPanel.bill, setBills]
  );

  const handleBillMarkPaid = useCallback(
    async (billId: string) => {
      try {
        const result = await api.homeProfile.updateHomeBill(homeId, billId, {
          status: 'paid',
          paid_at: new Date().toISOString(),
        });
        setBills((prev) => prev.map((b) => (b.id === billId ? { ...b, ...result.bill, status: 'paid' } : b)));
      } catch (err) {
        toast.error(writeFailureMessage(err, 'Bill update was not confirmed. Reload before retrying.'));
      }
    },
    [homeId, setBills]
  );

  // ── Package handlers ──

  // Mirrors the HomePackage update policy: managers edit any visible package;
  // editors only the packages they created. Gates row opening and Pick Up.
  const canEditPackage = useCallback(
    (pkg: Record<string, any>) => can('packages.manage') || (can('packages.edit') && pkg.created_by === currentUserId),
    [can, currentUserId]
  );

  const handlePackageSave = useCallback(
    async (data: Record<string, any>) => {
      if (packagePanel.pkg) {
        const result = await api.homeProfile.updateHomePackage(homeId, packagePanel.pkg.id, data);
        setPackages((prev) =>
          prev.map((p) => (p.id === packagePanel.pkg.id ? { ...p, ...result.package } : p))
        );
      } else {
        const result = await api.homeProfile.createHomePackage(homeId, data);
        setPackages((prev) => [result.package, ...prev]);
      }
    },
    [homeId, packagePanel.pkg, setPackages]
  );

  const handlePackageMarkPickedUp = useCallback(
    async (pkgId: string) => {
      try {
        const result = await api.homeProfile.updateHomePackage(homeId, pkgId, { status: 'picked_up' });
        setPackages((prev) =>
          prev.map((p) => (p.id === pkgId ? { ...p, ...result.package, status: 'picked_up' } : p))
        );
      } catch (err) {
        toast.error(writeFailureMessage(err, 'Package update was not confirmed. Reload before retrying.'));
      }
    },
    [homeId, setPackages]
  );

  // ── Stat helpers ──

  const activeTasks = data.summaryCounts?.tasks_open ?? 0;
  const openIssues = data.summaryCounts?.issues_open ?? 0;
  const billsDueCount = data.summaryCounts?.bills_due ?? 0;
  const pendingPkgs = data.summaryCounts?.packages_expected ?? 0;

  // ── Tab navigation ──

  const setHighLevelTab = (t: string) => {
    if (t === 'dashboard') {
      router.push(`/app/homes/${homeId}/dashboard`);
    } else {
      router.push(`/app/homes/${homeId}/dashboard?tab=${t}`);
    }
    setExpandedCard(null);
  };


  return (
    <div className="max-w-5xl mx-auto px-4 py-6 md:pb-32 md:pr-24">
      {/* Slide-over Panels */}
      <TaskSlidePanel
        open={taskPanel.open}
        onClose={closeTaskPanel}
        onSaved={handleTaskSaved}
        openingScope={taskSession}
        task={taskPanel.task}
        members={members}
        homeId={homeId}
      />
      <IssueSlidePanel
        open={issuePanel.open}
        onClose={closeIssue}
        onSave={handleIssueSave}
        issue={issuePanel.issue}
        canEdit={can('home.edit') || can('maintenance.manage')}
        draft={issuePanel.issue ? null : restoredIssueDraft}
        onDraftUnmount={keepIssueDraft}
      />
      <BillSlidePanel
        open={billPanel.open}
        onClose={closeBillPanel}
        onSave={handleBillSave}
        bill={billPanel.bill}
      />
      <PackageSlidePanel
        open={packagePanel.open}
        onClose={closePackagePanel}
        onSave={handlePackageSave}
        pkg={packagePanel.pkg}
      />

      {/* Modals */}
      <InviteMemberModal
        open={inviteModal}
        onClose={closeInviteModal}
        homeId={homeId}
      />

      {/* Header with High-Level Tabs */}
      <HomeHeader
        homeName={home?.name || home?.address || home?.address_line1 || 'Home Dashboard'}
        homeAddress={home?.name ? [home.address || home.address_line1, home.address2].filter(Boolean).join(' ') : undefined}
        roleBadge={myAccess.role_base}
        isOwner={myAccess.isOwner}
        homeId={homeId}
        activeTab={tab}
        // Only the tabs that open something for this person: passes are for who may hand them out, settings for who may
        // change them.
        hiddenTabs={[
          ...(canManageGuestPasses ? [] : ['share']),
          ...(['members.view', 'members.manage', 'security.manage', 'ownership.view'].some(can) ? [] : ['security']),
          ...(canEditSettings || can('security.manage') ? [] : ['settings']),
        ]}
        onTabChange={setHighLevelTab}
      />

      {/* After the county records a sale (VERIFY2): its notification opens this page. */}
      {tab === 'dashboard' && <HomeSaleQuestion homeId={homeId} address={home?.address || home?.address_line1 || home?.name || ''} className="mb-4" />}

      {/* The home's record (its own page): the server decides what each person here sees. */}
      {tab === 'dashboard' && <HomeRecordEntry homeId={homeId} className="mb-4" />}

      {/* Tab Content */}
      {tab === 'dashboard' && (
        <DashboardTab
          home={home}
          homeId={homeId}
          activeTasks={activeTasks}
          openIssues={openIssues}
          billsDueCount={billsDueCount}
          pendingPkgs={pendingPkgs}
          tasks={tasks}
          issues={issues}
          bills={bills}
          packages={packages}
          documents={documents}
          events={events}
          nearbyGigs={nearbyGigs}
          homeGigs={homeGigs}
          members={members}
          viewerId={currentUserId}
          secrets={secrets}
          emergencies={emergencies}
          can={can}
          isOwner={Boolean(myAccess.isOwner)}
          expandedCard={expandedCard}
          onExpandCard={setExpandedCard}
          onAddTask={() => openTaskPanel()}
          onTaskClick={(task: Record<string, any>) => openTaskPanel(task)}
          onTaskStatusChange={handleTaskStatusChange}
          onTaskDelete={handleTaskDelete}
          onAddIssue={() => openIssuePanel()}
          onViewIssue={(issue: Record<string, any>) => openIssuePanel(issue)}
          onAddBill={() => openBillPanel()}
          onMarkBillPaid={handleBillMarkPaid}
          onAddPackage={() => openPackagePanel()}
          canAddPackage={can('packages.edit') || can('packages.manage')}
          canEditPackage={canEditPackage}
          onPackageClick={(pkg: Record<string, any>) => { if (canEditPackage(pkg)) openPackagePanel(pkg); }}
          onMarkPackagePickedUp={handlePackageMarkPickedUp}
          onInviteMember={openInviteModal}
          onSecretsChange={(s: Record<string, any>[]) => setSecrets(() => s)}
          pets={pets}
          polls={polls}
          linkedType={linkedType}
          linkedId={linkedId}
          intelligence={intelligence}
          selectedBillType={selectedBillType}
          onBillTypeChange={setSelectedBillType}
          entityErrors={data.entityErrors}
          fromCopy={data.fromCopy}
          onReloadData={() => void refresh()}
        />
      )}

      {/* Sharing hands out access codes and emergency info, which never show from a copy. */}
      {tab === 'share' && data.fromCopy && <SensitiveSectionPending title="Share" icon={<Key className="w-5 h-5" />} />}
      {tab === 'share' && !data.fromCopy && (
        <ShareCenter
          homeId={homeId}
          home={home}
          secrets={secrets}
          emergencies={emergencies}
          can={can}
          onSecretsChange={(s: Record<string, any>[]) => setSecrets(() => s)}
          draft={restoredGuestPassDraft}
          onDraftUnmount={keepGuestPassDraft}
        />
      )}

      {tab === 'security' && (
        <MembersSecurityTabComponent
          homeId={homeId}
          home={home}
          members={members}
          can={can}
          currentUserId={currentUserId}
          onMembersChange={refresh}
        />
      )}

      {tab === 'settings' && (
        <HomeSettingsTab
          homeId={homeId}
          home={home}
          members={members}
          can={can}
          currentUserId={currentUserId}
          onHomeUpdate={refresh}
          draft={restoredSettingsDraft}
          onDraftUnmount={keepSettingsDraft}
        />
      )}

      {/* Unified FAB with home-specific actions */}
      {tab === 'dashboard' && (
        <UnifiedFAB
          contextActions={[
            ...(can('tasks.edit') || can('tasks.manage') ? [{ key: 'add-task', icon: QuickCreateIcons.task, label: 'Add Task', iconColor: 'text-emerald-600', onAction: () => openTaskPanel() }] : []),
            ...(can('maintenance.edit') || can('maintenance.manage') ? [{ key: 'report-issue', icon: QuickCreateIcons.issue, label: 'Report Issue', iconColor: 'text-amber-600', onAction: () => openIssuePanel() }] : []),
            // Launch cut #7 (Household extras): Track Bill / Track Package are hidden.
            ...(launchFeatures.householdExtras && can('finance.manage') ? [{ key: 'track-bill', icon: QuickCreateIcons.bill, label: 'Track Bill', iconColor: 'text-red-600', onAction: () => openBillPanel() }] : []),
            ...(launchFeatures.householdExtras && (can('packages.edit') || can('packages.manage')) ? [{ key: 'track-package', icon: QuickCreateIcons.package, label: 'Track Package', iconColor: 'text-violet-600', onAction: () => openPackagePanel() }] : []),
            ...(can('members.manage') ? [{ key: 'invite-member', icon: QuickCreateIcons.member, label: 'Invite Member', iconColor: 'text-orange-600', onAction: openInviteModal }] : []),
            // Launch cut #4 (Open Gigs): "Post Home Task" (open posting) is hidden.
            ...(launchFeatures.openGigs ? [{ key: 'post-home-task', icon: QuickCreateIcons.gig, label: 'Post Home Task', iconColor: 'text-primary-600', onAction: () => router.push(`/app/gigs/new?home_id=${homeId}`) }] : []),
          ]}
        />
      )}
    </div>
  );
}

// ── Dashboard Tab — Card-based "Household Control Center" ──

function DashboardTab({
  home,
  homeId,
  activeTasks,
  openIssues,
  billsDueCount,
  pendingPkgs,
  tasks,
  issues,
  bills,
  packages,
  documents,
  events,
  nearbyGigs,
  homeGigs,
  members,
  viewerId,
  secrets,
  emergencies,
  can,
  isOwner,
  expandedCard: requestedCard,
  onExpandCard,
  onAddTask,
  onTaskClick,
  onTaskStatusChange,
  onTaskDelete,
  onAddIssue,
  onViewIssue,
  onAddBill,
  onMarkBillPaid,
  onAddPackage,
  canAddPackage,
  canEditPackage,
  onPackageClick,
  onMarkPackagePickedUp,
  onInviteMember,
  onSecretsChange,
  pets,
  polls,
  linkedType,
  linkedId,
  intelligence,
  selectedBillType,
  onBillTypeChange,
  entityErrors,
  fromCopy,
  onReloadData,
}: {
  home: Record<string, any>;
  homeId: string;
  activeTasks: number;
  openIssues: number;
  billsDueCount: number;
  pendingPkgs: number;
  tasks: Record<string, any>[];
  issues: Record<string, any>[];
  bills: Record<string, any>[];
  packages: Record<string, any>[];
  documents: Record<string, any>[];
  events: Record<string, any>[];
  nearbyGigs: Record<string, any>[];
  homeGigs: Record<string, any>[];
  members: Record<string, any>[];
  viewerId?: string | null;
  secrets: Record<string, any>[];
  emergencies: Record<string, any>[];
  can: (perm: string) => boolean;
  isOwner: boolean;
  expandedCard: string | null;
  onExpandCard: (card: string | null) => void;
  onAddTask: () => void;
  onTaskClick: (task: Record<string, any>) => void;
  onTaskStatusChange: (taskId: string, newStatus: string) => void;
  onTaskDelete: (taskId: string) => void;
  onAddIssue: () => void;
  onViewIssue: (issue: Record<string, any>) => void;
  onAddBill: () => void;
  onMarkBillPaid: (billId: string) => void;
  onAddPackage: () => void;
  canAddPackage: boolean;
  canEditPackage: (pkg: Record<string, any>) => boolean;
  onPackageClick: (pkg: Record<string, any>) => void;
  onMarkPackagePickedUp: (pkgId: string) => void;
  onInviteMember: () => void;
  onSecretsChange: (s: Record<string, any>[]) => void;
  pets: Record<string, any>[];
  polls: Record<string, any>[];
  linkedType: string | null;
  linkedId: string;
  intelligence: ReturnType<typeof useHomeIntelligence>;
  selectedBillType: string | null;
  onBillTypeChange: (type: string) => void;
  entityErrors: UseHomeDataReturn['entityErrors'];
  fromCopy: boolean;
  onReloadData: () => void;
}) {
  const router = useRouter();
  const onBack = () => onExpandCard(null);
  // Launch cut #7 (Household extras): bills, calendar, packages, pets and
  // polls are hidden, so their cards (and ?tab=bills|packages) show the overview.
  // Launch cut #4 (Open Gigs): the same for Home Help (posting the Home's tasks for bids).
  const expandedCard = (!launchFeatures.householdExtras && ['bills', 'calendar', 'deliveries', 'pets', 'polls'].includes(requestedCard ?? ''))
    || (!launchFeatures.openGigs && requestedCard === 'homehelp')
    ? null : requestedCard;

  const cardPermissions: Record<string, string> = {
    tasks: 'tasks.view', bills: 'finance.view', calendar: 'calendar.view', deliveries: 'packages.view',
    maintenance: 'maintenance.view', documents: 'docs.view', emergency: 'emergency.view', vendors: 'vendors.view',
  };
  const cardEntities: Record<string, keyof UseHomeDataReturn['entityErrors']> = {
    homehelp: 'homeGigs', access: 'secrets', emergency: 'emergencies', pets: 'pets', polls: 'polls',
    documents: 'documents', bills: 'bills',
  };
  if (expandedCard && ((cardPermissions[expandedCard] && !can(cardPermissions[expandedCard]))
    || (expandedCard === 'access' && !can('access.view_wifi') && !can('access.view_codes')))) {
    return <div role="status"><p>This Home section is not available with your current access.</p><button onClick={onBack} className="mt-3 rounded-lg border px-3 py-2">Back to overview</button></div>;
  }
  const expandedError = expandedCard === 'homehelp' ? entityErrors.homeGigs || entityErrors.nearbyGigs
    : expandedCard ? entityErrors[cardEntities[expandedCard]] : undefined;
  if (expandedCard && expandedError) return <div><button onClick={onBack} className="mb-3 rounded-lg border px-3 py-2">Back to overview</button><HomeSummaryBoundary title="Home records" error={expandedError} loading={false} onRetry={onReloadData}>{null}</HomeSummaryBoundary></div>;
  // Sensitive sections never show from the copy kept from your last visit.
  const pendingCard = fromCopy && expandedCard ? SENSITIVE_CARDS[expandedCard] : undefined;
  if (pendingCard) return <div><button onClick={onBack} className="mb-3 rounded-lg border px-3 py-2">Back to overview</button><SensitiveCardPending {...pendingCard} /></div>;

  // If a card is expanded, show its full-view detail component
  if (expandedCard) {
    return (
      <div>
        {expandedCard === 'tasks' && (
          <TasksCard
            tasks={tasks}
            members={members}
            viewerId={viewerId}
            homeId={homeId}
            onAddTask={onAddTask}
            onTaskClick={onTaskClick}
            onTaskStatusChange={onTaskStatusChange}
            onTaskDelete={onTaskDelete}
            onBack={onBack}
          />
        )}
        {expandedCard === 'homehelp' && (
          <HomeHelpCard
            homeGigs={homeGigs}
            nearbyGigs={nearbyGigs}
            homeId={homeId}
            tasks={tasks}
            onBack={onBack}
          />
        )}
        {expandedCard === 'bills' && (
          <BillsBudgetCard
            bills={bills}
            homeId={homeId}
            members={members}
            onAddBill={onAddBill}
            onMarkBillPaid={onMarkBillPaid}
            onBack={onBack}
            canManage={can('finance.manage')}
            highlightBillId={linkedType === 'bill' ? linkedId : undefined}
          />
        )}
        {expandedCard === 'calendar' && (
          <CalendarCard
            tasks={can('tasks.view') ? tasks : []}
            bills={can('finance.view') ? bills : []}
            events={events}
            packages={can('packages.view') ? packages : []}
            onBack={onBack}
          />
        )}
        {expandedCard === 'deliveries' && (
          <DeliveriesCard
            packages={packages}
            homeId={homeId}
            onAddPackage={onAddPackage}
            canAddPackage={canAddPackage}
            canEditPackage={canEditPackage}
            onMarkPickedUp={onMarkPackagePickedUp}
            onPackageClick={onPackageClick}
            onBack={onBack}
            highlightPackageId={linkedType === 'package' ? linkedId : undefined}
          />
        )}
        {expandedCard === 'maintenance' && (
          <MaintenanceCard
            issues={issues}
            homeId={homeId}
            home={home}
            onAddIssue={onAddIssue}
            onViewIssue={onViewIssue}
            onBack={onBack}
            canManage={can('maintenance.edit') || can('maintenance.manage')}
            canViewVendors={can('vendors.view')}
          />
        )}
        {expandedCard === 'documents' && (
          <DocsCard
            documents={documents}
            homeId={homeId}
            onBack={onBack}
            highlightDocumentId={linkedType === 'document' ? linkedId : undefined}
            canShare={can('home.edit')}
          />
        )}
        {expandedCard === 'access' && (
          <AccessCard
            secrets={secrets}
            homeId={homeId}
            can={can}
            onSecretsChange={onSecretsChange}
            onBack={onBack}
          />
        )}
        {expandedCard === 'emergency' && (
          <EmergencyCard
            emergencies={emergencies}
            home={home}
            homeId={homeId}
            onBack={onBack}
            canManage={can('home.edit')}
          />
        )}
        {expandedCard === 'pets' && (
          <PetsCard homeId={homeId} onBack={onBack} />
        )}
        {expandedCard === 'polls' && (
          <PollsCard homeId={homeId} onBack={onBack} canEdit={can('home.edit')} />
        )}
        {expandedCard === 'vendors' && (
          <div className="space-y-4">
            <button onClick={onBack} className="text-sm text-app-secondary hover:text-app-strong transition flex items-center gap-1"><ChevronLeft className="w-4 h-4" /> Back</button>
            <VendorsTab homeId={homeId} />
          </div>
        )}
      </div>
    );
  }

  // Empty state
  const isEmpty = !fromCopy && tasks.length === 0 && issues.length === 0 && bills.length === 0 &&
    packages.length === 0 && documents.length === 0 && homeGigs.length === 0 &&
    events.length === 0 && secrets.length === 0 && emergencies.length === 0 && pets.length === 0 && polls.length === 0 && Object.keys(entityErrors).length === 0;

  // While bills are off there is nothing to add, so their history stands only for a home that has some, or shares it
  // (to be able to stop).
  const showsBills = intelligence.canReadBills && (launchFeatures.householdExtras
    || intelligence.billTrends?.bill_benchmark_opt_in === true || Object.keys(intelligence.billTrends?.bills_by_type ?? {}).length > 0);
  return (
    <div className="space-y-4">
      {/* Today Card — at-a-glance summary */}
      <TodayCard
        activeTasks={activeTasks}
        openIssues={openIssues}
        billsDueCount={billsDueCount}
        pendingPkgs={pendingPkgs}
        memberCount={can('members.view') ? members.length : null}
        events={events}
        onNavigateTab={(t) => onExpandCard(t)}
      />

      {/* Home summaries keep unavailable reads separate from valid empty data. */}
      <div className={`grid grid-cols-1 ${intelligence.canReadHealth ? 'md:grid-cols-2' : ''} gap-4`}>
        {intelligence.canReadHealth && <HomeSummaryBoundary title="Home health" error={intelligence.errors.health} loading={intelligence.healthLoading} onRetry={() => void intelligence.reloadSummary('health')}>
          <div className="flex flex-col items-center">
            <HealthScoreRing score={intelligence.healthScore?.score ?? 0} topIssue={intelligence.healthScore?.topIssue ?? null}
              // Launch cut #7 (Household extras): a top action that opens Bills is hidden.
              topAction={launchFeatures.householdExtras || !/\/bills(?:$|[/?#])/.test(intelligence.healthScore?.topAction?.route ?? '') ? (intelligence.healthScore?.topAction ?? null) : null}
              loading={intelligence.healthLoading}
              isNewHome={false} homeId={homeId}
              onActionPress={(route) => {
                const prefix = `/homes/${homeId}/`;
                const target = route.startsWith(prefix) ? route.slice(prefix.length) : '';
                const tab = ({ maintenance: 'issues', bills: 'bills', emergency: 'emergency', members: 'members', documents: 'documents', dashboard: 'dashboard' } as Record<string, string>)[target];
                // Launch cut #7 (Household extras): the Bills tab is hidden.
                if (tab === 'bills' && !launchFeatures.householdExtras) return;
                if (tab) router.push(`/app/homes/${homeId}/dashboard?tab=${tab}`);
              }} />
          </div>
        </HomeSummaryBoundary>}
        <HomeSummaryBoundary title="Seasonal checklist" error={intelligence.errors.checklist} loading={intelligence.checklistLoading} onRetry={() => void intelligence.reloadSummary('checklist')}>
          <SeasonalChecklist checklist={intelligence.checklist} loading={intelligence.checklistLoading}
            canEdit={can('home.edit')} busy={intelligence.checklistBusy}
            onComplete={(itemId) => void intelligence.completeChecklistItem(itemId)}
            onSkip={(itemId) => void intelligence.skipChecklistItem(itemId)}
            onHireHelp={(item) => router.push(`/app/gigs/new?${new URLSearchParams({
              prefill: JSON.stringify({ title: item.gig_title_suggestion || item.title, ...(item.gig_category ? { category: item.gig_category } : {}) }),
              homeChecklist: `${homeId}:${item.id}`,
            })}`)}
            onGenerate={() => void intelligence.generateChecklist()} />
        </HomeSummaryBoundary>
      </div>
      <div className={`grid grid-cols-1 ${isOwner && showsBills ? 'md:grid-cols-2' : ''} gap-4`}>
        {isOwner && <HomeSummaryBoundary title="Property information" error={intelligence.errors.property} loading={intelligence.propertyValueLoading} onRetry={() => void intelligence.reloadSummary('property')}>
          <PropertyValueCard data={intelligence.propertyValue} loading={intelligence.propertyValueLoading} />
        </HomeSummaryBoundary>}
        {showsBills && <HomeSummaryBoundary title="Bill trends" error={intelligence.errors.bills} loading={intelligence.billTrendsLoading} onRetry={() => void intelligence.reloadSummary('bills')}>
          <BillTrendChart data={intelligence.billTrends} selectedType={selectedBillType} onTypeChange={onBillTypeChange}
            // Launch cut #7 (Household extras): no "Add a bill"; the benchmark opt-in stays.
            loading={intelligence.billTrendsLoading} onAddBill={launchFeatures.householdExtras && can('finance.manage') ? onAddBill : undefined}
            savingPreference={intelligence.benchmarkBusy} onCurrencyChange={intelligence.setBillCurrency} onOptInChange={can('home.edit') ? (optedIn) => void intelligence.setBillBenchmarkOptIn(optedIn) : undefined} />
        </HomeSummaryBoundary>}
      </div>
      {intelligence.canReadTimeline && <HomeSummaryBoundary title="Home activity" error={intelligence.errors.timeline} loading={intelligence.timelineLoading} onRetry={() => void intelligence.reloadSummary('timeline')}>
        <HomeTimeline items={intelligence.timeline} loading={intelligence.timelineLoading}
          hasMore={intelligence.timelineHasMore} onLoadMore={() => void intelligence.loadMoreTimeline()} />
      </HomeSummaryBoundary>}

      {/* Card grid */}
      {!isEmpty ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <PropertyDetailsCardPreview
            home={home}
            onOpen={() => router.push(`/app/homes/${homeId}/property-details`)}
          />

          {can('tasks.view') && (
            <TasksCardPreview tasks={tasks} members={members} viewerId={viewerId} activeTasks={activeTasks} onExpand={() => onExpandCard('tasks')} />
          )}

          {/* Shown whenever the member can view the Home, so "No tasks posted" and the card's
              "Post Home Help Task" stay reachable when nothing is posted yet.
              Launch cut #4 (Open Gigs): hidden, since posting the Home's tasks for bids is. */}
          {launchFeatures.openGigs && can('home.view') && (
            <HomeSummaryBoundary title="Home help" error={entityErrors.homeGigs || entityErrors.nearbyGigs || null} loading={false} onRetry={onReloadData}><HomeHelpCardPreview homeGigs={homeGigs} nearbyGigs={nearbyGigs} onExpand={() => onExpandCard('homehelp')} /></HomeSummaryBoundary>
          )}

          {/* Launch cut #7 (Household extras): Bills, Calendar, Packages, Pets and Polls are hidden. */}
          {launchFeatures.householdExtras && can('finance.view') && (fromCopy ? <SensitiveCardPending {...SENSITIVE_CARDS.bills} /> : (
            <HomeSummaryBoundary title="Bills" error={entityErrors.bills || null} loading={false} onRetry={onReloadData}><BillsBudgetCardPreview bills={bills} billsDueCount={billsDueCount} onExpand={() => onExpandCard('bills')} /></HomeSummaryBoundary>
          ))}

          {launchFeatures.householdExtras && can('calendar.view') && <CalendarCardPreview events={events} onExpand={() => onExpandCard('calendar')} />}

          {launchFeatures.householdExtras && can('packages.view') && (
            <DeliveriesCardPreview packages={packages} pendingPkgs={pendingPkgs} onExpand={() => onExpandCard('deliveries')} />
          )}

          {can('maintenance.view') && (
            <MaintenanceCardPreview issues={issues} onExpand={() => onExpandCard('maintenance')} />
          )}

          {can('docs.view') && (fromCopy ? <SensitiveCardPending {...SENSITIVE_CARDS.documents} /> : (
            <HomeSummaryBoundary title="Documents" error={entityErrors.documents || null} loading={false} onRetry={onReloadData}><DocsCardPreview documents={documents} onExpand={() => onExpandCard('documents')} /></HomeSummaryBoundary>
          ))}

          {(can('access.view_wifi') || can('access.view_codes')) && (fromCopy ? <SensitiveCardPending {...SENSITIVE_CARDS.access} /> : (
            <HomeSummaryBoundary title="Access information" error={entityErrors.secrets || null} loading={false} onRetry={onReloadData}><AccessCardPreview secrets={secrets} onExpand={() => onExpandCard('access')} /></HomeSummaryBoundary>
          ))}

          {can('emergency.view') && (fromCopy ? <SensitiveCardPending {...SENSITIVE_CARDS.emergency} /> : <HomeSummaryBoundary title="Emergency information" error={entityErrors.emergencies || null} loading={false} onRetry={onReloadData}><EmergencyCardPreview emergencies={emergencies} onExpand={() => onExpandCard('emergency')} /></HomeSummaryBoundary>)}

          {launchFeatures.householdExtras && <HomeSummaryBoundary title="Pets" error={entityErrors.pets || null} loading={false} onRetry={onReloadData}><PetsCardPreview pets={pets} onExpand={() => onExpandCard('pets')} /></HomeSummaryBoundary>}

          {launchFeatures.householdExtras && <HomeSummaryBoundary title="Polls" error={entityErrors.polls || null} loading={false} onRetry={onReloadData}><PollsCardPreview polls={polls} onExpand={() => onExpandCard('polls')} /></HomeSummaryBoundary>}
        </div>
      ) : (
        <div className="bg-surface rounded-xl border border-app p-8 text-center">
          <div className="mb-3 flex justify-center"><Home className="w-12 h-12 text-app-muted" /></div>
          <div className="text-lg font-semibold text-app mb-1">Welcome to your home dashboard!</div>
          <p className="text-sm text-app-secondary max-w-sm mx-auto">
            Your household’s shared details and activity appear here.
          </p>
          <div className="flex items-center justify-center gap-3 mt-5 flex-wrap">
            <ActionPill icon={<Building2 className="w-4 h-4" />} label="Property Details" onClick={() => router.push(`/app/homes/${homeId}/property-details`)} />
            {(can('tasks.edit') || can('tasks.manage')) && <ActionPill icon={<ClipboardList className="w-4 h-4" />} label="Add Task" onClick={onAddTask} />}
            {(can('maintenance.edit') || can('maintenance.manage')) && <ActionPill icon={<AlertTriangle className="w-4 h-4" />} label="Report Issue" onClick={onAddIssue} />}
            {/* Launch cuts #7 (Track Bill / Track Package) and #4 (Post Home Gig) are hidden. */}
            {launchFeatures.householdExtras && (can('finance.manage')) && <ActionPill icon={<Wallet className="w-4 h-4" />} label="Track Bill" onClick={onAddBill} />}
            {launchFeatures.householdExtras && (can('packages.edit') || can('packages.manage')) && <ActionPill icon={<Package className="w-4 h-4" />} label="Track Package" onClick={onAddPackage} />}
            {(can('members.manage')) && <ActionPill icon={<Users className="w-4 h-4" />} label="Invite Member" onClick={onInviteMember} />}
            {launchFeatures.openGigs && <ActionPill icon={<Hammer className="w-4 h-4" />} label="Post Home Gig" onClick={() => router.push(`/app/gigs/new?home_id=${homeId}`)} />}
          </div>
        </div>
      )}
    </div>
  );
}

// Coming back to a Home shows the copy kept from your last visit while your access is checked again.
// Access codes, emergency info, documents and bills are never part of that copy: their cards say
// they are being checked until the re-check reads them (a moment after the page shows).
const SENSITIVE_CARDS: Record<string, { title: string; icon: ReactNode; visibility: 'members' | 'sensitive' }> = {
  documents: { title: 'Documents', icon: <Folder className="w-5 h-5" />, visibility: 'members' },
  access: { title: 'Access Codes', icon: <Key className="w-5 h-5" />, visibility: 'sensitive' },
  emergency: { title: 'Emergency', icon: <Siren className="w-5 h-5" />, visibility: 'members' },
  bills: { title: 'Bills & Budget', icon: <Wallet className="w-5 h-5" />, visibility: 'members' },
  calendar: { title: 'Calendar', icon: <Clock className="w-5 h-5" />, visibility: 'members' },
};

function PendingLines({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="animate-pulse space-y-2 py-1">
      <div className="h-3 w-2/3 rounded bg-app-surface-sunken" />
      <div className="h-3 w-1/2 rounded bg-app-surface-sunken" />
    </div>
  );
}

function SensitiveCardPending({ title, icon, visibility }: { title: string; icon: ReactNode; visibility: 'members' | 'sensitive' }) {
  return (
    <DashboardCard title={title} icon={icon} visibility={visibility}>
      <PendingLines label={`Checking ${title.toLowerCase()}`} />
    </DashboardCard>
  );
}

function SensitiveSectionPending({ title, icon }: { title: string; icon: ReactNode }) {
  return (
    <DashboardCard title={title} icon={icon}>
      <PendingLines label={`Checking your access before showing ${title.toLowerCase()}`} />
    </DashboardCard>
  );
}

function ActionPill({ icon, label, onClick }: { icon: ReactNode; label: string; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-4 py-2 bg-surface-muted hover:bg-surface-muted rounded-full text-sm font-medium text-app-strong transition"
    >
      <span className="flex items-center">{icon}</span>
      <span>{label}</span>
    </button>
  );
}
