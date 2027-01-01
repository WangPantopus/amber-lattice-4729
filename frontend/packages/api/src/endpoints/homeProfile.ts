// ============================================================
// HOME PROFILE ENDPOINTS
// Dashboard data: tasks, issues, bills, packages, members, etc.
// Maps to the new Home Profile tables (HomeTask, HomeBill, etc.)
// ============================================================

import apiClient, { get, post, put, patch, del, RECORD_VOCABULARY } from '../client';
import type { HomeEmergencyType, HomePoll, HomePollOption, HomePollType, HomePollStatus } from '@pantopus/types';
import { assertHomeTaskSession, taskSessionHeaders, rethrowTaskSessionError, type HomeTaskSessionScope } from '../taskSessionScope';

// ---- HomeTask ----

export async function getHomeTasks(homeId: string, params?: {
  status?: string;
  limit?: number;
}) {
  return get<{ tasks: any[]; task_session: HomeTaskSessionScope }>(`/api/homes/${homeId}/tasks`, params);
}

export async function createHomeTask(homeId: string, data: {
  task_type: string;
  title: string;
  description?: string;
  assigned_to?: string;
  due_at?: string;
  priority?: string;
  budget?: number;
}, scope?: HomeTaskSessionScope) {
  if (scope) { if (scope.home_id !== homeId) throw new Error('The Home changed. Reopen the task.'); await assertHomeTaskSession(scope); }
  const result = await post<{ task: any }>(`/api/homes/${homeId}/tasks`, data, { headers: taskSessionHeaders(scope) }).catch(rethrowTaskSessionError);
  if (scope) await assertHomeTaskSession(scope, result.task?.id || null);
  return result;
}

export async function updateHomeTask(homeId: string, taskId: string, data: Partial<{
  title: string;
  description: string;
  status: string;
  assigned_to: string;
  priority: string;
  due_at: string;
}>, scope?: HomeTaskSessionScope) {
  if (scope) { if (scope.home_id !== homeId) throw new Error('The Home changed. Reopen the task.'); await assertHomeTaskSession(scope, taskId); }
  const result = await put<{ task: any }>(`/api/homes/${homeId}/tasks/${taskId}`, data, { headers: taskSessionHeaders(scope) }).catch(rethrowTaskSessionError);
  if (scope) await assertHomeTaskSession(scope, taskId);
  return result;
}

export async function deleteHomeTask(homeId: string, taskId: string, scope?: HomeTaskSessionScope) {
  if (scope) { if (scope.home_id !== homeId) throw new Error('The Home changed. Reopen the task.'); await assertHomeTaskSession(scope, taskId); }
  const result = await del(`/api/homes/${homeId}/tasks/${taskId}`, undefined, { headers: taskSessionHeaders(scope) }).catch(rethrowTaskSessionError);
  if (scope) await assertHomeTaskSession(scope, taskId);
  return result;
}

// ---- Home Gigs (posted from this home) ----

export async function getHomeGigs(homeId: string, params?: {
  status?: string;
  limit?: number;
}) {
  return get<{ gigs: any[] }>(`/api/homes/${homeId}/gigs`, params);
}

// ---- Nearby Gigs ----

export async function getNearbyGigs(homeId: string, params?: {
  limit?: number;
  radius?: number;
}) {
  return get<{ gigs: any[] }>(`/api/homes/${homeId}/nearby-gigs`, params);
}

// ---- HomeIssue ----

function confirmedHomeIssue(result: { issue: any }, homeId: string, issueId?: string, status?: string) {
  const issue = result?.issue;
  if (!issue || typeof issue.id !== 'string' || !issue.id || issue.home_id !== homeId ||
      typeof issue.title !== 'string' || (issueId !== undefined && issue.id !== issueId) ||
      (status !== undefined && issue.status !== status)) {
    throw new Error('Issue save was not confirmed. Reload before retrying.');
  }
  return result;
}

export async function getHomeIssues(homeId: string, params?: {
  status?: string;
  severity?: string;
}) {
  return get<{ issues: any[] }>(`/api/homes/${homeId}/issues`, params);
}

