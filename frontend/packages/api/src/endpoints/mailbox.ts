// ============================================================
// MAILBOX ENDPOINTS
// Digital mailbox and advertising campaigns
// ============================================================

import apiClient, { get, post, put, del, patch } from '../client';
import type { Mail, AdCampaign, ApiResponse } from '@pantopus/types';
import type { CardFrontThumb, CardTravel, CardTravelPostmark, MailCard, MailCardReply, MailItemV2 } from './mailboxV2';
import type { CardLinkFront } from './mailCompose';

export interface MailboxSummary {
  total_mail: number;
  unread_count: number;
  ad_count: number;
  unread_ad_count: number;
  starred_count: number;
  total_earned: number;
  pending_earnings: number;
}

export interface MailboxPagination {
  limit: number;
  offset: number;
  total: number;
}

export type MailboxScope = 'personal' | 'home' | 'all';

export interface MailboxSeedResult {
  message: string;
  insertedCount: number;
  summary: {
    unread: number;
    ads: number;
    starred: number;
  };
  mail: Array<Pick<Mail, 'id' | 'type' | 'subject' | 'viewed' | 'archived' | 'starred' | 'payout_amount' | 'created_at'>>;
}

export interface MailReadSessionStartResult {
  success: boolean;
  sessionId?: string;
  mailId?: string;
  error?: string;
}

export interface MailReadSessionCloseResult {
  success: boolean;
  sessionId?: string;
  mailId?: string;
  activeTimeMs?: number;
  error?: string;
}

export interface MailLink {
  id: string;
  mail_item_id: string;
  target_type: 'bill' | 'issue' | 'package' | 'document';
  target_id: string;
  created_by: 'system' | 'user';
  status: 'active' | 'undone';
  created_at: string;
  updated_at: string;
}

export type StructuredMailSendPayload = {
  destination?: {
    deliveryTargetType: 'home' | 'user';
    homeId: string;
    userId?: string;
    attnUserId?: string;
    attnLabel?: string;
    visibility?: 'home_members' | 'attn_only' | 'attn_plus_admins';
  };
  recipient?: {
    mode?: 'self' | 'user' | 'home';
    userId?: string;
    homeId?: string;
  };
  envelope?: {
    type?: Mail['type'];
    subject?: string;
    attachments?: string[];
    senderBusinessName?: string;
    senderAddress?: string;
    payoutAmount?: number;
    category?: string;
    tags?: string[];
    priority?: Mail['priority'];
    expiresAt?: string;
  };
  object?: {
    format?: 'mailjson_v1' | 'html' | 'markdown' | 'plain_text' | 'pdf' | 'binary';
    mimeType?: string;
    title?: string;
    content?: string;
    attachments?: string[];
    payload?: Record<string, unknown>;
  };
  policy?: {
    payoutAmount?: number;
  };
  tracking?: Record<string, unknown>;
};

export type LegacyMailSendPayload = {
  recipientUserId?: string;
  recipientHomeId?: string;
  destination?: {
    deliveryTargetType: 'home' | 'user';
    homeId: string;
    userId?: string;
    attnUserId?: string;
    attnLabel?: string;
    visibility?: 'home_members' | 'attn_only' | 'attn_plus_admins';
  };
  type: Mail['type'];
  subject?: string;
  content: string;
  attachments?: string[];
  senderBusinessName?: string;
  senderAddress?: string;
  payoutAmount?: number;
  category?: string;
  tags?: string[];
  priority?: Mail['priority'];
  expiresAt?: string;
};

/**
 * Get user's mailbox
 */
