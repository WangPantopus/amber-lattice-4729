// ============================================================
// MAILBOX API CLIENT
//
// Typed API functions for the Pantopus web mailbox.
// Uses the existing @pantopus/api Axios client — no new HTTP lib.
//
// Every function throws MailboxApiError on failure.
// ============================================================

import { get, post, uploadFile, apiRequest, mailbox, mailCompose } from '@pantopus/api';
import type { LocalOffersShelf } from '@pantopus/api';
import { launchFeatures } from '@/lib/featureFlags';
import type { CardSignature, DeletedMail, HolidayCards, HolidayCardArrival, HolidayCardArrivalsFor, HolidayCardList, HolidayCardListPreview, HolidayCardPreview, SentHolidayCard, SentPiece, SentPieceDetail, RecipientSearchResult, WaitingHolidayCard } from '@pantopus/api';

/** PATCH helper — not barrel-exported from @pantopus/api */
function patch<T>(url: string, data?: Record<string, any>): Promise<T> {
  return apiRequest<T>('PATCH', url, data);
}

import type {
  MailboxDrawers,
  MailItemV2,
  MailItemDetailResponse,
  MailboxPaginatedResponse,
  VaultFolder,
  EarnWallet,
  WalletTransaction,
  OfferRedemption,
  HomeAsset,
  AssetPhoto,
  HomeMapPin,
  CommunityMailItem,
  CommunityReactionCount,
  MailTask,
  MailDaySummary,
  MailDaySettings,
  Stamp,
  SeasonalTheme,
  MailMemory,
  YearInMail,
  VacationHold,
  AuditEvent,
  ReactionType,
  AutoFileRule,
  HoldAction,
  PackageHoldAction,
} from '@/types/mailbox';

// ============================================================
// ERROR CLASS
// ============================================================

export class MailboxApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public retryable: boolean,
    /** The server's stable code (MAIL_NOT_FOUND …): its `error` is then a sentence people can read. */
    public serverCode?: string,
    /** The rest of the server's answer, for a refusal that carries more (CARD_REQUEST_SENT carries the `card`). */
    public data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MailboxApiError';
  }
}

// ── Helpers ──────────────────────────────────────────────────

type DrawerParam = 'personal' | 'home' | 'business' | 'earn';

/**
 * Wraps an API call so that every rejection becomes a MailboxApiError.
 * The existing Axios interceptor rejects with { message, statusCode, data }.
 */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err: unknown) {
    if (err instanceof MailboxApiError) throw err;

    // Shape produced by @pantopus/api response interceptor
    const e = err as {
      message?: string;
      statusCode?: number;
      data?: { error?: string; code?: string; [key: string]: unknown };
    };

    // Network-level failure (no response at all)
    if (!e.statusCode) {
      throw new MailboxApiError(
        'NETWORK_ERROR',
        e.message || 'Network error — unable to reach API',
        0,
        true,
      );
    }

    const code =
      e.statusCode === 401
        ? 'UNAUTHORIZED'
        : e.statusCode === 403
          ? 'FORBIDDEN'
          : e.statusCode === 404
            ? 'NOT_FOUND'
            : e.statusCode === 422
              ? 'VALIDATION_ERROR'
              : e.statusCode >= 500
                ? 'SERVER_ERROR'
                : 'REQUEST_ERROR';

    throw new MailboxApiError(
      code,
      e.message || e.data?.error || 'An error occurred',
      e.statusCode,
      e.statusCode >= 500,
      typeof e.data?.code === 'string' ? e.data.code : undefined,
      e.data,
    );
  }
}

// ============================================================
// CHRISTMAS CARDS (launch key holiday_cards)
// ============================================================

export async function getHolidayCards(): Promise<HolidayCards> {
  return call(() => mailbox.getHolidayCards());
}

/** Keep this signature for the next cards (the account's saved signature). */
export async function saveCardSignature(signature: CardSignature): Promise<CardSignature> {
  return (await call(() => mailbox.saveCardSignature(signature))).signature;
}

/** Forget the account's saved signature. */
export async function forgetCardSignature(): Promise<void> {
  await call(() => mailbox.forgetCardSignature());
}

/** The card waiting for a new account (TABCARD 3), or null; throws MailboxApiError when the server couldn't say. */
export async function getWaitingHolidayCard(): Promise<WaitingHolidayCard | null> {
  return (await call(() => mailbox.getWaitingHolidayCard())).card ?? null;
}