/** Work on the home that was written down: a visit saved from a Crew Day, or what somebody logged. The server gives it only to who may see the home's maintenance. */
export interface HomeMaintenanceEntry { id: string; task: string | null; vendor: string | null; performed_at: string | null; cost: number | string | null; status: string }
export async function getHomeMaintenance(homeId: string, params?: { status?: 'scheduled' | 'in_progress' | 'completed' | 'cancelled' }) {
  return get<{ tasks: HomeMaintenanceEntry[] }>(`/api/homes/${homeId}/maintenance`, params);
}

export async function createHomeIssue(homeId: string, data: {
  title: string;
  description?: string;
  severity?: string;
  clientRequestId?: string;
}) {
  const result = await post<{ issue: any }>(`/api/homes/${homeId}/issues`, data);
  return confirmedHomeIssue(result, homeId, undefined, 'open');
}

export async function updateHomeIssue(homeId: string, issueId: string, data: Partial<{
  title: string;
  description: string;
  status: string;
  severity: string;
  assigned_vendor_id: string;
}>) {
  const result = await put<{ issue: any }>(`/api/homes/${homeId}/issues/${issueId}`, data);
  return confirmedHomeIssue(result, homeId, issueId, data.status);
}

// ---- HomeBill + HomeBillSplit ----

export async function getHomeBills(homeId: string, params?: {
  status?: string;
}) {
  return get<{ bills: any[] }>(`/api/homes/${homeId}/bills`, params);
}

export async function createHomeBill(homeId: string, data: {
  bill_type: string;
  provider_name?: string;
  amount: number;
  due_date?: string;
  period_start?: string;
  period_end?: string;
}) {
  return post<{ bill: any }>(`/api/homes/${homeId}/bills`, data);
}

export async function updateHomeBill(homeId: string, billId: string, data: Partial<{
  bill_type: string;
  provider_name: string;
  status: string;
  paid_at: string;
  paid_by: string;
  amount: number;
  currency: string;
  period_start: string;
  period_end: string;
  due_date: string;
  details: Record<string, unknown>;
}>) {
  return put<{ bill: any }>(`/api/homes/${homeId}/bills/${billId}`, data);
}

export async function getHomeBillSplits(homeId: string, billId: string) {
  return get<{ splits: any[] }>(`/api/homes/${homeId}/bills/${billId}/splits`);
}

// ---- HomePackage ----

export async function getHomePackages(homeId: string, params?: {
  status?: string;
}) {
  return get<{ packages: any[] }>(`/api/homes/${homeId}/packages`, params);
}

export async function createHomePackage(homeId: string, data: {
  carrier?: string;
  tracking_number?: string;
  vendor_name?: string;
  description?: string;
  expected_at?: string;
}) {
  return post<{ package: any }>(`/api/homes/${homeId}/packages`, data);
}

export async function updateHomePackage(homeId: string, packageId: string, data: Partial<{
  status: string;
  delivered_at: string;
}>) {
  return put<{ package: any }>(`/api/homes/${homeId}/packages/${packageId}`, data);
}

// ---- HomeCalendarEvent ----

export async function getHomeEvents(homeId: string, params?: {
  start_after?: string;
  start_before?: string;
}) {
  return get<{ events: any[] }>(`/api/homes/${homeId}/events`, params);
}

export async function createHomeEvent(homeId: string, data: {
  event_type: string;
  title: string;
  description?: string;
  start_at: string;
  end_at?: string;
}) {
  return post<{ event: any }>(`/api/homes/${homeId}/events`, data);
}

// ---- HomeDocument ----

export async function getHomeDocuments(homeId: string) {
  return get<{ documents: any[]; permissions?: string[] }>(`/api/homes/${homeId}/documents`);
}

export async function deleteHomeDocument(homeId: string, documentId: string) {
  return del<{ deleted: boolean; cleanup_pending: boolean }>(`/api/homes/${homeId}/documents/${documentId}`);
}