export async function getMailbox(filters?: {
  type?: Mail['type'];
  viewed?: boolean | string;
  archived?: boolean | string;
  starred?: boolean | string;
  scope?: MailboxScope;
  homeId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ 
  mail: Mail[];
  summary: MailboxSummary;
  pagination: MailboxPagination;
  scope?: MailboxScope;
  homeId?: string | null;
}> {
  return get<{ 
    mail: Mail[]; 
    summary: MailboxSummary;
    pagination: MailboxPagination;
    scope?: MailboxScope;
    homeId?: string | null;
  }>('/api/mailbox', filters);
}

/**
 * Get a single mail item
 */
export async function getMail(mailId: string): Promise<{ mail: Mail }> {
  return get<{ mail: Mail }>(`/api/mailbox/${mailId}`);
}

/**
 * Get fanout links for a mail item
 */
export async function getMailLinks(mailId: string): Promise<{ links: MailLink[] }> {
  return get<{ links: MailLink[] }>(`/api/mailbox/${mailId}/links`);
}

/**
 * Mark mail as read/viewed (earns credits for ads)
 */
export async function markMailAsRead(mailId: string): Promise<{ 
  message: string;
  alreadyViewed: boolean;
  payout: number;
  viewedAt?: string;
}> {
  return patch<{ message: string; alreadyViewed: boolean; payout: number; viewedAt?: string }>(`/api/mailbox/${mailId}/view`);
}

/**
 * Delete mail. It hides for everyone who could see it and can be restored
 * until `restorable_until` (30 days).
 */
export async function deleteMail(mailId: string): Promise<ApiResponse & { restorable_until?: string }> {
  return del<ApiResponse & { restorable_until?: string }>(`/api/mailbox/${mailId}`);
}

/**
 * Restore a deleted letter (within 30 days) or a dismissed one.
 */
export async function restoreMail(mailId: string): Promise<{ message: string }> {
  return post<{ message: string }>(`/api/mailbox/${mailId}/restore`);
}

/** A letter in Recently deleted. */
export interface DeletedMail {
  id: string;
  display_title?: string | null;
  subject?: string | null;
  preview_text?: string | null;
  sender_business_name?: string | null;
  sender_address?: string | null;
  recipient_user_id?: string | null;
  recipient_home_id?: string | null;
  drawer?: string | null;
  created_at: string;
  deleted_at: string;
  deleted_by_name: string | null;
  deleted_by_me: boolean;
  restorable_until: string;
}

/**
 * Recently deleted: letters deleted in the last 30 days that the caller
 * could see, newest first.
 */
export async function getDeletedMail(): Promise<{ mail: DeletedMail[] }> {
  return get<{ mail: DeletedMail[] }>('/api/mailbox/deleted');
}

/**
 * Toggle star on a mail item
 */
export async function starMail(mailId: string, starred?: boolean): Promise<{ message: string }> {
  return patch<{ message: string }>(`/api/mailbox/${mailId}/star`, { starred });
}

export interface SenderBusiness {
  id: string;
  name: string;
  verified: boolean;
}

/**
 * The businesses the signed-in user may send mail as (business permission mail.send), for compose's "Send as".
 */
export async function getSenderBusinesses(): Promise<{ businesses: SenderBusiness[] }> {
  return get<{ businesses: SenderBusiness[] }>('/api/mailbox/sender-businesses');
}

/**
 * Send mail to an address
 */
export async function sendMail(data: LegacyMailSendPayload | StructuredMailSendPayload): Promise<{
  message: string;
  mail: {
    id: string;
    type: Mail['type'];
    subject: string | null;
    mailType?: Mail['mail_type'] | null;
    displayTitle?: string | null;
    previewText?: string | null;
    primaryAction?: Mail['primary_action'] | null;
    actionRequired?: boolean;
    recipientUserId?: string | null;
    recipientHomeId?: string | null;
    addressHomeId?: string | null;
    deliveryTargetType?: 'home' | 'user' | null;
    deliveryTargetId?: string | null;
    attnUserId?: string | null;
    attnLabel?: string | null;
    deliveryVisibility?: 'home_members' | 'attn_only' | 'attn_plus_admins' | null;
    /** The business the letter went out as; null when it went out under the sender's own name. */
    senderBusinessName?: string | null;
    createdAt: string;
  };
}> {
  return post<{
    message: string;
    mail: {
      id: string;
      type: Mail['type'];
      subject: string | null;
      mailType?: Mail['mail_type'] | null;
      displayTitle?: string | null;
      previewText?: string | null;
      primaryAction?: Mail['primary_action'] | null;
      actionRequired?: boolean;
      recipientUserId?: string | null;
      recipientHomeId?: string | null;
      addressHomeId?: string | null;
      deliveryTargetType?: 'home' | 'user' | null;
      deliveryTargetId?: string | null;
      attnUserId?: string | null;
      attnLabel?: string | null;
      deliveryVisibility?: 'home_members' | 'attn_only' | 'attn_plus_admins' | null;
      createdAt: string;
    };
  }>('/api/mailbox/send', data);
}

/**
 * Get unread mail count
 */
export async function getUnreadCount(): Promise<{ unreadCount: number }> {
  const { summary } = await getMailbox({ viewed: false, limit: 1, offset: 0 });
  return { unreadCount: summary.unread_count || 0 };
}

/**
 * Mark all mail as read
 */
export async function markAllAsRead(): Promise<ApiResponse> {
  let offset = 0;
  const limit = 100;
  let markedCount = 0;

  while (true) {
    const { mail } = await getMailbox({ viewed: false, archived: false, limit, offset });
    if (!mail.length) break;

    await Promise.all(mail.map((item) => markMailAsRead(item.id)));
    markedCount += mail.length;

    if (mail.length < limit) break;
    offset += limit;
  }

  return { message: `Marked ${markedCount} mail item(s) as read` };
}

// ============ AD CAMPAIGN ENDPOINTS ============

/**
 * Create an advertising campaign
 */
export async function createAdCampaign(data: {
  name: string;
  description?: string;
  targetCities?: string[];
  targetStates?: string[];
  targetZipcodes?: string[];
  targetLocation?: {
    latitude: number;
    longitude: number;
  };
  targetRadiusMeters?: number;
  budgetTotal: number;
  pricePerView?: number;
  startsAt?: string;
  endsAt?: string;
}): Promise<{ message: string; campaign: AdCampaign }> {
  return post<{ message: string; campaign: AdCampaign }>('/api/mailbox/campaigns', data);
}

/**
 * Get user's ad campaigns
 */
export async function getAdCampaigns(filters?: {
  status?: 'draft' | 'active' | 'paused' | 'completed';
  page?: number;
  limit?: number;
}): Promise<{ 
  campaigns: AdCampaign[];
}> {
  return get<{ campaigns: AdCampaign[] }>('/api/mailbox/campaigns', filters);
}

/**
 * Get a specific ad campaign
 */
export async function getAdCampaign(campaignId: string): Promise<{ 
  campaign: AdCampaign;
}> {
  return getAdCampaigns().then((result) => ({
    campaign: result.campaigns.find((campaign) => campaign.id === campaignId) as AdCampaign,
  }));
}

/**
 * Update ad campaign
 */
export async function updateAdCampaign(
  campaignId: string,
  data: Partial<{
    campaign_name: string;
    description: string;
    status: 'draft' | 'active' | 'paused' | 'completed';
    budget_total: number;
    end_date: string;
  }>
): Promise<{ campaign: AdCampaign }> {
  return put<{ campaign: AdCampaign }>(`/api/mailbox/campaigns/${campaignId}`, data as any);
}

/**
 * Delete/cancel ad campaign
 */
export async function deleteAdCampaign(campaignId: string): Promise<ApiResponse> {
  return del<ApiResponse>(`/api/mailbox/campaigns/${campaignId}`);
}

/**
 * Pause ad campaign
 */
export async function pauseAdCampaign(campaignId: string): Promise<{ 
  campaign: AdCampaign;
}> {
  return post<{ campaign: AdCampaign }>(`/api/mailbox/campaigns/${campaignId}/pause`);
}

/**
 * Resume ad campaign
 */
export async function resumeAdCampaign(campaignId: string): Promise<{ 
  campaign: AdCampaign;
}> {
  return post<{ campaign: AdCampaign }>(`/api/mailbox/campaigns/${campaignId}/resume`);
}

/**
 * Get ad campaign statistics
 */
export async function getAdCampaignStats(campaignId: string): Promise<{ 
  stats: {
    total_sent: number;
    total_viewed: number;
    view_rate: number;
    budget_spent: number;
    budget_remaining: number;
    cost_per_view_actual: number;
    impressions: number;
  };
}> {
  return get<{ stats: any }>(`/api/mailbox/campaigns/${campaignId}/stats`);
}

/**
 * Get user's ad viewing earnings
 */
export async function getAdEarnings(): Promise<{ 
  totalEarned: number;
  pendingEarnings: number;
  currency: string;
}> {
  return get<{ 
    totalEarned: number;
    pendingEarnings: number;
    currency: string;
  }>('/api/mailbox/earnings/summary');
}

/**
 * Search mail
 */
export async function searchMail(query: string, filters?: {
  type?: Mail['type'];
  viewed?: boolean;
  archived?: boolean;
  starred?: boolean;
  limit?: number;
  offset?: number;
}): Promise<{ 
  mail: Mail[];
  total: number;
}> {
  return getMailbox({
    ...filters,
  }).then((result) => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = normalizedQuery
      ? result.mail.filter((item) => {
          const subject = (item.subject || '').toLowerCase();
          const sender = (item.sender_business_name || item.sender_address || '').toLowerCase();
          const content = (item.content || '').toLowerCase();
          return subject.includes(normalizedQuery) || sender.includes(normalizedQuery) || content.includes(normalizedQuery);
        })
      : result.mail;

    return { mail: filtered, total: filtered.length };
  });
}

/**
 * Archive mail
 */
export async function archiveMail(mailId: string): Promise<ApiResponse> {
  return patch<ApiResponse>(`/api/mailbox/${mailId}/archive`, { archived: true });
}

/**
 * Unarchive mail
 */
export async function unarchiveMail(mailId: string): Promise<ApiResponse> {
  return patch<ApiResponse>(`/api/mailbox/${mailId}/archive`, { archived: false });
}

/**
 * Get archived mail
 */
export async function getArchivedMail(): Promise<{ mail: Mail[] }> {
  return getMailbox({ archived: true }).then((result) => ({ mail: result.mail }));
}

/**
 * Start a read session for dwell-time analytics
 */
export async function startMailReadSession(
  mailId: string,
  clientMeta?: Record<string, any>
): Promise<MailReadSessionStartResult> {
  return post<MailReadSessionStartResult>(`/api/mailbox/${mailId}/read/start`, {
    clientMeta: clientMeta || {}
  });
}

/**
 * Close a read session and flush analytics
 */
export async function closeMailReadSession(
  sessionId: string,
  payload?: {
    activeTimeMs?: number;
    maxScrollPercent?: number;
    eventMeta?: Record<string, any>;
  }
): Promise<MailReadSessionCloseResult> {
  return post<MailReadSessionCloseResult>(`/api/mailbox/read/${sessionId}/close`, {
    activeTimeMs: payload?.activeTimeMs || 0,
    maxScrollPercent: payload?.maxScrollPercent,
    eventMeta: payload?.eventMeta || {}
  });
}

/**
 * Acknowledge a notice/certified mail item
 */