export async function getHolidayCardArrivals(userId: string): Promise<HolidayCardArrivalsFor> {
  return call(() => mailbox.getHolidayCardArrivals(userId));
}

export async function sendHolidayCard(data: {
  design: string;
  message: string;
  arrival: HolidayCardArrival;
  to: { user_id: string } | { email: string } | { link: true };
  /** The draft's request ID (packages/api sendHolidayCard). */
  request_id?: string;
}): Promise<{ card: SentHolidayCard; link?: string }> {
  return call(() => mailbox.sendHolidayCard(data));
}

/** What they will get, from the same body and checks as sending it; nothing is stored or sent. */
export async function previewHolidayCard(data: Parameters<typeof sendHolidayCard>[0]): Promise<HolidayCardPreview> {
  return call(() => mailbox.previewHolidayCard(data));
}

/** A list's look (digital stamps on): the first card as its person will see it, and every card's line. */
export async function previewHolidayCardList(data: HolidayCardList): Promise<HolidayCardListPreview> {
  return call(() => mailbox.previewHolidayCardList(data));
}

/** Send one card to a list, card by card (packages/api sendHolidayCardList). */
export async function sendHolidayCardList(data: HolidayCardList): Promise<Awaited<ReturnType<typeof mailbox.sendHolidayCardList>>> {
  return call(() => mailbox.sendHolidayCardList(data));
}

/** Email it again: one more try of a card's email that didn't go out (Sent's `email_status`). */
export async function emailHolidayCardAgain(cardId: string): Promise<{ emailed: true }> {
  return call(() => mailbox.emailHolidayCardAgain(cardId));
}

export async function takeBackHolidayCard(cardId: string): Promise<{ taken_back: true }> {
  return call(() => mailbox.takeBackHolidayCard(cardId));
}

// Write back (server key card_replies; mail-cards-experience Part 3): the joined card, and the card's one reply.
export async function getCardExchange(id: string): Promise<mailbox.CardExchange> {
  return call(() => mailbox.getCardExchange(id));
}
export async function sendCardReply(cardId: string, body: mailbox.CardReplyBody): Promise<{ reply: mailbox.CardReplySummary }> {
  return call(() => mailbox.sendCardReply(cardId, body));
}
export async function takeBackCardReply(cardId: string): Promise<{ taken_back: true; card_id: string }> {
  return call(() => mailbox.takeBackCardReply(cardId));
}

// The travelling card (server key card_travel): towns, passing a card on, and its journey.
export async function getCardTowns(q?: string): Promise<{ towns: mailbox.CardTown[]; suggested?: mailbox.CardTown | null }> {
  return call(() => mailbox.getCardTowns(q));
}
export async function saveCardTown(id: string): Promise<{ town: string }> {
  return call(() => mailbox.saveCardTown(id));
}
export async function previewPassOn(cardId: string, body: mailbox.PassOnBody): Promise<{ pass_on: mailbox.PassOnPreview }> {
  return call(() => mailbox.previewPassOn(cardId, body));
}
export async function passOnCard(cardId: string, body: mailbox.PassOnBody): Promise<{ card: mailbox.SentHolidayCard; link?: string }> {
  return call(() => mailbox.passOnCard(cardId, body));
}
export async function takeBackPassOn(passedId: string): Promise<{ taken_back: true; card_id: string; place: number | null }> {
  return call(() => mailbox.takeBackPassOn(passedId));
}

// ============================================================
// SENT (launch key mailbox)
// ============================================================

// A card a block withdrew shows in Sent as "Couldn't be delivered" (memories contract section 8; the founder's B), asked
// for with the card memories (launch key holiday_card_memories): without it Sent leaves such cards out, as before.
const sentInclude = (): { include?: 'not_delivered' } => (launchFeatures.holidayCardMemories ? { include: 'not_delivered' } : {});

export async function getSentCards(params?: { before?: string; limit?: number }): Promise<{ items: SentPiece[]; next: string | null }> {
  return call(() => mailbox.getSentCards({ ...params, ...sentInclude() }));
}

export async function getSentCard(id: string): Promise<SentPieceDetail> {
  return call(async () => (await mailbox.getSentCard(id, sentInclude())).item);
}

