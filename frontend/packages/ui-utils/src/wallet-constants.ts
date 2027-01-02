// ============================================================
// WALLET / TRANSACTION CONSTANTS
// Display config for wallet transaction types
// ============================================================

export interface WalletTxTypeStyle {
  label: string;
  iconName: string;  // Lucide icon name
  color: string;     // Tailwind classes for icon container
}

export const WALLET_TX_TYPE_CONFIG: Record<string, WalletTxTypeStyle> = {
  deposit:          { label: 'Deposit',           iconName: 'ArrowDown',  color: 'text-emerald-600 bg-emerald-100' },
  withdrawal:       { label: 'Withdrawal',        iconName: 'ArrowUp',    color: 'text-blue-600 bg-blue-100' },
  gig_income:       { label: 'Task Income',       iconName: 'Wallet',     color: 'text-emerald-600 bg-emerald-100' },
  gig_payment:      { label: 'Task Payment',      iconName: 'Wallet',     color: 'text-red-600 bg-red-100' },
  tip_income:       { label: 'Tip Received',      iconName: 'Star',       color: 'text-yellow-600 bg-yellow-100' },
  tip_sent:         { label: 'Tip Sent',           iconName: 'Star',       color: 'text-yellow-600 bg-yellow-100' },
  refund:           { label: 'Refund',             iconName: 'Undo2',      color: 'text-emerald-600 bg-emerald-100' },
  adjustment:       { label: 'Adjustment',         iconName: 'Settings',   color: 'text-gray-600 bg-gray-100' },
  transfer_in:      { label: 'Transfer In',        iconName: 'ArrowDown',  color: 'text-emerald-600 bg-emerald-100' },
  transfer_out:     { label: 'Transfer Out',       iconName: 'ArrowUp',    color: 'text-blue-600 bg-blue-100' },
  cancellation_fee: { label: 'Cancellation Fee',   iconName: 'X',          color: 'text-red-600 bg-red-100' },
};

/** An income (`gig_income`) by what was sold, its `origin`. Ask uses the same words (backend/services/ai/readToolsWallet.js). */
const WALLET_INCOME_LABELS: Record<string, string> = {
  task: 'Task Income',
  tip: 'Tip Received',
  invoice: 'Invoice Income',
  pay_link: 'Invoice Income',
  invoice_tip: 'Invoice Income',
  booking: 'Booking Income',
  booking_deposit: 'Booking Income',
  booking_tip: 'Booking Income',
  package: 'Package Income',
  plan_spot: 'Plan Income',
  plan_bill: 'Plan Income',
  plan_tip: 'Plan Income',
  catalog_order: 'Shop Order Income',
  catalog_item: 'Shop Order Income',
  gift_card: 'Gift Card Income',
  marketplace_order: 'Marketplace Sale',
  dispatch: 'Request Income',
  cancellation_fee: 'Cancellation Fee',
  donation: 'Donation',
  gift: 'Gift',
};

/** What a wallet entry is called in the history. */
export function walletTxLabel(tx: { type: string; origin?: string | null; description?: string | null; payment_id?: string | null }): string {
  // A resident's reward for a verified read of local mail (Wave E, Tier E3) is its own kind of earning.
  if (tx.type === 'earn_ad_income') return 'Local mail reward';
  if (tx.type === 'gig_income') {
    // With no payment left to tell by, it keeps the name it always had.
    if (tx.origin) return WALLET_INCOME_LABELS[tx.origin] || (tx.payment_id ? 'Income' : WALLET_INCOME_LABELS.task);
    // A server older than `origin`: an invoice is known by its description.
    if (tx.description?.startsWith('Invoice')) return 'Invoice Income';
  }
  return (WALLET_TX_TYPE_CONFIG[tx.type] || WALLET_TX_TYPE_CONFIG.adjustment).label;
}