// ---- HomeVendor ----

export async function getHomeVendors(homeId: string) {
  return get<{ vendors: any[] }>(`/api/homes/${homeId}/vendors`);
}

export async function createHomeVendor(homeId: string, data: {
  name: string;
  service_category?: string;
  phone?: string;
  email?: string;
  website?: string;
  rating?: number;
  notes?: string;
}) {
  return post<{ vendor: any }>(`/api/homes/${homeId}/vendors`, data);
}

export async function updateHomeVendor(homeId: string, vendorId: string, data: Partial<{
  name: string;
  service_category: string;
  phone: string;
  email: string;
  website: string;
  rating: number;
  notes: string;
  trusted: boolean;
}>) {
  return put<{ vendor: any }>(`/api/homes/${homeId}/vendors/${vendorId}`, data);
}

// ---- HomeBusinessLink (linked businesses) ----

export interface HomeBusinessLink {
  id: string;
  home_id: string;
  business_user_id: string;
  kind: 'favorite' | 'vendor' | 'building_amenity' | 'recommended' | 'blocked';
  notes?: string;
  created_by: string;
  created_at: string;
  business?: {
    id: string;
    username: string;
    name: string;
    profile_picture_url?: string;
    average_rating?: number;
    review_count?: number;
  };
  profile?: {
    business_user_id: string;
    categories?: string[];
    business_type?: string;
    public_phone?: string;
    website?: string;
    is_published?: boolean;
  };
}

export async function getHomeBusinessLinks(homeId: string) {
  return get<{ links: HomeBusinessLink[] }>(`/api/homes/${homeId}/businesses`);
}

export async function searchBusinesses(homeId: string, query: string) {
  return get<{ results: any[] }>(`/api/homes/${homeId}/businesses/search`, { q: query });
}

export async function linkBusiness(homeId: string, data: {
  business_user_id?: string;
  username?: string;
  kind?: 'favorite' | 'vendor' | 'building_amenity' | 'recommended' | 'blocked';
  notes?: string;
}) {
  return post<{ link: HomeBusinessLink }>(`/api/homes/${homeId}/businesses`, data);
}

export async function updateBusinessLink(homeId: string, linkId: string, data: {
  kind?: string;
  notes?: string;
}) {
  return patch<{ link: HomeBusinessLink }>(`/api/homes/${homeId}/businesses/${linkId}`, data);
}

export async function removeBusinessLink(homeId: string, linkId: string) {
  return del<{ message: string }>(`/api/homes/${homeId}/businesses/${linkId}`);
}

// ---- HomeEmergency ----

export async function getHomeEmergencies(homeId: string, signal?: AbortSignal) {
  return get<{ emergencies: any[]; canManage?: boolean }>(`/api/homes/${homeId}/emergencies`, undefined, { signal });
}

// `type` must be a HomeEmergencyType value (HomeEmergency_type_chk); the route
// answers 400 INVALID_EMERGENCY_TYPE otherwise. `details` is the free-form
// jsonb object every client writes (phone, and the note as `detail`).
export async function createHomeEmergency(
  homeId: string,
  data: { type: HomeEmergencyType; label: string; location?: string | null; details?: Record<string, string>; clientRequestId?: string },
) {
  return post<{ emergency: any }>(`/api/homes/${homeId}/emergencies`, data);
}

export async function updateHomeEmergency(
  homeId: string,
  emergencyId: string,
  data: { type: HomeEmergencyType; label: string; location?: string | null; details?: Record<string, string> },
) {
  return put<{ emergency: any }>(`/api/homes/${homeId}/emergencies/${emergencyId}`, data);
}

export async function deleteHomeEmergency(homeId: string, emergencyId: string) {
  return del<{ message: string }>(`/api/homes/${homeId}/emergencies/${emergencyId}`);
}

// ---- HomeAccessSecret ----

export async function getHomeAccessSecrets(homeId: string, signal?: AbortSignal) {
  return get<{ secrets: any[] }>(`/api/homes/${homeId}/access`, undefined, { signal });
}

