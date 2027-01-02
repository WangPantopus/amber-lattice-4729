'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { businessMoney, InvoiceRecipient } from '@pantopus/api';
import InvoicesTab from './InvoicesTab';
import PaymentsTab, { PayoutHelpForTeam } from './PaymentsTab';
import MoneyOverview from '@/components/business/money/MoneyOverview';
import StatementView from '@/components/business/money/StatementView';
import CustomersView from '@/components/business/money/CustomersView';
import PaymentPanel from '@/components/business/money/PaymentPanel';
import CounterQrPanel from '@/components/business/money/CounterQrPanel';
import InvoiceForm, { type InvoiceStart } from '@/components/business/money/InvoiceForm';
import { LINK_FOR_BOOKING } from '@/components/business/money/payLinkForBooking';
import { useChosenInSight } from '@/hooks/useChosenInSight';
import { canEditCustomerMeta, useCustomerActions, type CustomerAccess } from './CustomersTab';

export type MoneySection = 'overview' | 'invoices' | 'statement' | 'customers' | 'payouts';

/**
 * The business's Money (Wave A, spec 8A): one place for its overview, invoices and payment links, statement, customers
 * and payouts, shown while any of its money switches is on (otherwise the workspace keeps today's Invoices and Payments
 * tabs). Sections a role or a switch doesn't allow are not drawn; the server checks every call again.
 */
export default function MoneyTab({ businessId, businessName, hub, isOwner, chatInvoice = null, customerAccess }: {
  businessId: string;
  businessName: string;
  hub: businessMoney.MoneyHub;
  isOwner: boolean;
  /** The member's role, for the Customers section's Message, Send Quote and team notes (Wave F). */
  customerAccess?: CustomerAccess;
  /** "Send invoice" from a conversation with a customer: Invoices opens its form with that person. */
  chatInvoice?: { personId: string; back: string | null } | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sections: { key: MoneySection; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'invoices', label: hub.switches.pay_links ? 'Invoices & links' : 'Invoices' },
    ...(hub.switches.statement ? [{ key: 'statement' as const, label: 'Statement' }] : []),
    ...(hub.switches.statement && hub.can_see_customers ? [{ key: 'customers' as const, label: 'Customers' }] : []),
    ...(isOwner ? [{ key: 'payouts' as const, label: 'Payouts' }] : []),
  ];
  const requested = searchParams.get('section') as MoneySection | null;
  const section = sections.some((s) => s.key === requested) ? (requested as MoneySection) : 'overview';
  const go = (key: MoneySection) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', 'money');
    params.delete('payment');
    if (key === 'overview') params.delete('section'); else params.set('section', key);
    router.push(`${window.location.pathname}?${params.toString()}`);
  };
  const strip = useChosenInSight<HTMLElement>(section);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  // A link to one payment (`&payment=`, from Home's list) opens it over this page.
  const linked = searchParams.get('payment');
  useEffect(() => { if (linked) setPaymentId(linked); }, [linked]);
  const closePayment = () => {
    setPaymentId(null);
    if (!linked) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete('payment');
    router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
  };
  const [counterOpen, setCounterOpen] = useState(false);
  // Pay link and Send invoice from the overview: the same form the invoices list opens, over the page it was asked from.
  const [form, setForm] = useState<InvoiceStart | null>(null);
  const [preset, setPreset] = useState<InvoiceRecipient | null>(null);
  const [version, setVersion] = useState(0);
  const presetUsed = useCallback(() => setPreset(null), []);
  const canRefund = hub.can_manage && hub.switches.invoice_refunds;
  const noAccess: CustomerAccess = { isOwner, can: () => false };
  const customerActions = useCustomerActions(businessId, customerAccess || noAccess);
  const openPayment = hub.switches.invoice_refunds || hub.switches.statement ? setPaymentId : undefined;

  return (
    <div className="space-y-5">
      <nav ref={strip} aria-label="Money" className="flex gap-1 overflow-x-auto border-b border-app">
        {sections.map((s) => (
          <button key={s.key} type="button" onClick={() => go(s.key)} aria-current={section === s.key ? 'page' : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${section === s.key ? 'border-violet-600 text-violet-700' : 'border-transparent text-app-text-secondary hover:text-app-text'}`}>
            {s.label}
          </button>
        ))}
      </nav>
      {/* The notice about a refused payout names Payouts, which only the owner has. */}
      {requested === 'payouts' && !isOwner && <PayoutHelpForTeam />}
      {section === 'overview' && (
        <MoneyOverview key={version} businessId={businessId} hub={hub} onOpenPayment={setPaymentId} onCounterQr={() => setCounterOpen(true)}
          onPayLink={() => setForm({ mode: 'link' })} onSendInvoice={() => setForm({ mode: 'named' })} />
      )}
      {section === 'invoices' && (
        <InvoicesTab key={version} businessId={businessId} canManage={hub.can_manage} hub={hub} onOpenPayment={openPayment}
          presetRecipient={preset} onPresetUsed={presetUsed} chatInvoice={chatInvoice} linkForBooking={searchParams.get(LINK_FOR_BOOKING)}
          onSetUpPayouts={isOwner ? () => go('payouts') : undefined} />
      )}
      {section === 'statement' && <StatementView key={version} businessId={businessId} />}
      {section === 'customers' && (
        <CustomersView businessId={businessId} onOpenPayment={setPaymentId}
          actions={customerAccess?.notesOn ? customerActions : undefined}
          notesOn={customerAccess?.notesOn === true}
          canEditMeta={customerAccess ? canEditCustomerMeta(customerAccess) : false}
          onInvoice={hub.can_manage ? (c) => {
            setPreset({ id: c.user_id, name: c.first_name, username: '', profile_picture_url: null, relation: 'customer' });
            go('invoices');
          } : undefined} />
      )}
      {section === 'payouts' && <PaymentsTab businessId={businessId} />}
      <PaymentPanel businessId={businessId} paymentId={paymentId} canRefund={canRefund} onClose={closePayment}
        onChanged={() => setVersion((v) => v + 1)} />
      <CounterQrPanel businessId={businessId} businessName={businessName} open={counterOpen} canManage={hub.can_manage} onClose={() => setCounterOpen(false)}
        onPayLink={hub.can_manage && hub.switches.pay_links ? () => { setCounterOpen(false); setForm({ mode: 'link' }); } : undefined}
        payoutsReady={hub.payouts_ready} onSetUpPayouts={isOwner ? () => { setCounterOpen(false); go('payouts'); } : undefined} />
      <InvoiceForm start={form} businessId={businessId} hub={hub} onClose={() => setForm(null)} onMade={() => setVersion((v) => v + 1)}
        onSetUpPayouts={isOwner ? () => { setForm(null); go('payouts'); } : undefined} />
    </div>
  );
}