/** People only (no businesses): a card goes to a person. */
export async function searchCardRecipients(query: string): Promise<RecipientSearchResult[]> {
  return call(() => mailCompose.searchRecipients(query, undefined, { peopleOnly: true }));
}

// ============================================================
// DRAWERS
// ============================================================

export async function getDrawers(): Promise<MailboxDrawers> {
  return call(async () => {
    const res = await get<Partial<MailboxDrawers> | null>('/api/mailbox/v2/drawers');
    return { ...res, drawers: Array.isArray(res?.drawers) ? res.drawers : [] };
  });
}

/** The Mailbox's other pages that can be empty, and whether this person has something in each (GET …/v2/p3/pages). */
export type MailboxPageKey = 'deleted' | 'map' | 'community' | 'tasks' | 'records' | 'memory' | 'earn';
export async function getMailboxPages(): Promise<Partial<Record<MailboxPageKey, boolean>>> {
  return call(async () => (await get<{ pages?: Partial<Record<MailboxPageKey, boolean>> } | null>('/api/mailbox/v2/p3/pages'))?.pages ?? {});
}

/**
 * GET /api/mailbox/v2/search: everything the person can read (Me, Home after
 * proof, Biz), filed and archived included; at most 50 a page.
 */
export async function searchMail(
  query: string,
  params?: { page?: number; limit?: number; offset?: number },
): Promise<MailboxPaginatedResponse<MailItemV2>> {
  const limit = Math.min(params?.limit ?? 30, 50);
  const page = params?.page ?? 1;
  const offset = params?.offset ?? (page - 1) * limit;
  return call(async () => {
    const res = await get<{ mail?: MailItemV2[]; results?: MailItemV2[]; total?: number; nextOffset?: number; hasMore?: boolean }>(
      '/api/mailbox/v2/search',
      { q: query, limit, offset },
    );
    const items = res?.mail ?? res?.results ?? [];
    const total = typeof res?.total === 'number' ? res.total : items.length;
    return { items, total, page, has_more: res?.hasMore ?? offset + items.length < total,
      next_offset: res?.nextOffset ?? offset + limit };
  });
}

export async function getDrawerItems(
  drawer: DrawerParam,
  params?: { page?: number; limit?: number; filter?: string; tab?: 'incoming' | 'counter' | 'vault' | 'archived'; homeId?: string; folderId?: string },
): Promise<MailboxPaginatedResponse<MailItemV2>> {
  return call(async () => {
    const res = await get<{ mail: MailItemV2[]; total: number; drawer: string; local_offers_shelf?: LocalOffersShelf }>(
      `/api/mailbox/v2/drawer/${drawer}`,
      {
        limit: params?.limit ?? 20,
        offset: params?.page ? (params.page - 1) * (params.limit ?? 20) : 0,
        ...(params?.tab ? { tab: params.tab } : {}),
        ...(params?.filter ? { filter: params.filter } : {}),
        // One Home's pieces (the Home drawer only, contract SRV-2).
        ...(params?.homeId && drawer === 'home' ? { home_id: params.homeId } : {}),
        // One Vault folder (tab=vault).
        ...(params?.folderId ? { folder_id: params.folderId } : {}),
      },
    );
    const limit = params?.limit ?? 20;
    const page = params?.page ?? 1;
    return {
      items: res.mail,
      total: res.total,
      page,
      has_more: page * limit < res.total,
      // The Home drawer's Local Offers shelf (Wave E): absent unless the server sends it.
      ...(res.local_offers_shelf ? { local_offers_shelf: res.local_offers_shelf } : {}),
    };
  });
}