export async function acknowledgeMail(mailId: string): Promise<{
  message: string;
  ackStatus: 'pending' | 'acknowledged';
}> {
  return patch<{
    message: string;
    ackStatus: 'pending' | 'acknowledged';
  }>(`/api/mailbox/${mailId}/ack`);
}

/**
 * Create a fanout link for a mail item
 */
export async function createMailLink(
  mailId: string,
  data: {
    targetType: 'bill' | 'issue' | 'package' | 'document';
    targetId: string;
    createdBy?: 'system' | 'user';
  }
): Promise<{ message: string; link: MailLink }> {
  return post<{ message: string; link: MailLink }>(`/api/mailbox/${mailId}/links`, data);
}

// ============ PREFERENCES ENDPOINTS ============

export interface MailPreferences {
  user_id: string;
  receive_ads: boolean;
  receive_promotions: boolean;
  receive_newsletters: boolean;
  max_ads_per_day: number;
  preferred_ad_categories: string[];
  blocked_senders: string[];
  email_notifications: boolean;
  push_notifications: boolean;
  updated_at: string;
}

/**
 * Get user's mail & notification preferences
 */
export async function getPreferences(): Promise<{ preferences: MailPreferences }> {
  return get<{ preferences: MailPreferences }>('/api/mailbox/preferences');
}

/**
 * Update user's mail & notification preferences
 */
export async function updatePreferences(data: Partial<Pick<MailPreferences,
  | 'receive_ads'
  | 'receive_promotions'
  | 'receive_newsletters'
  | 'max_ads_per_day'
  | 'preferred_ad_categories'
  | 'blocked_senders'
  | 'email_notifications'
  | 'push_notifications'
>> & Partial<{
  receiveAds: boolean;
  receivePromotions: boolean;
  receiveNewsletters: boolean;
  maxAdsPerDay: number;
  preferredAdCategories: string[];
  blockedSenders: string[];
  emailNotifications: boolean;
  pushNotifications: boolean;
}>): Promise<{ message: string; preferences: MailPreferences }> {
  return patch<{ message: string; preferences: MailPreferences }>('/api/mailbox/preferences', data);
}

/**
 * Seed mailbox with local test data (development only)
 */
export async function seedMailboxTestData(options?: {
  count?: number;
  clearExisting?: boolean;
}): Promise<MailboxSeedResult> {
  return post<MailboxSeedResult>('/api/mailbox/seed/test-data', options || {});
}

// ============ CHRISTMAS CARDS (launch key holiday_cards) ============

/** One of the season's pictures. The website serves the picture itself, by id. */
export interface HolidayCardDesign {
  id: string;
  number: number;
  /** Printed under the picture. */
  caption: string;
  /** The card's paper colour, for the strip the app prints under the picture. */
  paper: string;
  /** The collection it's in (`HolidayCardCollection.id`). */
  collection?: string | null;
  /** The picture's height in px at 960 px wide. */
  height?: number | null;
  /** Its public page, /cards/<slug> (launch key card_table). */
  slug?: string | null;
  /** The colour of the cloth it lies on (launch key card_table). */
  table?: string | null;
  /** The table it opens on (from its collection). Absent from servers before it: decide by number (cardMood). */
  mood?: HolidayCardMood | null;
  /** The whole verse printed on a Christmas with Jesus Christ picture ("Read the verse"); only those nine have it. */
  verse?: string | null;
  /**
   * A museum painting's artist, date and museum in one line ("Claude Monet · c. 1868–73 · Cleveland Museum of Art"),
   * shown quietly beside the card, never printed on it. Only the museum paintings have it.
   */
  credit?: string | null;
}

/** The table a card opens on: candlelit (Christmas with Jesus Christ), Santa's, or the snowy everyday one. */
export type HolidayCardMood = 'reverence' | 'santa' | 'nostalgia';

/** A collection "Pick a card" shows: its name, who it's for, and its pictures in grid order. */
export interface HolidayCardCollection {
  id: string;
  name: string;
  /** Its short name, for the website's row of collections ("Jesus Christ"). Absent from older servers. */
  short?: string;
  /** Its public name in a link: /cards/collection/<slug>. Absent from older servers. */
  slug?: string;
  /** One line under the row of collections. */
  line: string;
  /** Design ids, in grid order. */
  designs: string[];
  /** The design id of the card that stands for it in "One from each collection" (never one of its first three). */
  pick?: string;
  /** Its parts in story order (Christmas with Jesus Christ only); together they are `designs`, in order. */
  parts?: { name: string; designs: string[] }[];
}

/**
 * When a card comes: with the next 7 a.m. mail, the next morning sealed until Christmas morning, or on Christmas
 * morning. A card by email comes when they open it (`now`), sealed until Christmas or not.
 */
export type HolidayCardArrival = 'next_morning' | 'sealed_christmas' | 'christmas_morning' | 'now';

/** A card as its sender sees it: today's card, and the answer to sending one. */
export interface SentHolidayCard {
  id: string;
  design: string;
  /** A thank-you card (Wave 5): `kind` and what to call it. */
  kind?: CardKind;
  name?: string;
  /** Their name as they show it, or the masked email address. By link: "them" until someone opens it. */
  to_name: string | null;
  by_email: boolean;
  /** Sent as a link anyone can open (launch key card_table). `by_email` is true too, so older apps still show something sensible. */
  by_link?: boolean;
  /** It took no digital stamp (a card by link, `link_free`), so none comes back with it. */
  no_stamp?: boolean;
  arrival: HolidayCardArrival;
  /** By email, set to go at your 7 a.m. or on Christmas morning: when (absent once it went, or when it went at once). */
  email_send_at?: string;
  /** When it goes into their mailbox; null by email (when they open the email). */
  arrives_at: string | null;
  /** The day it goes into their mailbox, by their clock ("2026-10-31"); null by email. */
  arrives_on?: string | null;
  /** Sealed until then. */
  opens_at: string | null;
  /** The carrier's next 7 a.m. pickup; null by email (until they open it). */
  take_back_until: string | null;
  can_take_back: boolean;
  status: 'waiting' | 'delivered' | 'claimed' | 'expired' | 'withdrawn';
  sent_at: string | null;
  /** A card that travels (server key card_travel): its journey, for "See its journey". */
  travel?: { journey: string };
}

/**
 * The sender's signature beside FROM (design plan 8.2, launch key card_table): pen strokes in a w × h box (400 × 100),
 * x to the right, y down, whole numbers, each stroke [x, y, x, y, ...]. At most `max_bytes` as compact JSON.
 */
export interface CardSignature {
  w: number;
  h: number;
  strokes: number[][];
}

/**
 * A card's own photo or voice greeting as uploaded (memories contract section 2, launch key holiday_card_memories): what a
 * send names it by (`file_id`), never a link. Sendable by its uploader for 72 hours.
 */
export interface CardMediaRef {
  file_id: string;
  kind: 'photo' | 'voice';
  mime_type: string;
  size: number;
  /** A photo, upright as stored (at most 2400 on the long side). */
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  /** A voice greeting's length, read from the file: show this, never a player's guess. */
  duration_ms?: number;
}

/** A Live Photo's moving part: an MP4 or QuickTime clip of at most 10 seconds, read from the same routes as its photo. */
export interface CardLive { file_id: string; mime_type: string | null; duration_ms: number | null }
/**
 * A card's photo on a piece, Look it over or Sent: null while sealed. `covered` until the reader taps (a non-connection).
 * `live` when it's a Live Photo (contract section 13), covered whenever the photo is.
 */
export interface CardPhoto {
  file_id: string; width: number | null; height: number | null; alt: string | null; covered: boolean; live?: CardLive | null;
}
export interface CardVoice { file_id: string; duration_ms: number | null }