export async function createHomeAccessSecret(
  homeId: string,
  data: { access_type: string; label: string; secret_value: string; notes?: string; visibility?: string },
) {
  return post<{ secret: any }>(`/api/homes/${homeId}/access`, data);
}

export async function updateHomeAccessSecret(
  homeId: string,
  secretId: string,
  data: { access_type?: string; label?: string; secret_value?: string; notes?: string; visibility?: string },
) {
  return put<{ secret: any }>(`/api/homes/${homeId}/access/${secretId}`, data);
}

export async function deleteHomeAccessSecret(homeId: string, secretId: string) {
  return del<{ message: string }>(`/api/homes/${homeId}/access/${secretId}`);
}

// ---- Members (HomeOccupancy + User join) ----

export async function getHomeMembers(homeId: string) {
  return get<{ members: any[] }>(`/api/homes/${homeId}/occupants`);
}

// ---- Dashboard aggregate ----

export interface HomeDashboardCounts {
  tasks_open: number; issues_open: number; bills_due: number; packages_expected: number;
  documents: number; events_upcoming: number; members_active: number; pets: number;
}

export interface HomeDashboardResponse {
  home: Record<string, any>;
  myAccess: { permissions: string[]; role_base: string | null; isOwner: boolean };
  members: any[];
  counts: HomeDashboardCounts;
  today: { next_events: any[]; tasks_due: any[]; next_bill: any | null;
    unread_mail_count: number; active_guest_passes: number; deliveries_arriving: number };
  task_session?: HomeTaskSessionScope;
  recent_activity: any[];
  health_score?: any;
}

export async function getHomeDashboard(homeId: string, params?: {
  include_health_score?: boolean;
}) {
  return get<HomeDashboardResponse>(`/api/homes/${homeId}/dashboard`, params);
}

// ---- Pets ----

export async function getHomePets(homeId: string) {
  return get<{ pets: any[] }>(`/api/homes/${homeId}/pets`);
}

export async function createHomePet(homeId: string, data: {
  name: string;
  species?: string;
  breed?: string;
  weight_lbs?: number;
  birthday?: string;
  microchip_id?: string;
  vet_name?: string;
  vet_phone?: string;
  notes?: string;
}) {
  return post<{ pet: any }>(`/api/homes/${homeId}/pets`, data);
}

export async function updateHomePet(homeId: string, petId: string, data: Partial<{
  name: string;
  species: string;
  breed: string;
  weight_lbs: number;
  birthday: string;
  microchip_id: string;
  vet_name: string;
  vet_phone: string;
  notes: string;
}>) {
  return put<{ pet: any }>(`/api/homes/${homeId}/pets/${petId}`, data);
}

export async function deleteHomePet(homeId: string, petId: string) {
  return del<{ message: string }>(`/api/homes/${homeId}/pets/${petId}`);
}

// ---- Polls ----

export async function getHomePolls(homeId: string) {
  return get<{ polls: HomePoll[] }>(`/api/homes/${homeId}/polls`);
}

export async function createHomePoll(homeId: string, data: {
  title: string;
  poll_type?: HomePollType;
  options: HomePollOption[];
  closes_at?: string;
}) {
  return post<{ poll: HomePoll }>(`/api/homes/${homeId}/polls`, data);
}

export async function voteOnPoll(homeId: string, pollId: string, data: {
  selected_options: (string | number)[];
}) {
  return post<{ vote: unknown }>(`/api/homes/${homeId}/polls/${pollId}/vote`, data);
}

export async function updateHomePoll(homeId: string, pollId: string, data: Partial<{
  title: string;
  closes_at: string;
  status: HomePollStatus;
}>) {
  return put<{ poll: HomePoll }>(`/api/homes/${homeId}/polls/${pollId}`, data);
}

// ---- Activity Log ----

export async function getHomeActivity(homeId: string, params?: {
  page?: number;
  limit?: number;
}) {
  return get<{ activity: any[]; pagination: any }>(`/api/homes/${homeId}/activity`, params);
}

