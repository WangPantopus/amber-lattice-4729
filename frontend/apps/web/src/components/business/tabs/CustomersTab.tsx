'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import type { businessMoney } from '@pantopus/api';
import CustomersView, { type CustomerActions } from '@/components/business/money/CustomersView';
import PaymentPanel from '@/components/business/money/PaymentPanel';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { invoiceFromChatHref } from '@/components/business/money/invoiceFromChat';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

export interface CustomerAccess {
  isOwner: boolean;
  role_base?: string | null;
  can: (permission: string) => boolean;
  /** Wave F (business_insights_v2) is on here: the team's tags and private note exist. */
  notesOn?: boolean;
}

/** Message, Send Quote and a quote's conversation, for the roles that may do them (the server checks each again). */
export function useCustomerActions(businessId: string, access: CustomerAccess): CustomerActions {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const openChat = useCallback(async (customer: businessMoney.Customer, compose?: 'quote') => {
    if (opening) return;
    setOpening(true);
    try {
      const { roomId } = await api.chat.createDirectChat(customer.user_id, { asBusinessUserId: businessId });
      router.push(`/app/businesses/${businessId}/chat/${roomId}${compose ? `?compose=${compose}` : ''}`);
    } catch (e) {
      toast.error(apiError(e).message || 'Couldn’t open the conversation. Please try again.');
    } finally {
      setOpening(false);
    }
  }, [businessId, opening, router]);
  const canReply = access.can('inbox.reply');
  return {
    onMessage: canReply ? (c) => void openChat(c) : undefined,
    onQuote: canReply && access.can('quotes.manage') ? (c) => void openChat(c, 'quote') : undefined,
    onOpenChat: canReply ? (roomId) => router.push(`/app/businesses/${businessId}/chat/${roomId}`) : undefined,
  };
}

/** Tags and the private note: insights.view, and inbox.reply or an owner or admin (spec §4.2.4). */
export function canEditCustomerMeta(access: CustomerAccess): boolean {
  return access.notesOn === true && access.can('insights.view')
    && (access.isOwner || access.role_base === 'admin' || access.can('inbox.reply'));
}

/**
 * Customers (Wave F §5.1): the people the business knows, straight from the workspace, for anyone with insights.view.
 * The same list Money's Customers section shows; dollar figures only with finance.view.
 */
export default function CustomersTab({ businessId, access }: { businessId: string; access: CustomerAccess }) {
  const router = useRouter();
  const finance = access.can('finance.view');
  const hub = useMoneyHub(businessId, finance);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const actions = useCustomerActions(businessId, access);
  const canInvoice = access.can('finance.manage');

  return (
    <>
      <CustomersView
        businessId={businessId}
        showMoney={finance}
        notesOn={access.notesOn === true}
        canEditMeta={canEditCustomerMeta(access)}
        actions={actions}
        onOpenPayment={finance && hub.data ? setPaymentId : undefined}
        onInvoice={canInvoice ? (c) => {
          router.push(invoiceFromChatHref(businessId, { id: c.user_id, name: c.first_name }, businessTabHref(businessId, 'customers')));
        } : undefined}
      />
      {finance && hub.data && (
        <PaymentPanel businessId={businessId} paymentId={paymentId}
          canRefund={hub.data.can_manage && hub.data.switches.invoice_refunds} onClose={() => setPaymentId(null)} />
      )}
    </>
  );
}