/**
 * POST /api/mailbox/cards/media: one photo (or voice greeting) for the card being written, uploaded as soon as it's
 * chosen. 201 { media, expires_at }; refusals CARD_PHOTO_UNREADABLE / NOT_STILL / TOO_LARGE, CARD_VOICE_* (as words).
 */
export async function uploadHolidayCardMedia(kind: 'photo' | 'voice', file: File | Blob,
  options: { signal?: AbortSignal } = {}): Promise<{ media: CardMediaRef; expires_at: string }> {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', file, kind === 'voice' ? 'greeting.m4a' : 'photo.jpg');
  // The client is fetch-based (no upload progress): callers show "Uploading…" until it answers.
  const response = await apiClient.post<{ media: CardMediaRef; expires_at: string }>('/api/mailbox/cards/media', form, {
    signal: options.signal,
  });
  return response.data;
}

/**
 * The bytes of a card's photo or voice as a Blob, through one of its reader-checked routes (never a storage link):
 * `own` the uploader's upload, `sent` the sender's own card, `piece` the card they received.
 */
export async function getHolidayCardMediaBlob(
  where: { own: string } | { sent: string; fileId: string } | { piece: string; fileId: string } | { claim: string; token: string; fileId: string; tz?: string },
  signal?: AbortSignal,
): Promise<Blob> {
  if ('claim' in where) {
    const response = await apiClient.get<Blob>(
      `/api/mailbox/claim/${encodeURIComponent(where.claim)}/card-media/${encodeURIComponent(where.fileId)}${where.tz ? `?tz=${encodeURIComponent(where.tz)}` : ''}`,
      { responseType: 'blob', signal, headers: { 'X-Card-Claim-Token': where.token } },
    );
    return response.data;
  }
  const url = 'own' in where
    ? `/api/mailbox/cards/media/${encodeURIComponent(where.own)}`
    : 'sent' in where
      ? `/api/mailbox/sent/${encodeURIComponent(where.sent)}/card-media/${encodeURIComponent(where.fileId)}`
      : `/api/mailbox/${encodeURIComponent(where.piece)}/card-media/${encodeURIComponent(where.fileId)}`;
  const response = await apiClient.get<Blob>(url, { responseType: 'blob', signal });
  return response.data;
}

/**
 * A photo card's small photo for its row, the mantel or Sent (`CardFrontThumb.url`): the address the read gave, on this
 * API's card-media routes only, read signed in.
 */
