// ============================================================
// USER ENDPOINTS
// User profile, skills, and social features
// ============================================================

import { get, post, put, patch, del, onTokenChange } from '../client';
import type { ApiRequestConfig } from '../client';
import type { User, UserProfile, ProfileUpdateForm, ApiResponse, MonthlyReceipt, InviteProgress, GuidanceState } from '@pantopus/types';

function cleanPathParam(value: string): string {
  return encodeURIComponent(String(value || '').trim().replace(/^@+/, ''));
}

/**
 * Get user profile by username (legacy — prefer getProfileById for UUID lookups)
 */
export async function getProfile(userId: string): Promise<UserProfile> {
  return get<UserProfile>(`/api/users/${cleanPathParam(userId)}`);
}

/** Who your own profile is previewed as (`?as=`): only you can ask, and the answer is exactly that audience's. */
export type ProfileAudience = 'anyone' | 'neighbors' | 'connections';

/**
 * Get full public profile by user UUID
 */
export async function getProfileById(userId: string, params?: { as?: ProfileAudience }): Promise<UserProfile> {
  return get<UserProfile>(`/api/users/id/${cleanPathParam(userId)}`, params);
}

/**
 * Get user profile by username
 */
export async function getProfileByUsername(username: string, params?: { as?: ProfileAudience }): Promise<UserProfile> {
  return get<UserProfile>(`/api/users/username/${cleanPathParam(username)}`, params);
}

/** What a person has done around the neighborhood, as their profile read gives it (`contributions`; null when unknown). */
export interface ProfileContributions {
  support_trains_helped: number;
  plans_hosted: number;
  helpful_marks: number;
}

/**
 * What you and another person share, limited to what you may already see. Every part can be empty (your own profile,
 * a block either way, a profile you can't open); other people appear by the name and photo neighbors see.
 */
export interface UserInCommon {
  connections: {
    count: number;
    people: Array<{ id: string; name: string; username: string | null; avatar_url: string | null }>;
  };
  /** Upcoming plans you're both in, soonest first (at most 2). */
  plans: Array<{ id: string; title: string; kind: string; starts_at: string | null; ends_at: string | null; host_id: string }>;
  /** Support Trains you both signed up to help (at most 2). */
  support_trains: Array<{ id: string; title: string }>;
  /** Skills on both profiles, in their profile's order and spelling (at most 3). */
  skills: string[];
}

/**
 * What the signed-in viewer and this person share (GET /api/users/:id/in-common).
 */
export async function getInCommon(userId: string): Promise<UserInCommon> {
  return get<UserInCommon>(`/api/users/${cleanPathParam(userId)}/in-common`);
}

/**
 * Get current user's profile
 */
export async function getMyProfile(config?: ApiRequestConfig): Promise<UserProfile> {
  const response = await get<any>('/api/users/profile', undefined, config);
  // Backend wraps response in { user: {...} }, so unwrap it
  const user = response.user || response;
  // The guidance cards' state is a top-level key beside `user`: it goes to onProfileGuidance's listeners,
  // and the profile answer stays the user alone.
  if (response.guidance && typeof response.guidance === 'object') {
    lastProfileGuidance = { guidance: response.guidance, userId: user?.id ?? null };
    profileGuidanceListeners.forEach((listener) => listener(response.guidance, user?.id ?? null));
  }
  // The house on Today's switch, another top-level key: a missing key (an older server) is off.
  lastTodayHouse = response.today_house === true;
  todayHouseListeners.forEach((listener) => listener(lastTodayHouse));
  // "What do you need?" (Track A): `dispatch` beside `user` only while the server has it on for this person.
  const gate = response.dispatch;
  lastDispatchGate = gate && typeof gate === 'object' && gate.enabled === true
    ? { enabled: true, paid_help: gate.paid_help === true, paid_goods: gate.paid_goods === true, user_id: user?.id ?? null }
    : null;
  dispatchGateListeners.forEach((listener) => listener(lastDispatchGate));
  return user;
}

/** The profile's `dispatch` key: present only while dispatch is on for the caller (the two sub-gates already ANDed). */
export interface DispatchGate {
  enabled: true;
  paid_help: boolean;
  paid_goods: boolean;
  /** The account whose profile said so: the gate counts for that account only. */
  user_id?: string | null;
}

type DispatchGateListener = (gate: DispatchGate | null) => void;
const dispatchGateListeners = new Set<DispatchGateListener>();
let lastDispatchGate: DispatchGate | null = null;