export async function getItemDetail(itemId: string): Promise<MailItemDetailResponse> {
  return call(async () => {
    const res = await get<{ mail: MailItemV2 & CertifiedFields }>(`/api/mailbox/v2/item/${itemId}`);
    // Map the flat MailItemV2 into the wrapper/inside/policy shape
    const mail = res.mail;
    const certified = mail.certified === true;
    return {
      wrapper: {
        id: mail.id,
        drawer: mail.drawer,
        mail_object_type: mail.mail_object_type,
        sender_display: mail.sender_display || '',
        sender_logo_url: mail.sender_logo_url,
        sender_trust: mail.sender_trust,
        sender_user_id: mail.sender_user_id,
        recipient_user_id: mail.recipient_user_id,
        recipient_home_id: mail.recipient_home_id,
        recipient_name: mail.recipient_name,
        outside_title: mail.display_title || mail.subject || '',
        preview_text: mail.preview_text,
        urgency: mail.urgency,
        privacy: mail.privacy,
        lifecycle: mail.lifecycle,
        removed: mail.removed ?? undefined,
        category: mail.category as MailItemDetailResponse['wrapper']['category'],
        starred: mail.starred ?? false,
        created_at: mail.created_at,
        opened_at: mail.opened_at,
        viewed_at: mail.viewed_at ?? undefined,
        acknowledged_at: mail.acknowledged_at ?? undefined,
        audit_trail: Array.isArray(mail.audit_trail) ? mail.audit_trail : undefined,
      },
      inside: {
        mail_id: mail.id,
        blocks: mail.content
          ? [{ id: `${mail.id}-text`, order: 0, type: 'text' as const, format: 'plain' as const, content: mail.content }]
          : [],
        actions: [],
        key_facts: typeof mail.key_facts === 'string'
          ? JSON.parse(mail.key_facts || '[]')
          : (mail.key_facts ?? []),
        attachments: (mail.attachments ?? []).map((url, i) => ({
          id: `${mail.id}-att-${i}`,
          filename: url.split('/').pop() || 'attachment',
          url,
          mime_type: 'application/octet-stream',
          size_bytes: 0,
        })),
      },
      // A certified letter (Mail.certified) needs its named recipient's signature.
      policy: {
        requires_acknowledgment: certified,
        certified,
      },
      piece: mail,
    };
  });
}

/** What you can do with a piece (contract: POST /api/mailbox/v2/item/:id/action). */
export type MailActionName = 'counter' | 'done' | 'file' | 'unfile' | 'shred' | 'acknowledge';

/** Do something with a piece; returns the piece as it is now (null when it's gone). */
export async function mailAction(itemId: string, action: MailActionName, folderId?: string): Promise<MailItemV2 | null> {
  return call(async () => {
    const res = await post<{ mail: MailItemV2 | null }>(`/api/mailbox/v2/item/${itemId}/action`, {
      action,
      ...(folderId ? { folder_id: folderId } : {}),
    });
    return res?.mail ?? null;
  });
}

/** A short-lived link to one enclosure, fetched when the person opens it. */
export async function getEnclosureLink(itemId: string, enclosureId: string): Promise<{ url: string; expires_at: string }> {
  return call(() => get<{ url: string; expires_at: string }>(`/api/mailbox/${itemId}/enclosures/${enclosureId}`));
}

/** Certified-mail columns the item route returns with the Mail row. */
type CertifiedFields = {
  certified?: boolean;
  viewed_at?: string | null;
  acknowledged_at?: string | null;
  audit_trail?: AuditEvent[] | null;
};

export async function fileItemToVault(itemId: string, folderId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p2/vault/file', { mailId: itemId, folderId });
  });
}

// ============================================================
// COUNTER
// ============================================================

export async function getCounterItems(): Promise<MailItemV2[]> {
  return call(async () => {
    // The Counter is each drawer's existing `tab=counter` list (items with a due
    // date, delivered or opened, not archived); there is no /v2/counter route.
    const drawers = ['personal', 'home', 'business'] as const;
    const pages = await Promise.all(drawers.map((drawer) =>
      get<{ mail: MailItemV2[] }>(`/api/mailbox/v2/drawer/${drawer}`, { tab: 'counter', limit: 50 })));
    return pages.flatMap((page) => page.mail ?? []);
  });
}

// ============================================================
// BUNDLES
// ============================================================

/**
 * A bundle's pieces you may read. The bundle's detail answers them as list rows
 * (SRV-5), with the fields the paper drawings need (`kind`, `from_pantopus`,
 * `postmark`); a server without them answers the older bundle route.
 */
export async function expandBundle(bundleId: string): Promise<MailItemV2[]> {
  return call(async () => {
    const detail = await get<{ mail: MailItemV2 & { pieces?: MailItemV2[] } }>(`/api/mailbox/v2/item/${bundleId}`);
    if (Array.isArray(detail.mail?.pieces)) return detail.mail.pieces;
    const res = await get<{ bundle: unknown; items: MailItemV2[] }>(
      `/api/mailbox/v2/p2/bundle/${bundleId}/items`,
    );
    return res.items;
  });
}