export async function getHolidayCardThumbBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  if (!/^\/api\/mailbox\/[^?#]*\/card-media\/[^/?#]+(\?size=small)?$/.test(path)) throw new Error('Not a card photo address');
  const response = await apiClient.get<Blob>(path, { responseType: 'blob', signal });
  return response.data;
}

export interface HolidayCards {
  /**
   * The card improvements of November 28 are on (server env CARD_IMPROVEMENTS): draw the new experience. Absent: the
   * card experience from before them. Never kept beyond this read.
   */
  improved?: boolean;
  /**
   * Wave 4.1, only while `improved`: a new account's first opened card, for the welcome strip under the mantel. Absent:
   * no strip. `stamps` is null when the balance couldn't be read.
   */
  welcome?: { card_id: string; from_first_name: string; can_write_back: boolean; stamps: number | null };
  /**
   * Wave 5, only while `improved` and a thank-you card can be sent now: its collections and designs (after every
   * Christmas one, or alone once `only`), what to call one, what it prints under its picture, its envelope and its
   * arrivals. Absent: nothing new. The Christmas fields beside it are unchanged.
   */
  thank_you?: {
    only: boolean;
    entry: string;
    name: string;
    plural: string;
    strip: string;
    envelope: 'cream';
    closes_on: string | null;
    collections: (HolidayCardCollection & { opens_on: string; closes_on: string | null })[];
    designs: HolidayCardDesign[];
    arrivals: { person: HolidayCardArrival[]; email: HolidayCardArrival[]; link: HolidayCardArrival[] };
  };
  /** Cards for other days that can be made now (`new_year`), each on its own page, /cards/<slug>. Absent: none. */
  occasions?: { kind: string; slug: string; name: string; sealed_day: string | null }[];
  /** "What's it for?": every occasion there is a card for, and the words people type for each. Absent on an older server. */
  sheet?: CardSheetList;
  /**
   * The year-round photo card (December 13; server switches CARD_IMPROVEMENTS and CARD_EVERYDAY), present only while
   * the reader can send one now: the sender's own photo in one of the three plain frames, any day of the year. Its
   * design (`photo-card`) is never in `designs`, `thank_you.designs` or `photo_card.design`, and `photo_card` beside it
   * stays the Christmas photo card. Absent: nothing new. `styles` is always empty: no decorated style, and no `style`
   * is sent. `strip` is what a card sent now prints under the photo.
   */
  photo_card_everyday?: {
    /** True while Christmas cards are closed: this card and the thank-you cards are all there is to send. */
    only: boolean;
    /** The words of an entry that leads straight to the photo studio (used where `thank_you` is absent). */
    entry: string;
    name: string;
    plural: string;
    design: string;
    /** The stock picture's caption, not the line under the photo (that is the sender's own). */
    caption: string;
    paper: string;
    height: number;
    table: string | null;
    mood: 'reverence' | 'santa' | 'nostalgia' | null;
    frames: CardFrame[];
    default_frame: CardFrame;
    styles: string[];
    caption_limit: number;
    shapes: { id: CardShape; w: number; h: number }[];
    strip: string;
    envelope: 'cream';
    opens_on: string;
    closes_on: string | null;
    arrivals: { person: HolidayCardArrival[]; email: HolidayCardArrival[]; link: HolidayCardArrival[] };
  };
  /**
   * Wave 4.2, only while `improved` and a photo can be added: "Make a photo card". Its design is never in `designs`.
   * Shapes are width:height.
   */
  photo_card?: {
    design: string;
    frames: CardFrame[];
    default_frame: CardFrame;
    caption_limit: number;
    shapes: { id: CardShape; w: number; h: number }[];
    /** The decorated styles (photo-styles contract), in the studio's order; absent: the frames only. */
    styles?: string[];
  };
  /** Which of a card's own photo and voice can be added now (launch key holiday_card_memories), and their limits. */
  media?: {
    photo: { usable: boolean; max_bytes: number; long_side: number };
    voice: { usable: boolean; max_seconds: number; max_bytes: number };
    /** Per-person free photo/voice card allowance (e.g. first 2 free cards with photo/voice); absent when disabled. */
    free_allowance?: { limit: number; remaining: number };
    /**
     * They go only on a card sent with a bought stamp (founder 2026-11-11), while photos are usable: 'ready' (one is left;
     * the card spends it), 'buy' (none: say so, and the buttons open the stamp books) or 'unavailable' (none, and none can
     * be bought: don't offer them). `remaining` is null when the balance couldn't be read.
     */
    bought_stamp?: { required: boolean; remaining: number | null; state: 'ready' | 'buy' | 'unavailable' };
  };
  postage_enabled?: boolean;
  /**
   * A card by link takes no stamp, with its sender's own photo too; a voice greeting on it does (December 23, 2026). Absent:
   * a link costs what any card does.
   */
  link_free?: boolean;
  /**
   * The server keeps a signature beside FROM: its box and most bytes. Absent: set the typed name. `saves`: the account
   * can keep one for the next cards (saveCardSignature / forgetCardSignature); `saved` is the one it keeps, or null.
   */
  signature?: { w: number; h: number; max_bytes: number; saves?: boolean; saved?: CardSignature | null };
  /** Digital stamps left (postage on; null when they couldn't be read). */
  stamps?: { available: number; free_remaining: number; paid_remaining: number } | null;
  /** Sending is open (until December 31 ends where you are). */
  open: boolean;
  holiday: string;
  year: number;
  closes_on: string;
  message_limit: number;
  /** Every picture, in number order. */
  designs: HolidayCardDesign[];
  /** The collections "Pick a card" shows, in order (none from a server before collections: one grid of every design). */
  collections?: HolidayCardCollection[];
  /** "Pick a card" as shelves (server key card_shelves). Absent: today's screen. */
  shelves?: boolean;
  /** The collections' ids in the order "One from each collection" draws them (SPEC E2); absent: the collections' order. */
  opening?: string[];
  /** The arrivals open now, to a person and by email. */
  /**
   * `email` is the two choices older apps word for a card by email (now, sealed until Christmas); `email_all` (when the
   * server has it) all four, its email going at your next 7 a.m. (`next_round_at`) or on Christmas morning. A link keeps
   * `email`.
   */
  arrivals: { person: HolidayCardArrival[]; email: HolidayCardArrival[]; email_all?: HolidayCardArrival[];
    /** While `improved`: every choice to a person, Right away (`now`) included; `person` stays as older apps read it. */
    person_all?: HolidayCardArrival[] };
  /** Your next 7 a.m. round and Christmas morning, where you are. */
  next_round_at: string;
  christmas_morning_at: string;
  time_zone: string;
  /** Today's card, once you've sent it (one a day). */
  today: SentHolidayCard | null;
  /** How many one card can go to at once: 20 with digital stamps on (a list, sendHolidayCardList), else 1. */
  max_recipients?: number;
  /** "Help me write it" can be used now (launch key card_note_help; suggestHolidayCardNote). Absent: no button. */
  note_help?: boolean;
  /**
   * "Let it travel" (server key card_travel; absent while it's off: no switch). `on`: the switch starts on. `town`: the
   * sender's town ("Boise, ID"), or null: ask "Where does it start?" once. `places`: how many people one person may pass
   * a card to.
   */
  travel?: { on: boolean; town: string | null; places: number;
    /** While `improved`: where the switch starts (false: off); absent, it starts on as before. */
    default_on?: boolean };
}

/** A photo card's frame (Wave 4.2): Heirloom Cream, Midnight Velvet, Winter Arch. */
export type CardFrame = 'heirloom' | 'midnight' | 'arch';
/**
 * A card that isn't a Christmas card, as its read says: a thank-you card (Wave 5), the year-round photo card
 * (`photo-card`, December 13) or a card for another day (`new_year`, December 22: only on its link's page, never in a
 * mailbox). A Christmas card's read has no `kind`. A kind an app doesn't know is drawn as these are
 * wherever they agree (its `name`, `strip` and `envelope`; no mantel, no share video).
 */
export type CardKind = 'thank_you' | 'photo' | 'new_year' | 'valentines' | 'birthday' | 'thanks' | 'moved' | 'any_occasion' | 'sympathy' | 'lunar_new_year';
/** The envelope a card lies in, where it isn't the red one: cream linen, or a valentine's blush. */
export type CardEnvelope = 'cream' | 'blush' | 'mist';
/** A photo card's shape, cropped on the device: 4:5, 1:1 or 4:3. */
export type CardShape = 'portrait' | 'square' | 'landscape';

/** An occasion with a stamp on the sheet ("What's it for?"). Its place never changes; `open`: its card can be made now. */
export type SheetKind = {
  kind: string; slug: string; name: string; group: string; stamp: string; open: boolean; line?: string; quiet?: boolean;
  /** Its next days ("2027-02-14"), soonest first, and what to say of one that can fall on either of two; or its season, from and to. */
  days?: string[]; day_words?: Record<string, string>; season?: [string, string][];
  /** The last day it can be sent, which may be after its own. */
  until?: string;
  /** How many days ahead it stands in "Coming up", and whether most people keep that day. */
  lead?: number; most?: boolean;
  /** What else people type for it, and words that mean another, each between commas; who it's usually for. */
  words?: string; not?: string; fits?: string;
  /** Somebody has died, and whoever a search names may be the one who did: no name goes along. */
  mourns?: boolean;
  /** The picture on its real card, at the top of the sheet, and what has to stand under it ("Picture made with AI"). Absent on an older server. */
  picture?: { design: string; note?: string };
};
/** An occasion with no card of its own yet: the search knows it, and `says` goes on the card for any occasion. */
export type SheetLater = { kind: string; name: string; says?: string; words: string; not?: string; quiet?: boolean; mourns?: boolean };
/** The sheet's list, the server's (services/cardSheet), on the public card list and on GET /api/mailbox/cards. */
export type CardSheetList = {
  groups: { id: string; name: string }[]; kinds: SheetKind[]; later: SheetLater[];
  people: { id: string; words: string; name?: string; usual: string }[];
  /** Words that say nothing of the occasion. */
  filler: string;
  /** Words that make it a card nobody writes on ("gift card"): a search for one isn't for these. */
  other_cards?: string;
  /** The sender's own picture in a frame, on the card of this `kind`. Absent while a card can't have one. */
  own_picture?: { kind: string; name: string; line: string };
};

/** GET /api/mailbox/cards */
export async function getHolidayCards(): Promise<HolidayCards> {
  return get<HolidayCards>('/api/mailbox/cards');
}

/** PUT /api/mailbox/cards/signature: keep this signature for the next cards, replacing any saved one. */
export async function saveCardSignature(signature: CardSignature): Promise<{ signature: CardSignature }> {
  return put<{ signature: CardSignature }>('/api/mailbox/cards/signature', { signature });
}

/** DELETE /api/mailbox/cards/signature: forget the saved signature (cards already sent keep theirs). */
export async function forgetCardSignature(): Promise<void> {
  await del('/api/mailbox/cards/signature');
}

/**
 * The Christmas card waiting for an account that joined in the last 14 days: the newest unopened one in its own
 * personal mailbox (`sealed` while it can't be opened before Christmas morning). Null for anyone else, with nothing
 * waiting, or while cards are off.
 */
export interface WaitingHolidayCard {
  mail_id: string;
  from_first_name: string;
  sealed: boolean;
}

/** GET /api/mailbox/cards/waiting: always 200 for "nothing" (`card: null`); a failure is not an answer. */
export async function getWaitingHolidayCard(): Promise<{ card: WaitingHolidayCard | null }> {
  return get<{ card: WaitingHolidayCard | null }>('/api/mailbox/cards/waiting');
}

/** One note "Help me write it" offers: a way of saying it, and the words, within the card's letter limit. */
export interface HolidayCardNoteIdea {
  tone: 'heartfelt' | 'light' | 'brief';
  text: string;
}

/**
 * POST /api/ai/draft/card-note ("Help me write it", launch key card_note_help): up to three notes for the back of the
 * card, written by Pantopus AI from the picture, the first names it's to and what the sender wants to mention. The
 * sender picks one and edits it; nothing is stored or sent. `passed_over` is the notes already shown ("Try again").
 */
export async function suggestHolidayCardNote(data: {
  design: string;
  /** First names, as shown on the screen (none for an address or a link). */
  to: string[];
  /** How many people the card goes to: past one, the note names no one. */
  count: number;
  hint?: string;
  /** What's on the card so far. */
  note?: string;
  passed_over?: string[];
}): Promise<{ notes: HolidayCardNoteIdea[] }> {
  return post<{ notes: HolidayCardNoteIdea[] }>('/api/ai/draft/card-note', data);
}

/** When a card to one person can come, by their clock rather than yours. */
export interface HolidayCardArrivalsFor {
  /** The arrivals open to them now. */
  arrivals: HolidayCardArrival[];
  /** While the card improvements are on: every choice open to them now, Right away (`now`) included. */
  arrivals_all?: HolidayCardArrival[];
  /** The day of their next 7 a.m. mail where they live ("2026-10-31"). */
  next_round_on: string;
}

/** GET /api/mailbox/cards/arrivals?to=<user_id>: the same checks as sending them a card. */
export async function getHolidayCardArrivals(userId: string): Promise<HolidayCardArrivalsFor> {
  return get<HolidayCardArrivalsFor>('/api/mailbox/cards/arrivals', { to: userId });
}

/** POST /api/mailbox/cards: send today's card, to one person found by name, by email to someone not on Pantopus, or as a link (launch key card_table). */
export async function sendHolidayCard(data: {
  design: string;
  message: string;
  arrival: HolidayCardArrival;
  /**
   * `link.name` (only while GET /cards says `improved`): the name written on the link's envelope, at most 40
   * characters; left out for none.
   */
  to: { user_id: string } | { email: string } | { link: true; name?: string };
  /**
   * A photo card (Wave 4.2, design `photo_card.design`): `photo` is its front, in this frame, with this caption. With a
   * decorated `style`, `frame` is the style's fallback (a server without styles makes the card in that frame).
   */
  front?: { frame: CardFrame; style?: string; caption?: string };
  /**
   * One per card draft, sent again with every look and retry of it: a repeat of a send answers with the card it
   * stored (200), CARD_TAKEN_BACK once that card was taken back, or CARD_REQUEST_SENT (with `card`) when the draft
   * changed after it went.
   */
  request_id?: string;
  /** Signed beside FROM (only when `HolidayCards.signature` is there); CARD_SIGNATURE_INVALID / _TOO_LONG refuse it. */
  signature?: CardSignature | null;
  /** The card's own photo and voice (file ids from uploadHolidayCardMedia; need `request_id`), and the photo's description. */
  photo?: string | null;
  photo_alt?: string | null;
  voice?: string | null;
  /** "Let it travel" (server key card_travel): the card starts a journey. 409 CARD_TRAVEL_NEEDS_TOWN without a town. */
  travel?: boolean;
}): Promise<{ card: SentHolidayCard; link?: string }> {
  return post<{ card: SentHolidayCard; link?: string }>('/api/mailbox/cards', data);
}

/**
 * GET /api/mailbox/cards/:id/link (its sender only): the link of a card sent by link, while nobody has opened it. A 409
 * says, in words to show as they come, what happened to it instead.
 */
export async function getHolidayCardLink(cardId: string): Promise<{ link: string }> {
  return get<{ link: string }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/link`);
}

/**
 * What the other person will get, before it's sent: the same body and the same checks as sending it, with nothing
 * stored or sent.
 */
export interface HolidayCardPreview {
  /** Their Mailbox's piece for it, as sending it would store it: the name the card carries, its postmark by their clock. */
  piece: MailItemV2;
  /** The day it goes into their mailbox, by their clock; null by email. */
  arrives_on: string | null;
  /** Sealed cards: the day the seal lifts, and how many days it waits sealed in their mailbox. */
  opens_on: string | null;
  sealed_days: number | null;
  take_back_until: string | null;
  /** By email: the email they get, in its own words. */
  email: { subject: string; heading: string; lines: string[]; button: string; footnote: string; footer?: string[];
    /** The sealed envelope at its top (launch key card_table). */
    picture?: string } | null;
  /** By email: the page its link opens (the address masked, as on that page). */
  link_page: { sender_name: string; sender_verified: boolean; sealed: boolean; sent_to: string; sent_on: string; by_link?: boolean;
    guest_open?: boolean;
    /** The card's front as the page shows it; null when it's sealed until Christmas. */
    front?: CardLinkFront | null } | null;
  /** By email, set to go at your 7 a.m. or on Christmas morning: when (null: as it's sealed). */
  email_send_at?: string | null;
}

/** POST /api/mailbox/cards/preview */
export async function previewHolidayCard(data: Parameters<typeof sendHolidayCard>[0]): Promise<HolidayCardPreview> {
  return post<HolidayCardPreview>('/api/mailbox/cards/preview', data);
}

/**
 * One card to a list (digital stamps on): the same picture and note for up to `max_recipients` people or addresses,
 * each its own card under its own request ID (kept for every look and retry). One choice of arrival for the list. With
 * `emails_keep_arrival` an address keeps it too (its email at your 7 a.m. or on Christmas morning); without it an address
 * reads "next_morning" as right away and "christmas_morning" as sealed until Christmas, as older apps word it.
 */
export interface HolidayCardList {
  design: string;
  message: string;
  arrival: HolidayCardArrival;
  use_stamp: true;
  recipients: { to: { user_id: string } | { email: string }; request_id: string }[];
  /** One signature for the whole list, as one note. */
  signature?: CardSignature | null;
  /** Optional photo, photo description, Live Photo clip, and voice greeting shared across the list's cards. */
  photo?: string;
  photo_alt?: string;
  photo_live?: string;
  voice?: string;
  /** A photo card (Wave 4.2): as on one card. */
  front?: { frame: CardFrame; style?: string; caption?: string };
  /** Each address keeps the list's choice (send it when the server offers `arrivals.email_all`). */
  emails_keep_arrival?: boolean;
  /** "Let it travel" (server key card_travel): each card starts a journey of its own. */
  travel?: boolean;
}

/** One card on a list's look: ready to go, sent by an earlier try of the list, or refused (and why). */
export type HolidayCardListLine =
  | { request_id: string; status: 'ready'; to_name: string | null; by_email: boolean; arrival: HolidayCardArrival;
    arrives_on: string | null; opens_on: string | null;
    /** By email, set to go at your 7 a.m. or on Christmas morning: when (absent: it goes now). */
    email_send_at?: string }
  | { request_id: string; status: 'already_sent'; card: SentHolidayCard }
  | { request_id: string; status: 'refused'; error: string; code: string };

/** A list's look: the first card that can go as its person will see it (none when nobody can), and every card's line. */
export type HolidayCardListPreview = Partial<HolidayCardPreview> & {
  recipients: HolidayCardListLine[];
  stamps: { available: number; free_remaining: number; paid_remaining: number };
  /** The stamps the ready cards take. */
  needed: number;
};

/** POST /api/mailbox/cards/batch/preview: every check sending the list runs; nothing is stored or sent. */
export async function previewHolidayCardList(data: HolidayCardList): Promise<HolidayCardListPreview> {
  return post<HolidayCardListPreview>('/api/mailbox/cards/batch/preview', data);
}

/** One card in a list's answer. A card not sent used no stamp. */
export type HolidayCardListResult =
  | { request_id: string; status: 'sent' | 'already_sent'; card: SentHolidayCard }
  | { request_id: string; status: 'not_sent'; error: string; code: string };

/**
 * POST /api/mailbox/cards/batch: send the list, card by card. 402 STAMPS_REQUIRED (with `needed` and `available`)
 * when the cards that can go need more stamps than are left; nothing is sent then.
 */
export async function sendHolidayCardList(data: HolidayCardList): Promise<{
  results: HolidayCardListResult[];
  stamps: { available: number; free_remaining: number; paid_remaining: number } | null;
}> {
  return post('/api/mailbox/cards/batch', data);
}

// ============ SENT (launch key mailbox) ============

/**
 * A card in its sender's Sent: where it is now and how it reached them, never whether it was opened, nor the other
 * person's ids, address or time zone. Days (`arrives_on`, `opens_on`, `postmarked_on`) are by their clock.
 */
export interface SentPiece {
  id: string;
  kind: 'card' | 'letter';
  subject?: string | null;
  sent_at: string;
  /** Their name as it was when sent; by email the masked address, or whoever claimed it. */
  to_name: string | null;
  /** By email, set to go at your 7 a.m. or on Christmas morning: when. Absent once it went (or when it went at once). */
  email_send_at?: string;
  /** A letter to a Home itself: `to_name` ("their household", "your household") is said whole, never as a first name. */
  to_household?: boolean;
  by_email: boolean;
  /** Sent as a link anyone can open (launch key card_table). `to_name` is "them" until someone opens it. */
  by_link?: boolean;
  /** It took no digital stamp (a card by link), so none comes back with it. */
  no_stamp?: boolean;
  /**
   * A card by email whose email hasn't gone out while it waits: 'retrying' while the server keeps trying (about an hour),
   * then 'failed'. Absent when the email went (or for anything else).
   */
  email_status?: 'retrying' | 'failed';
  /** With `email_status`: the address they typed, whole, so they can see a mistake in it. */
  email_to?: string | null;
  arrival: HolidayCardArrival | null;
  /**
   * To a person: before the 7 a.m. pickup, picked up (a Christmas-morning card on its way), in their mailbox.
   * 'not_delivered' (only when asked with include: 'not_delivered'): a card a block withdrew; say "Couldn't be delivered",
   * never why or when.
   */
  status: 'waiting' | 'picked_up' | 'delivered' | 'claimed' | 'expired' | 'email_waiting' | 'not_delivered';
  arrives_at: string | null;
  arrives_on: string | null;
  opens_on: string | null;
  sealed: boolean;
  can_take_back: boolean;
  take_back_until: string | null;
  /** The envelope as it reaches them: no postmark until the carrier has it. */
  envelope: { from: string; postmarked_on: string | null };
  card: { design: string | null; number: number | null; caption: string | null; paper: string | null; year: number | null;
    /**
     * A thank-you card (Wave 5, only while the card improvements are on): `kind` 'thank_you', what to call it
     * ("thank-you card"), what prints under its picture ("THANK YOU, 2026", the year it was sent) and its envelope
     * ('cream'). A Christmas card has none of them and is drawn exactly as before.
     */
    kind?: CardKind;
    name?: string;
    strip?: string;
    envelope?: 'cream';
    /** A photo card's front (Wave 4.2; the detail read only): its `photo` in this frame, or its decorated style. */
    front?: { frame: CardFrame; style?: string; caption: string | null } | null;
    /** A photo card's own photo, small, for its Sent row (the round on): the sender's own, never covered. */
    front_thumb?: CardFrontThumb | null;
    /** The picture's height in px at 960 px wide. */
    height?: number | null;
    /** Its public page, and the colour of the cloth it lies on (launch key card_table). */
    slug?: string | null;
    table?: string | null;
    /** Its public link's id while the sender made it public (PUT /cards/:id/public); null or absent: private. */
    public_id?: string | null;
    /** The table it opens on (absent from servers before it: decide by number). */
    mood?: HolidayCardMood | null;
    /** The whole verse on a Christmas with Jesus Christ picture ("Read the verse"); not while it's sealed. */
    verse?: string | null;
    /** A museum painting's artist, date and museum (HolidayCardDesign.credit); never printed on the card. */
    credit?: string | null;
    /** Their own signature beside FROM (GET /sent/:id only; also while it's sealed for the other person). */
    signature?: CardSignature | null;
    /** Their own photo and voice (GET /sent/:id only; never covered). */
    photo?: CardPhoto | null;
    voice?: CardVoice | null };
  /** A reply they wrote to a card (a letter for older builds): the card it answers, and its own take-back. */
  card_reply?: (Omit<MailCardReply, 'signature'> & { can_take_back: boolean; take_back_until: string | null }) | null;
  /**
   * A card that travels (server key card_travel), counted from this card on: "{towns} towns · {miles} miles. Now in
   * {now_in}." and "See its journey". `now_in` is null until it reaches someone.
   */
  travel?: { journey: string; towns: number; miles: number; now_in: string | null;
    /** The postmarks on this card's envelope as it reached its person (its share picture). */
    postmarks?: CardTravelPostmark[] } | null;
}

/** A step of a sent card's trail: `at` an instant (shown by the sender's clock), `on` a day by theirs. */
export interface SentTrailStep {
  step: 'sealed' | 'emailed' | 'picked_up' | 'delivered' | 'opens' | 'joined' | 'returned' | 'not_delivered';
  at?: string | null;
  on?: string | null;
  done: boolean;
  by_link?: boolean;
}

/** One card in Sent, with the sender's own note (also while it's sealed for them) and its trail. */
export interface SentPieceDetail extends SentPiece {
  note: string;
  trail: SentTrailStep[];
}

/** GET /api/mailbox/sent: newest first, `limit` at a time (25 unless asked); `next` is the cursor for the page after. */
export async function getSentCards(params?: { before?: string; limit?: number; include?: 'not_delivered' }): Promise<{ items: SentPiece[]; next: string | null }> {
  return get<{ items: SentPiece[]; next: string | null }>('/api/mailbox/sent', params);
}

/** GET /api/mailbox/sent/:id (its sender only); `include: 'not_delivered'` also opens a card a block withdrew. */
export async function getSentCard(id: string, params?: { include?: 'not_delivered' }): Promise<{ item: SentPieceDetail }> {
  return get<{ item: SentPieceDetail }>(`/api/mailbox/sent/${encodeURIComponent(id)}`, params);
}

/** POST /api/mailbox/cards/shared (launch key card_table): which picture went where, for counts. The picture and note stay on the device. */
export async function recordHolidayCardShare(data: {
  design: string;
  kind: 'instagram' | 'facebook' | 'email' | 'link' | 'save' | 'more';
  format: 'story' | 'post' | 'link' | 'video';
  with_note: boolean;
}): Promise<void> {
  await post<void>('/api/mailbox/cards/shared', data);
}

/**
 * GET /api/mailbox/cards/share-video/:design (launch key card_share_video): the video a card shares as, the picture's
 * card arriving on the table, the same for everyone. Answers 404 while the key is off: then the sheet shows pictures only.
 */
export async function getHolidayCardShareVideo(design: string): Promise<{ url: string; width: number; height: number }> {
  return get<{ url: string; width: number; height: number }>(`/api/mailbox/cards/share-video/${encodeURIComponent(design)}`);
}

/**
 * POST /api/mailbox/cards/:id/email-again: one more try of a card's email that didn't go out (Sent's `email_status`).
 * 200 once the mail server took it; otherwise the server's words (503 CARD_EMAIL_FAILED, 429 CARD_EMAIL_BUSY, 409).
 */
export async function emailHolidayCardAgain(cardId: string): Promise<{ emailed: true }> {
  return post<{ emailed: true }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/email-again`);
}