/** Clears the cached dispatch gate (sign-out, account switch, or cross-tab session change). */
export function resetDispatchGate(): void {
  if (!lastDispatchGate) return;
  lastDispatchGate = null;
  dispatchGateListeners.forEach((listener) => listener(null));
}

// Signed out, session ended, or a fresh web cookie login replaced the session: the last account's gate goes with it,
// before the next account's profile is read.
onTokenChange((token) => {
  if (token === null || token === '__session__') resetDispatchGate();
});

/**
 * Hears `dispatch` of every GET /api/users/profile that getMyProfile reads (the latest one at once): null while
 * dispatch is off for this person or the server is older. Answers the unsubscribe.
 */
export function onProfileDispatch(listener: DispatchGateListener): () => void {
  dispatchGateListeners.add(listener);
  listener(lastDispatchGate);
  return () => { dispatchGateListeners.delete(listener); };
}

type TodayHouseListener = (on: boolean) => void;
const todayHouseListeners = new Set<TodayHouseListener>();
let lastTodayHouse = false;

/**
 * Hears `today_house` of every GET /api/users/profile that getMyProfile reads (the latest one at once): whether
 * Today draws the house's mailbox, note and lantern (JOURNEYS, 2026-11-21). Answers the unsubscribe.
 */
export function onProfileTodayHouse(listener: TodayHouseListener): () => void {
  todayHouseListeners.add(listener);
  listener(lastTodayHouse);
  return () => { todayHouseListeners.delete(listener); };
}

type ProfileGuidanceListener = (guidance: GuidanceState, userId: string | null) => void;
const profileGuidanceListeners = new Set<ProfileGuidanceListener>();
let lastProfileGuidance: { guidance: GuidanceState; userId: string | null } | null = null;

/**
 * Hears the `guidance` of every GET /api/users/profile that getMyProfile reads (the latest one at once), so the
 * guidance cards read it from the profile the app already loads. Answers the unsubscribe.
 */
export function onProfileGuidance(listener: ProfileGuidanceListener): () => void {
  profileGuidanceListeners.add(listener);
  if (lastProfileGuidance) listener(lastProfileGuidance.guidance, lastProfileGuidance.userId);
  return () => { profileGuidanceListeners.delete(listener); };
}

/**
 * Records that a guidance card closed (it counts as seen). Answers the person's guidance state
 * (POST /api/users/guidance/shown, body { card }). 404 while the server's switch is off.
 */
export async function recordGuidanceShown(card: string): Promise<{ guidance: GuidanceState }> {
  return post<{ guidance: GuidanceState }>('/api/users/guidance/shown', { card });
}

/**
 * Update current user's profile
 */
export async function updateProfile(data: ProfileUpdateForm): Promise<{ user: User }> {
  return patch<{ user: User }>('/api/users/profile', data);
}

export interface UsernameAvailability {
  /** The name as it would be saved: lowercase, without a leading @. */
  username: string;
  available: boolean;
  /** Why not (or 'current' when it is already the person's own). */
  reason?: 'invalid' | 'reserved' | 'taken' | 'current';
  /** Ready-to-show sentence when it can't be used. */
  message?: string;
}

/**
 * Can the signed-in person change their username to this one?
 * Route backend/routes/users.js `GET /api/users/username-availability`.
 */
export async function checkUsernameAvailability(username: string): Promise<UsernameAvailability> {
  return get<UsernameAvailability>('/api/users/username-availability', { username });
}

/**
 * Add a skill to user profile
 */
export async function addSkill(skill: string): Promise<ApiResponse> {
  return post<ApiResponse>('/api/users/skills', { skill });
}

/**
 * Remove a skill from user profile
 */
export async function removeSkill(skillId: string): Promise<ApiResponse> {
  return del<ApiResponse>(`/api/users/skills/${skillId}`);
}

/**
 * Update user skills (bulk update)
 */
export async function updateSkills(skills: string[]): Promise<{ skills: string[] }> {
  return put<{ skills: string[] }>('/api/users/skills', { skills });
}

/**
 * Follow a user
 */
export async function followUser(userId: string): Promise<ApiResponse> {
  return post<ApiResponse>(`/api/users/${userId}/follow`);
}

/**
 * Unfollow a user
 */
export async function unfollowUser(userId: string): Promise<ApiResponse> {
  return del<ApiResponse>(`/api/users/${userId}/follow`);
}