export async function fileAllBundleItems(bundleId: string, folderId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p2/bundle/action', {
      bundleId,
      action: 'file_all',
      folderId,
    });
  });
}

export async function extractFromBundle(bundleId: string, itemId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p2/bundle/action', {
      bundleId,
      action: 'extract_item',
      itemId,
    });
  });
}

// ============================================================
// CERTIFIED MAIL
// ============================================================

export async function acknowledgeCertifiedMail(itemId: string): Promise<{
  acknowledged_at: string;
  audit_trail: AuditEvent[];
  proof_pdf_url: string;
}> {
  return call(async () => {
    const res = await post<{
      message: string;
      acknowledgedAt: string;
      routedTo: string;
      auditTrail: AuditEvent[];
    }>('/api/mailbox/v2/p2/certified/acknowledge', { mailId: itemId });

    // Also fetch proof URL
    const proof = await get<{ proof: Record<string, any> }>(
      `/api/mailbox/v2/p2/certified/${itemId}/proof`,
    );

    return {
      acknowledged_at: res.acknowledgedAt,
      audit_trail: res.auditTrail,
      proof_pdf_url: (proof.proof?.url as string) ?? '',
    };
  });
}

// ============================================================
// VAULT
// ============================================================

export async function getVaultFolders(): Promise<VaultFolder[]> {
  return call(async () => {
    const res = await get<{
      folders: VaultFolder[];
      grouped: Record<string, VaultFolder[]>;
    }>('/api/mailbox/v2/p2/vault/folders');
    return res.folders;
  });
}

export async function getFolderItems(
  folderId: string,
  params?: { page?: number; limit?: number },
): Promise<MailboxPaginatedResponse<MailItemV2>> {
  return call(async () => {
    const limit = params?.limit ?? 20;
    const page = params?.page ?? 1;
    const res = await get<{ items: MailItemV2[]; total: number }>(
      `/api/mailbox/v2/p2/vault/folder/${folderId}/items`,
      { limit, offset: (page - 1) * limit },
    );
    return {
      items: res.items,
      total: res.total,
      page,
      has_more: page * limit < res.total,
    };
  });
}

export async function createVaultFolder(data: {
  label: string;
  icon: string;
  color: string;
  drawer: DrawerParam;
  /** A Home folder goes in that Home's cabinet (needed when the person reads more than one Home's mail). */
  home_id?: string;
  autoFileRules?: AutoFileRule[];
}): Promise<VaultFolder> {
  return call(async () => {
    const res = await post<{ folder: VaultFolder }>(
      '/api/mailbox/v2/p2/vault/folder',
      data,
    );
    return res.folder;
  });
}

// ============================================================
// EARN
// ============================================================

export async function getEarnWallet(): Promise<EarnWallet> {
  return call(async () => {
    const res = await get<{ wallet: { balance: number; lifetime_withdrawals: number; lifetime_received: number } }>(
      '/api/wallet',
    );
    return {
      available_balance: res.wallet.balance / 100,
      pending_balance: 0,
      lifetime_earned: res.wallet.lifetime_received / 100,
      lifetime_saved: 0,
      withdrawal_threshold: 1,
    };
  });
}

export async function getWalletTransactions(
  params?: { page?: number; limit?: number },
): Promise<MailboxPaginatedResponse<WalletTransaction>> {
  return call(async () => {
    const limit = params?.limit ?? 20;
    const page = params?.page ?? 1;
    const res = await get<{ transactions: Array<WalletTransaction & { direction?: string }>; total: number }>(
      '/api/wallet/transactions',
      { limit, offset: (page - 1) * limit },
    );
    return {
      items: res.transactions.map(tx => ({
        ...tx,
        // Canonical wallet stores cents; convert to dollars for legacy consumers
        amount: (tx.direction === 'debit' ? -1 : 1) * (tx.amount / 100),
      })),
      total: res.total,
      page,
      has_more: page * limit < res.total,
    };
  });
}