// ---- Write back: one reply to a card (server key card_replies; mail-cards-experience Part 3) ----

/** One page of the joined card: the card, or the reply, as this reader may see it. */
export interface CardExchangePage {
  id: string;
  from_name: string | null;
  to_name: string | null;
  sent_on: string | null;
  delivered_on: string | null;
  card?: MailCard | null;
  card_reply?: MailCardReply | null;
  /** Null only for a sealed card seen by its reader. */
  note: string | null;
  photo: MailCard['photo'] | null;
  voice: MailCard['voice'] | null;
}

/** GET /api/mailbox/cards/:id/exchange: the card and its reply, joined. */
export interface CardExchange {
  original: CardExchangePage | null;
  reply: CardExchangePage | null;
  /** The replier's own reply while it waits for the 7 a.m. pickup. */
  pending_reply: { id: string; arrives_on: string | null; take_back_until: string | null; can_take_back: boolean } | null;
  /** Offer "Write back to {first name}". */
  can_reply: boolean;
  reply_controls: { photo: boolean; voice: boolean };
  reply_refusal: { code: string; error: string } | null;
}

/** What the replier sees of their reply. */
export interface CardReplySummary {
  id: string;
  card_id: string;
  to_name: string | null;
  sent_at: string | null;
  arrives_at: string | null;
  arrives_on: string | null;
  take_back_until: string | null;
  can_take_back: boolean;
  status: 'waiting' | 'delivered';
}