/**
 * Get user's followers
 */
export async function getFollowers(userId?: string): Promise<{ followers: User[] }> {
  const endpoint = userId ? `/api/users/${userId}/followers` : '/api/users/followers';
  return get<{ followers: User[] }>(endpoint);
}

/**
 * Get users that this user is following
 */
export async function getFollowing(userId?: string): Promise<{ following: User[] }> {
  const endpoint = userId ? `/api/users/${userId}/following` : '/api/users/following';
  return get<{ following: User[] }>(endpoint);
}

/**
 * Search users
 */
export async function searchUsers(query: string, filters?: {
  skills?: string[];
  city?: string;
  type?: 'all' | 'people' | 'business';
  limit?: number;
}): Promise<{ users: User[] }> {
  return get<{ users: User[] }>('/api/users/search', { 
    q: query,
    ...filters 
  });
}

/**
 * Get user statistics
 */
export async function getUserStats(userId: string): Promise<{
  total_gigs_completed: number;
  total_gigs_posted: number;
  total_earnings: number;
  average_rating: number;
  total_ratings: number;
}> {
  return get(`/api/users/${userId}/stats`);
}

/**
 * Update user location
 */
export async function updateLocation(latitude: number, longitude: number): Promise<ApiResponse> {
  return put<ApiResponse>('/api/users/location', {
    latitude,
    longitude,
  });
}

/**
 * Get nearby users
 */
export async function getNearbyUsers(params: {
  latitude: number;
  longitude: number;
  radius?: number; // in kilometers
  limit?: number;
}): Promise<{ users: User[] }> {
  return get<{ users: User[] }>('/api/users/nearby', params);
}

/**
 * Check follow status with a user
 */
export async function getFollowStatus(userId: string): Promise<{ following: boolean }> {
  return get<{ following: boolean }>(`/api/users/${userId}/follow/status`);
}

/**
 * Get combined relationship status with a user
 * Returns follow + connection status for profile display.
 */
export async function getRelationshipStatus(userId: string): Promise<{
  relationship: 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'blocked';
  following: boolean;
  followed_by: boolean;
}> {
  return get(`/api/users/${userId}/relationship`);
}

/**
 * Send batched implicit view signals for affinity scoring.
 * Fire-and-forget — callers should not await this.
 */
export function sendSignals(signals: Array<{
  gig_id: string;
  category: string;
  dwell_ms: number;
  timestamp: string;
}>): Promise<{ processed: number }> {
  return post<{ processed: number }>('/api/users/me/signals', { signals });
}

/** What deleting the account ends at once (a paid membership), one sentence each, for the dialog that asks. */
export async function getAccountLeaving(): Promise<{ notices: string[] }> {
  return get('/api/users/account/leaving');
}

/**
 * Permanently delete the authenticated user's account and all associated data.
 * This cannot be undone.
 */
export async function deleteAccount(stepUpToken?: string): Promise<{ message: string }> {
  return del('/api/users/account', undefined, stepUpToken ? { headers: { 'X-Step-Up': stepUpToken } } : undefined);
}

/**
 * Get (or create) the authenticated user's stable invite code.
 */
export async function getInviteCode(): Promise<{ invite_code: string; invite_url: string }> {
  return get<{ invite_code: string; invite_url: string }>('/api/users/me/invite-code');
}

/**
 * Get monthly receipt for a given year/month.
 * Returns stored receipt or computes on-demand.
 */
export async function getMonthlyReceipt(year: number, month: number): Promise<MonthlyReceipt> {
  return get<MonthlyReceipt>('/api/users/me/monthly-receipt', { year, month });
}

/**
 * Get invite progress: referral counts, unlocked features, next unlock.
 */
export async function getInviteProgress(): Promise<InviteProgress> {
  return get<InviteProgress>('/api/users/me/invite-progress');
}

/**
 * Report an abusive user for moderation review.
 */
export async function reportUser(userId: string, reason: string, details?: string, mailId?: string): Promise<{
  message: string;
  already_reported: boolean;
  /** "Report this card" (launch key holiday_card_memories): the card was shared with Pantopus admins for review. */
  shared_card?: boolean;
}> {
  // mail_id: the card they received from this person ("Report this card"); only that card is shared with admins.
  return post(`/api/users/${userId}/report`, { reason, details, ...(mailId ? { mail_id: mailId } : {}) });
}