// ---- Settings ----

export async function getHomeSettings(homeId: string) {
  return get<{
    home: {
      name: string;
      home_type: string;
      visibility: string;
      trash_day: string | null;
      house_rules: string | null;
      local_tips: string | null;
      guest_welcome_message: string | null;
      entry_instructions: string | null;
      parking_instructions: string | null;
      default_visibility: string | null;
      default_guest_pass_hours: number | null;
      lockdown_enabled: boolean;
    };
    preferences: Record<string, string>;
  }>(`/api/homes/${homeId}/settings`);
}

export async function updateHomeSettings(homeId: string, data: Partial<{
  name: string | null;
  home_type: string;
  trash_day: string;
  house_rules: string;
  local_tips: string;
  guest_welcome_message: string;
  entry_instructions: string;
  parking_instructions: string;
  default_visibility: string;
  default_guest_pass_hours: number;
  preferences: Record<string, any>;
}>) {
  return patch<{ message: string }>(`/api/homes/${homeId}/settings`, data);
}

// ---- Lockdown ----

export async function enableLockdown(homeId: string) {
  return post<{ message: string; home: any; guest_passes_revoked: number }>(`/api/homes/${homeId}/lockdown`);
}

export async function disableLockdown(homeId: string) {
  return del<{ message: string; home: any }>(`/api/homes/${homeId}/lockdown`);
}

// ---- Admin Transfer ----

export async function transferAdmin(homeId: string, data: {
  new_admin_user_id: string;
}) {
  return post<{ message: string; previous_owner: string; new_owner: string }>(`/api/homes/${homeId}/transfer-admin`, data);
}

// ---- Home Intelligence ----

import type { HomeHealthScore, SeasonalChecklist, SeasonalChecklistItem, SeasonalChecklistHistory, BillTrendData, PropertyValueData, HomeTimelineItem } from '@pantopus/types';

export async function getHomeHealthScore(homeId: string, params?: { force?: boolean }) {
  const force = params?.force === true;
  const query = force
    ? { force: 'true' as const, _ts: String(Date.now()) }
    : undefined;
  return get<HomeHealthScore>(
    `/api/homes/${homeId}/health-score`,
    query,
    force
      ? {
          headers: {
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        }
      : undefined,
  );
}

export async function getSeasonalChecklist(homeId: string) {
  return get<SeasonalChecklist>(`/api/homes/${homeId}/seasonal-checklist`);
}

export async function updateChecklistItem(homeId: string, itemId: string, status: string) {
  return patch<SeasonalChecklistItem>(`/api/homes/${homeId}/seasonal-checklist/${itemId}`, { status });
}

/** Link the task just posted for a checklist item; the item becomes hired. */
export async function linkChecklistItemTask(homeId: string, itemId: string, gigId: string) {
  return post<SeasonalChecklistItem>(`/api/homes/${homeId}/seasonal-checklist/${itemId}/hire`, { gig_id: gigId });
}

export async function getSeasonalChecklistHistory(homeId: string) {
  return get<SeasonalChecklistHistory>(`/api/homes/${homeId}/seasonal-checklist/history`);
}

export async function getBillTrends(homeId: string, currency = 'USD') {
  return get<BillTrendData>(`/api/homes/${homeId}/bill-trends`, { currency, format: '2' });
}

export async function setBillBenchmarkOptIn(homeId: string, optedIn: boolean) {
  return patch<{ message: string }>(`/api/homes/${homeId}/settings`, {
    preferences: { bill_benchmark_opt_in: String(optedIn) },
  });
}

export async function getHomeTimeline(homeId: string, page?: number, limit?: number) {
  return get<{ items: HomeTimelineItem[]; total: number; page: number; hasMore: boolean }>(`/api/homes/${homeId}/timeline`, { page, limit });
}

export async function getPropertyValue(homeId: string) {
  return get<PropertyValueData>(`/api/homes/${homeId}/property-value`, RECORD_VOCABULARY);
}