// One withdrawal attempt keeps one request key: a second tap, or a retry within a minute for the same amount, is the
// same withdrawal on the server, never a second one.
let pendingWithdrawal: { amountCents: number; key: string; at: number } | null = null;
function withdrawalKey(amountCents: number): string {
  const now = Date.now();
  if (!pendingWithdrawal || pendingWithdrawal.amountCents !== amountCents || now - pendingWithdrawal.at > 60_000) {
    const fresh = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
    pendingWithdrawal = { amountCents, key: fresh, at: now };
  }
  return pendingWithdrawal.key;
}

export async function initiateWithdrawal(data: {
  amount: number;
  method: 'pantopus_credit' | 'bank_transfer' | 'gift_card';
}): Promise<{ status: string; estimated_days?: number }> {
  return call(async () => {
    // Canonical wallet expects cents; legacy callers send dollars
    const amountCents = Math.round(data.amount * 100);
    const idempotencyKey = withdrawalKey(amountCents);
    const res = await post<{ transaction: WalletTransaction; message: string }>(
      '/api/wallet/withdraw',
      { amount: amountCents, idempotencyKey },
    );
    if (pendingWithdrawal?.key === idempotencyKey) pendingWithdrawal = null;
    return {
      status: res.transaction.status,
      estimated_days: data.method === 'bank_transfer' ? 3 : undefined,
    };
  });
}

export async function engageOffer(itemId: string): Promise<{ earn_amount: number }> {
  return call(async () => {
    const res = await post<{
      message: string;
      amount?: number;
      status?: string;
      alreadyOpened?: boolean;
      capped?: boolean;
    }>('/api/mailbox/v2/earn/open', { offerId: itemId });
    return { earn_amount: res.amount ?? 0 };
  });
}

export async function redeemOffer(
  itemId: string,
  mode: string,
): Promise<OfferRedemption> {
  return call(async () => {
    // Initiate browse to get merchant info, then reveal code
    const browse = await post<{
      offer: unknown;
      merchantOnPantopus: boolean;
      discountType: string;
      discountValue: number;
    }>('/api/mailbox/v2/p2/coupon/browse', { offerId: itemId });

    if (mode === 'code_reveal') {
      const reveal = await post<{ code: string | null }>(
        `/api/mailbox/v2/earn/reveal/${itemId}`,
      );
      return {
        id: itemId,
        offer_id: itemId,
        user_id: '',
        redemption_type: 'code_reveal' as const,
        code: reveal.code ?? undefined,
        code_revealed_at: new Date().toISOString(),
        status: 'redeemed' as const,
        created_at: new Date().toISOString(),
        redeemed_at: new Date().toISOString(),
      };
    }

    if (mode === 'save') {
      await post(`/api/mailbox/v2/p2/coupon/save`, { offerId: itemId });
      return {
        id: itemId,
        offer_id: itemId,
        user_id: '',
        redemption_type: 'save' as const,
        status: 'pending' as const,
        created_at: new Date().toISOString(),
      };
    }

    // Default: in_store_qr
    const qr = await get<{ qrCodeUrl?: string; code?: string }>(
      `/api/mailbox/v2/p2/coupon/qr/${itemId}`,
    );
    return {
      id: itemId,
      offer_id: itemId,
      user_id: '',
      redemption_type: 'in_store_qr' as const,
      code: qr.code ?? undefined,
      status: 'redeemed' as const,
      created_at: new Date().toISOString(),
      redeemed_at: new Date().toISOString(),
      discount_applied: browse.discountValue,
    };
  });
}

// ============================================================
// RECORDS (Phase 3)
// ============================================================

export async function getHomeAssets(homeId: string): Promise<HomeAsset[]> {
  return call(async () => {
    const res = await get<{
      assets: HomeAsset[];
      rooms: string[];
    }>('/api/mailbox/v2/p3/records/assets', { homeId });
    // HomeAssetSummary → HomeAsset (same shape for list)
    return res.assets as unknown as HomeAsset[];
  });
}

export async function getAssetDetail(assetId: string): Promise<HomeAsset> {
  return call(async () => {
    const res = await get<{
      asset: HomeAsset;
      mail: MailItemV2[];
      gigs: { id: string; title: string; status: string; created_at: string }[];
      photos: AssetPhoto[];
    }>(`/api/mailbox/v2/p3/records/asset/${assetId}/mail`);
    return res.asset;
  });
}

export type AssetFullDetail = {
  asset: HomeAsset;
  mail: MailItemV2[];
  gigs: { id: string; title: string; status: string; created_at: string }[];
  photos: AssetPhoto[];
};

