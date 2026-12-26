import apiClient, { get, post } from '../client';

/**
 * "Tax appeal" (backend/services/taxAppeal.js): one page of cards in the server's own words, drawn as they come and in the order
 * they come. An action of a kind this app doesn't know is left out.
 */
export type TaxAppealActionKind = 'link' | 'open' | 'add_home' | 'confirm_owner' | 'claim_status' | 'remind' | 'own_date' | 'buy' | 'download';

export interface TaxAppealAction {
  id: string;
  kind: TaxAppealActionKind | (string & {});
  label: string;
  style: 'primary' | 'plain';
  url?: string;
  /** `open`: money (Place's Money signals) or home_record. */
  screen?: string;
  home_id?: string;
  /** `remind`: the day, with what the calendar entry says. */
  date?: string;
  title?: string;
  detail?: string;
  /** `own_date`: the first and last day it may be. */
  min?: string;
  max?: string;
  price?: { amount_cents: number; currency: string; label: string };
  /** `download`: which year's packet. */
  value_year?: number;
  file_name?: string;
}

export interface TaxAppealCard {
  id: string;
  title: string;
  chip: { tone: 'warning' | 'neutral' | 'success'; text: string } | null;
  lead: string | null;
  rows: { id: string; label: string; value: string }[];
  /** What is in it, a dot each. */
  points: string[];
  /** What to do, numbered. */
  steps: string[];
  notes: string[];
  source: string | null;
  actions: TaxAppealAction[];
}

export interface TaxAppealPage {
  title: string;
  /** Null once the page has an answer of its own. */
  tagline: string | null;
  home: { id: string; address: string } | null;
  homes: { id: string; name: string }[];
  cards: TaxAppealCard[];
  note: string;
}

/** The page for one of the person's homes; their default one without `homeId`. `noticeDate`: the date on their own notice. */
export async function getTaxAppeal({ homeId, noticeDate }: { homeId?: string | null; noticeDate?: string | null } = {}) {
  return get<TaxAppealPage>('/api/tax-appeal', { ...(homeId ? { home_id: homeId } : {}), ...(noticeDate ? { notice_date: noticeDate } : {}) });
}

/** Stripe's payment page for the packet; `requestId` makes a double click one payment page. */
export async function startPacketCheckout(homeId: string, requestId: string, noticeDate?: string | null) {
  return post<{ url: string; reference?: string }>(`/api/homes/${homeId}/appeal-packet/checkout`, { request_id: requestId, ...(noticeDate ? { notice_date: noticeDate } : {}) });
}

/** Back from the payment page: the server records the purchase once Stripe says it was paid. `duplicate`: they had it, and this payment was given back. */
export async function confirmPacketPurchase(homeId: string, reference: string) {
  return post<{ duplicate?: boolean }>(`/api/homes/${homeId}/appeal-packet/confirm`, { reference });
}

/** The packet itself, a PDF, for the person who bought it. */
export async function downloadPacket(homeId: string, valueYear?: number): Promise<Blob> {
  const response = await apiClient.get<Blob>(`/api/homes/${homeId}/appeal-packet/pdf`, { responseType: 'blob', params: valueYear === undefined ? {} : { value_year: valueYear } });
  return response.data;
}
