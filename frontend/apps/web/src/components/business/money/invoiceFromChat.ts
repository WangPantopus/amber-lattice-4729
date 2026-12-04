import type { InvoiceRecipient } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';

/**
 * "Send invoice" from a business's conversation with a customer (money loop, step 1): the business's send form opens
 * with that person chosen, and closing or sending it goes back to the conversation. The person's name and picture ride
 * in this tab's session storage, not in the address; the address carries only their id and where to go back to. The
 * server checks the person again when the invoice is sent.
 */
const KEY = 'pantopus:invoice-from-chat';

export interface ChatInvoicePerson {
  id: string;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
}

export function invoiceFromChatHref(businessId: string, person: ChatInvoicePerson, back: string): string {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ businessId, ...person }));
  } catch { /* private mode: the form looks the person up instead */ }
  const params = new URLSearchParams({ section: 'invoices', invoice_to: person.id, back });
  return `${businessTabHref(businessId, 'money')}&${params.toString()}`;
}

/** The person the conversation chose, if this tab still has them. */
export function takeChatInvoicePerson(businessId: string, personId: string): InvoiceRecipient | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null') as (ChatInvoicePerson & { businessId?: string }) | null;
    if (!kept || kept.businessId !== businessId || kept.id !== personId) return null;
    return { id: kept.id, name: kept.name, username: kept.username || '', profile_picture_url: kept.avatarUrl || null, relation: 'messaged' };
  } catch {
    return null;
  }
}