export async function getAssetFullDetail(assetId: string): Promise<AssetFullDetail> {
  return call(async () => {
    return get<AssetFullDetail>(`/api/mailbox/v2/p3/records/asset/${assetId}/mail`);
  });
}

export async function createAsset(data: {
  homeId: string;
  name: string;
  category: HomeAsset['category'];
  room?: string;
  manufacturer?: string;
  model_number?: string;
}): Promise<HomeAsset> {
  return call(async () => {
    // The Home's existing asset route (POST /api/homes/:id/assets); there is no
    // POST on /p3/records/assets. Its columns are brand and model.
    const { homeId, manufacturer, model_number: modelNumber, ...fields } = data;
    const res = await post<{ asset: HomeAsset }>(
      `/api/homes/${homeId}/assets`,
      { ...fields, brand: manufacturer, model: modelNumber },
    );
    return res.asset;
  });
}

export async function linkMailToAsset(
  assetId: string,
  itemId: string,
  linkType?: string,
): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/records/link', {
      mailId: itemId,
      assetId,
      ...(linkType ? { linkType } : {}),
    });
  });
}

export async function addAssetPhoto(
  assetId: string,
  file: File,
): Promise<AssetPhoto> {
  return call(async () => {
    const res = await uploadFile<{ photo: AssetPhoto }>(
      `/api/mailbox/v2/p3/records/asset/${assetId}/photos`,
      file,
    );
    return res.photo;
  });
}

// ============================================================
// MAP (Phase 3)
// ============================================================

export async function getMapPins(
  homeId: string,
  params?: { type?: string; bounds?: { north: number; south: number; east: number; west: number } },
): Promise<HomeMapPin[]> {
  return call(async () => {
    const res = await get<{ pins: HomeMapPin[] }>(
      '/api/mailbox/v2/p3/map/pins',
      { homeId, ...params },
    );
    return res.pins;
  });
}

// ============================================================
// COMMUNITY (Phase 3)
// ============================================================

export async function getCommunityItems(
  params?: { homeId?: string; type?: string; limit?: number; offset?: number },
): Promise<CommunityMailItem[]> {
  return call(async () => {
    const res = await get<{ items: CommunityMailItem[]; total: number }>(
      '/api/mailbox/v2/p3/community/feed',
      params,
    );
    return res.items;
  });
}

export async function publishToCommunity(
  itemId: string,
  scope: 'building' | 'neighborhood' | 'city',
  commentary?: string,
): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/community/publish', {
      mailId: itemId,
      publishedTo: scope,
      ...(commentary ? { commentary } : {}),
    });
  });
}

export async function reactToCommunityItem(
  itemId: string,
  reaction: ReactionType,
): Promise<CommunityReactionCount[]> {
  return call(async () => {
    const res = await post<{
      message: string;
      reactions: CommunityReactionCount[];
    }>('/api/mailbox/v2/p3/community/react', {
      communityItemId: itemId,
      reactionType: reaction,
    });
    return res.reactions;
  });
}

export async function rsvpCommunityEvent(itemId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/community/rsvp', {
      communityItemId: itemId,
    });
  });
}

// ============================================================
// TASKS (Phase 3)
// ============================================================

export async function getTasks(
  homeId?: string,
): Promise<{ active: MailTask[]; completed: MailTask[] }> {
  return call(async () => {
    return get<{ active: MailTask[]; completed: MailTask[] }>(
      '/api/mailbox/v2/p3/tasks',
      homeId ? { homeId } : undefined,
    );
  });
}

export async function createTaskFromMail(data: {
  mailId: string;
  homeId: string;
  title: string;
  dueAt?: string;
  priority?: 'low' | 'medium' | 'high';
  description?: string;
}): Promise<MailTask> {
  return call(async () => {
    const res = await post<{ task: MailTask }>(
      '/api/mailbox/v2/p3/tasks/from-mail',
      data,
    );
    return res.task;
  });
}

export async function updateTask(
  taskId: string,
  updates: { status?: string; title?: string; priority?: string; dueAt?: string },
): Promise<MailTask> {
  return call(async () => {
    const res = await patch<{ task: MailTask }>(
      `/api/mailbox/v2/p3/tasks/${taskId}`,
      updates,
    );
    return res.task;
  });
}