export interface CardReplyBody {
  message: string;
  /** One per reply draft, sent again with every retry of it. */
  request_id: string;
  signature?: CardSignature | null;
}

/** GET /api/mailbox/cards/:id/exchange (`id`: the card or its reply). */
export async function getCardExchange(id: string): Promise<CardExchange> {
  return get<CardExchange>(`/api/mailbox/cards/${encodeURIComponent(id)}/exchange`);
}

/** POST /api/mailbox/cards/:id/reply: the card's one reply. 201 { reply }, a repeat 200 { reply }. */
export async function sendCardReply(cardId: string, body: CardReplyBody): Promise<{ reply: CardReplySummary }> {
  return post<{ reply: CardReplySummary }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/reply`, body);
}

/** POST /api/mailbox/cards/:id/reply/take-back: the caller's reply, before the 7 a.m. pickup. */
export async function takeBackCardReply(cardId: string): Promise<{ taken_back: true; card_id: string }> {
  return post<{ taken_back: true; card_id: string }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/reply/take-back`);
}

/**
 * PUT /api/mailbox/cards/:id/public: the sender lets anyone with the link read their card (its words and first name)
 * or makes it private again. Private by default; `public_id` is the link's id, null while private. `shows_now` is
 * false while the card hasn't arrived (or is sealed): until then the link shows the plain card page. An older server
 * leaves it out.
 */
