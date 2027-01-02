// ============================================================
// ANYTHING PANTOPUS IN A CHAT (backend/services/chatItems)
// The server works out every card for the person reading it. Sending one is an ordinary chat message with
// `metadata.item` or `metadata.ask`.
// ============================================================

import { get, post } from '../client';

/** A button on a card. `needs` is what the app asks for before it sends the answer. */
export interface ChatItemAction {
  id: string;
  label: string;
  style: 'primary' | 'plain';
  needs?: 'home' | 'location' | 'business' | 'time' | 'quote';
  /** Asked first, in these words; sent only after the yes. */
  confirm?: { title: string; body: string | null; yes: string; no: string } | null;
}

export interface ChatItemCard {
  kind: string;
  id: string;
  /** False: gone, or not something this reader may open. It then says nothing about it. */
  available: boolean;
  label: string;
  icon: string;
  title: string;
  detail: string | null;
  note: string | null;
  tone: 'neutral' | 'good' | 'warn';
  image_url: string | null;
  starts_at: string | null;
  /** A path on the web, which the phone apps open too. */
  href: string | null;
  action_label: string | null;
  actions: ChatItemAction[];
  /** The sender's own words about the business or person they recommend. */
  words?: string | null;
  /** "You had a finished job with them", "Maria had a finished job with them": only when the server found one. */
  job_line?: string | null;
  /** Only from `getMine` in a one-to-one chat. */
  they_can_see?: boolean;
  /** Only from `getMine`: the heading it goes under, "Plans". */
  group?: string;
}

export interface ChatAskField { key: string; kind: 'text' | 'time' | 'home' | 'plan'; label: string; placeholder?: string; max?: number; optional?: boolean }
export interface ChatAskKind { type: string; label: string; icon: string; fields: ChatAskField[];
  /** What happens when it is sent, when its fields don't say it, and what its button says. */
  about?: string | null; submit?: string }

export interface ChatItemMenu {
  can_share: boolean;
  /** Why not, to show in place of what can be sent. */
  reason: string | null;
  send: { kind: string; label: string; icon: string }[];
  ask: ChatAskKind[];
}

const as = (asBusinessUserId?: string) => (asBusinessUserId ? { as_business_user_id: asBusinessUserId } : {});

export const getMenu = (roomId: string, asBusinessUserId?: string) =>
  get<ChatItemMenu>('/api/chat/items/menu', { room_id: roomId, ...as(asBusinessUserId) });

export const getMine = (params: { roomId?: string; kind?: string; q?: string; asBusinessUserId?: string; toInvite?: boolean }) =>
  get<{ cards: ChatItemCard[] }>('/api/chat/items/mine', {
    ...(params.roomId ? { room_id: params.roomId } : {}), ...(params.kind ? { kind: params.kind } : {}), ...(params.q ? { q: params.q } : {}), ...(params.toInvite ? { for: 'invite' } : {}),
    ...as(params.asBusinessUserId),
  });

export const getHomes = () => get<{ homes: { id: string; name: string; address: string }[] }>('/api/chat/items/homes');

/** The finished job a screen is about, by what it has: the server checks that it was this person's, with this business or person. */
export interface RecommendJob { kind: 'task' | 'booking' | 'invoice'; id: string }

/**
 * `recommend`: what the sender may say with a business, booking page or person, sent as `metadata.item = { kind, id, words?,
 * had_job?, job? }`. Null or left out: nothing. `job`: without it, any finished job between the two counts.
 */
export const checkItem = (ref: { kind: string; id: string }, to: { roomId?: string; userIds?: string[] }, job?: RecommendJob) =>
  post<{ card: ChatItemCard; cannot_see: { id: string; name: string }[]; recommend?: { words_max: number; had_job: boolean } | null }>(
    '/api/chat/items/check', { ...ref, room_id: to.roomId, user_ids: to.userIds, ...(job ? { job } : {}) });

export const getCards = (messageIds: string[]) =>
  post<{ cards: Record<string, ChatItemCard> }>('/api/chat/items/cards', { message_ids: messageIds });

export const act = (messageId: string, action: string, input?: Record<string, unknown>) =>
  post<{ card: ChatItemCard | null }>('/api/chat/items/act', { message_id: messageId, action, input });

/** A time two people agreed on in their chat, for "Make it a plan". */
export interface AgreedTime {
  id: string; title: string; starts_at: string; time_zone: string | null; with: { id: string; name: string };
  /** The plan one of the two already made of it, and whether this person can open it (the other, once invited). */
  plan_id: string | null; can_open?: boolean;
}
export const getAgreedTime = async (messageId: string) =>
  (await get<{ agreed: AgreedTime }>(`/api/chat/items/agreed/${encodeURIComponent(messageId)}`)).agreed;
/** The plan that came of it: from then on the card in the chat opens it, for both. */
export const setAgreedPlan = async (messageId: string, planId: string) =>
  (await post<{ agreed: AgreedTime }>(`/api/chat/items/agreed/${encodeURIComponent(messageId)}/plan`, { plan_id: planId })).agreed;