export async function escalateTaskToGig(
  taskId: string,
  data?: { title?: string; description?: string; compensation?: number },
): Promise<{ gig_id: string }> {
  return call(async () => {
    const res = await post<{ gigId: string; title: string }>(
      `/api/mailbox/v2/p3/tasks/${taskId}/to-gig`,
      data ?? {},
    );
    return { gig_id: res.gigId };
  });
}

// ============================================================
// MAIL DAY (Phase 3)
// ============================================================

export async function getMailDaySummary(): Promise<MailDaySummary> {
  return call(async () => {
    return get<MailDaySummary>('/api/mailbox/v2/p3/mailday/summary');
  });
}

export async function getMailDaySettings(): Promise<MailDaySettings> {
  return call(async () => {
    return get<MailDaySettings>('/api/mailbox/v2/p3/mailday/settings');
  });
}

export async function updateMailDaySettings(
  updates: Partial<MailDaySettings>,
): Promise<MailDaySettings> {
  return call(async () => {
    const res = await patch<{ settings: MailDaySettings }>(
      '/api/mailbox/v2/p3/mailday/settings',
      updates,
    );
    return res.settings;
  });
}

// ============================================================
// STAMPS & THEMES (Phase 3)
// ============================================================

export async function getStamps(): Promise<{
  earned: Stamp[];
  locked: { stamp_type: string; name: string; description: string; rarity: string; progress?: number; target?: number }[];
  total_earned: number;
  total_available: number;
}> {
  return call(async () => {
    return get('/api/mailbox/v2/p3/stamps');
  });
}

export async function getThemes(): Promise<{ themes: SeasonalTheme[]; active: string }> {
  return call(async () => {
    return get('/api/mailbox/v2/p3/themes');
  });
}

export async function setActiveTheme(themeId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/themes/apply', { themeId });
  });
}

// ============================================================
// MEMORY (Phase 3)
// ============================================================

export async function getMailMemories(): Promise<MailMemory[]> {
  return call(async () => {
    const res = await get<{ memories: MailMemory[] }>(
      '/api/mailbox/v2/p3/memory/on-this-day',
    );
    return res.memories as unknown as MailMemory[];
  });
}

export async function getYearInMail(year: number): Promise<YearInMail> {
  return call(async () => {
    return get<YearInMail>(`/api/mailbox/v2/p3/memory/year/${year}`);
  });
}

export async function dismissMemory(memoryId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/memory/dismiss', { memoryId });
  });
}

// ============================================================
// TRAVEL (Phase 3)
// ============================================================

export async function getVacationHold(): Promise<VacationHold | null> {
  return call(async () => {
    const res = await get<{
      active: VacationHold | null;
      upcoming: VacationHold | null;
      held_count?: number;
      hold?: { held_count?: number; release_at?: string; end_date?: string } | null;
    }>('/api/mailbox/v2/p3/vacation/status');
    const hold = res.active ?? res.upcoming;
    // The live line includes the final return date across connected holds.
    return hold ? { ...hold, end_date: res.hold?.end_date ?? hold.end_date, held_count: res.hold?.held_count ?? res.held_count ?? hold.items_held_count, release_at: res.hold?.release_at ?? null } : null;
  });
}

export async function createVacationHold(data: {
  homeId: string;
  startDate: string;
  endDate: string;
  holdAction: HoldAction;
  packageAction: PackageHoldAction;
  autoNeighborRequest?: boolean;
}): Promise<VacationHold> {
  return call(async () => {
    const res = await post<{ hold: VacationHold }>(
      '/api/mailbox/v2/p3/vacation/start',
      data,
    );
    return res.hold;
  });
}

export async function cancelVacationHold(holdId: string): Promise<void> {
  return call(async () => {
    await post('/api/mailbox/v2/p3/vacation/cancel', { holdId });
  });
}

// ============================================================
// RECENTLY DELETED
// ============================================================

/** Letters deleted in the last 30 days that the caller could see, newest first. */
export async function getDeletedMail(): Promise<DeletedMail[]> {
  return call(async () => (await mailbox.getDeletedMail()).mail ?? []);
}

/** Restore a deleted letter (within 30 days) or one dismissed for the household. */
export async function restoreMail(mailId: string): Promise<void> {
  return call(async () => {
    await mailbox.restoreMail(mailId);
  });
}