export async function setHolidayCardPublic(cardId: string, isPublic: boolean): Promise<{ public_id: string | null; shows_now?: boolean }> {
  return put<{ public_id: string | null; shows_now?: boolean }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/public`, { public: isPublic });
}

/** POST /api/mailbox/cards/:id/take-back: before the 7 a.m. pickup (by email: before they open it). */
export async function takeBackHolidayCard(cardId: string): Promise<{ taken_back: true }> {
  return post<{ taken_back: true }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/take-back`);
}

// ============ THE TRAVELLING CARD (server key card_travel) ============

export type { CardFrontThumb, CardTravel, CardTravelPostmark } from './mailboxV2';

/** A town from the Census lists the server carries: `id` is what saveCardTown takes. */
export interface CardTown {
  id: string;
  town: string;
  state: string;
  /** "Vancouver, WA" */
  label: string;
  /** When it was found by its ZIP code. */
  zip?: string;
}

/** GET /api/mailbox/cards/towns?q=: up to 8 towns for a few letters or a ZIP code; with no q, the town to suggest. */
export async function getCardTowns(q?: string): Promise<{ towns: CardTown[]; suggested?: CardTown | null }> {
  return get<{ towns: CardTown[]; suggested?: CardTown | null }>('/api/mailbox/cards/towns', q ? { q } : undefined);
}

/** PUT /api/mailbox/cards/town: keep this town in the profile's town fields (asked once). */
export async function saveCardTown(id: string): Promise<{ town: string }> {
  return put<{ town: string }>('/api/mailbox/cards/town', { id });
}

/** A pass-on: the same card goes on, with a note from you, to one person, address or link, in one of its two places. */
export interface PassOnBody {
  to: { user_id: string } | { email: string } | { link: true };
  message: string;
  signature?: CardSignature | null;
  /** One per pass-on draft, sent again with every retry of it. */
  request_id: string;
  /** `card.travel.next_place`. */
  place: number;
}

/** What a pass-on would be: to whom, when it arrives, and your town as it goes on the journey ("Tampa, FL"). */
export interface PassOnPreview {
  place: number;
  to_name: string | null;
  by_email: boolean;
  by_link?: boolean;
  arrives_at: string | null;
  arrives_on: string | null;
  take_back_until: string | null;
  town: string | null;
  /** The postmark this pass-on strikes: the town it leaves and today where its sender lives. */
  postmark?: CardTravelPostmark;
}

/** POST /api/mailbox/cards/:id/pass-on/preview: every check passing it on runs; nothing is stored or sent. */
export async function previewPassOn(cardId: string, body: PassOnBody): Promise<{ pass_on: PassOnPreview }> {
  return post<{ pass_on: PassOnPreview }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/pass-on/preview`, body);
}

/** POST /api/mailbox/cards/:id/pass-on: answered as a send is (`card.travel.journey`; `link` by link). */
export async function passOnCard(cardId: string, body: PassOnBody): Promise<{ card: SentHolidayCard; link?: string }> {
  return post<{ card: SentHolidayCard; link?: string }>(`/api/mailbox/cards/${encodeURIComponent(cardId)}/pass-on`, body);
}

/** POST /api/mailbox/cards/:id/pass-on/take-back (`:id`: the card you passed on): its place is free again. */
export async function takeBackPassOn(passedId: string): Promise<{ taken_back: true; card_id: string; place: number | null }> {
  return post<{ taken_back: true; card_id: string; place: number | null }>(`/api/mailbox/cards/${encodeURIComponent(passedId)}/pass-on/take-back`, {});
}

/** All cards this Christmas (D3). */
export interface CardJourneyGoal {
  states: number;
  of: number;
  state_codes: string[];
  travelling: number;
  miles: number;
  /** "All cards this Christmas: 31 of 50 states." */
  line: string;
}

/** A stop on a card's journey: a town, the day it got there and the stop it came from. Never a person. */
export interface CardJourneyStop {
  town: string;
  state: string | null;
  lat: number | null;
  lon: number | null;
  on: string;
  /** The index of the stop it came from; null for where it started. */
  from: number | null;
  /** A town holding the card now: a ring on the map. */
  holding: boolean;
}

/** A card's public journey: towns and dates only. */
export interface CardJourney {
  id: string;
  card: { design: string; number: number; caption: string; slug: string; table: string; mood?: HolidayCardMood | null; paper: string;
    height: number } | null;
  stops: CardJourneyStop[];
  miles: number;
  towns: number;
  states: number;
  states_of: number;
  state_codes: string[];
  days: number;
  travelling: boolean;
  /** Null when the server couldn't count it just now: leave the line out. */
  goal: CardJourneyGoal | null;
}

/** GET /api/mailbox/cards/journeys/:journey (public). */
export async function getCardJourney(journey: string): Promise<{ journey: CardJourney }> {
  return get<{ journey: CardJourney }>(`/api/mailbox/cards/journeys/${encodeURIComponent(journey)}`);
}

/** GET /api/mailbox/cards/journeys (public): the shared goal. */
export async function getCardJourneyGoal(): Promise<{ goal: CardJourneyGoal }> {
  return get<{ goal: CardJourneyGoal }>('/api/mailbox/cards/journeys');
}
