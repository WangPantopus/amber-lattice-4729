// ============================================================
// PAYMENT ENDPOINTS
// Stripe Connect, payments, payouts, balance
// ============================================================

import { get, post, put, del } from '../client';
import type { StripeAccount, Payment, PaymentStateInfo, ApiResponse } from '@pantopus/types';

/**
 * Connect Stripe account (onboarding).
 * Creates the Connect account if needed, then returns the onboarding link.
 */
export async function connectStripeAccount(): Promise<{ 
  accountLink: string;
  accountId: string;
}> {
  // Step 1: Create the Connect Express account (no-op if already exists)
  let accountId = '';
  try {
    const createResult = await post<{
      account?: unknown;
      stripeAccountId?: string;
      message?: string;
      error?: string;
    }>('/api/payments/connect/account', {});
    accountId = createResult.stripeAccountId || '';
  } catch (err: unknown) {
    // 400 = "already exists" → that's fine, continue to onboarding
    // Anything else (500, network) → rethrow
    const statusCode = (err as any)?.statusCode;
    if (statusCode !== 400) {
      throw err;
    }
  }

  // Step 2: Get the onboarding link
  const linkResult = await post<{ onboardingUrl: string; expiresAt: string }>(
    '/api/payments/connect/onboarding',
    {}
  );

  return {
    accountLink: linkResult.onboardingUrl,
    accountId,
  };
}

/**
 * Get Stripe account status. `payout_setup`: how one that can't be paid stands, in the words of the wallet.
 */
export async function getStripeAccount(): Promise<{ 
  account: StripeAccount;
  payout_setup?: PayoutSetup | null;
}> {
  return get<{ account: StripeAccount; payout_setup?: PayoutSetup | null }>('/api/payments/connect/account');
}

/**
 * Where somebody's bank account stands, for what they earn with tasks: the sentence, the line under it and the button, as every app
 * shows them. `action`: `setup` opens Stripe's page (openPayoutSetup), `support` is a refusal by Stripe, or an account that was disconnected. Null once they can be paid.
 */
export interface PayoutSetup {
  state: 'start' | 'unfinished' | 'more_needed' | 'checking' | 'refused' | 'disconnected';
  title: string;
  line: string;
  button: string | null;
  action: 'setup' | 'support' | null;
  amount_cents: number | null;
}

/** Stripe's page for the bank account. With `gigId` it leads back to that task, else to the wallet. */
export async function openPayoutSetup(gigId?: string): Promise<{ url: string; expires_at: number | null }> {
  return post('/api/payments/payout-setup', gigId ? { gig_id: gigId } : {});
}

/** Back from Stripe: how things stand now, asked of Stripe itself. */
export async function readPayoutSetup(gigId?: string): Promise<{ ready: boolean; payout_setup: PayoutSetup | null }> {
  return get('/api/payments/payout-setup', gigId ? { gig_id: gigId } : undefined);
}

/**
 * Refresh Stripe account link (if expired or continuing onboarding)
 */
export async function refreshStripeAccountLink(): Promise<{ 
  accountLink: string;
}> {
  const result = await post<{ onboardingUrl: string; expiresAt: string }>(
    '/api/payments/connect/onboarding',
    {}
  );
  return { accountLink: result.onboardingUrl };
}

/**
 * Create payment intent for a gig
 */
export async function createPaymentIntent(data: {
  gig_id: string;
  amount: number;
  currency?: string;
  payment_type?: 'gig_payment' | 'deposit';
  description?: string;
}): Promise<{ 
  clientSecret: string;
  paymentIntentId: string;
}> {
  return post<{ 
    clientSecret: string; 
    paymentIntentId: string;
  }>('/api/payments/intent', data);
}
/** What Stripe's own form needs. `amount`: in cents, as the server has it. */
export interface CardSheet { clientSecret: string; publishableKey: string | null; paymentIntentId: string; amount: number }
/** The buyer's card for an offer that was accepted. The server owns the amount and who is paid; the same offer never has two. */
export async function beginListingPayment(listingId: string, offerId: string): Promise<CardSheet> {
  return post<CardSheet>('/api/payments/intent', { listingId, offerId });
}

/** @deprecated Use wallet.getWallet() instead — same endpoint, canonical location. */
export async function getBalance(): Promise<{
  wallet: {
    id: string;
    balance: number;
    currency: string;
    frozen: boolean;
    lifetime_withdrawals: number;
    lifetime_received: number;
  };
}> {
  return get<{
    wallet: {
      id: string;
      balance: number;
      currency: string;
      frozen: boolean;
      lifetime_withdrawals: number;
      lifetime_received: number;
    };
  }>('/api/wallet');
}

/** @deprecated Use wallet.withdraw() instead. This function duplicates wallet.ts:withdraw(). */
export async function requestPayout(amount: number, idempotencyKey?: string): Promise<{
  success: boolean;
  transaction: any;
  message: string;
}> {
  return post<{
    success: boolean;
    transaction: any;
    message: string;
  }>('/api/wallet/withdraw', { amount, idempotencyKey });
}

/**
 * Get payment history
 */
export async function getPaymentHistory(filters?: {
  type?: 'sent' | 'received' | 'all';
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<{ 
  payments: Payment[];
  total: number;
}> {
  return get<{ 
    payments: Payment[]; 
    total: number;
  }>('/api/payments', filters);
}

/**
 * Get combined payments + payouts history.
 */
export async function getTransactionHistory(filters?: {
  limit?: number;
  offset?: number;
}): Promise<{
  transactions: Array<Record<string, any>>;
  total: number;
  limit: number;
  offset: number;
}> {
  return get<{
    transactions: Array<Record<string, any>>;
    total: number;
    limit: number;
    offset: number;
  }>('/api/payments/history', filters);
}

/**
 * Get a specific payment
 */
export async function getPayment(paymentId: string): Promise<{ 
  payment: Payment;
}> {
  return get<{ payment: Payment }>(`/api/payments/${paymentId}`);
}

export type PaymentRefundReason = 'duplicate' | 'fraudulent' | 'requested_by_customer' | 'work_not_completed' | 'other';
export type PaymentRefundStatus = 'pending' | 'requires_action' | 'succeeded' | 'failed' | 'canceled';

export interface PaymentRefundRequest {
  requestId: string;
  paymentId: string;
  operation: 'refund' | 'release';
  amountCents: number;
  currency: string;
  status: PaymentRefundStatus;
  providerRefundId: string | null;
  canRetry: boolean;
  reversalStatus: string | null;
  requestedAmountCents: number | null;
  reason: PaymentRefundReason;
  description: string | null;
}

export interface PaymentRefundReceipt {
  stripe_refund_id: string;
  payment_id: string;
  amount: number;
  currency: string;
  refund_status: PaymentRefundStatus;
  refund_succeeded_at: string | null;
}

export type RefundPaymentSummary = Pick<Payment,
  'id' | 'payment_status' | 'amount_total' | 'refunded_amount' | 'currency' | 'captured_at'
  | 'payee_release_status' | 'release_note' | 'support_asks' | 'problem_asks' | 'wallet_settlement' | 'gig_fee'>;

export interface PaymentRefundHistory {
  requests: PaymentRefundRequest[];
  refunds: PaymentRefundReceipt[];
  payment: RefundPaymentSummary;
  /** What became of a refund that the payer's bank sent back. */
  refund_note?: string | null;
}

export interface PaymentRefundResult {
  success: boolean;
  refundRequest: PaymentRefundRequest;
  refund: PaymentRefundReceipt | null;
  payment: RefundPaymentSummary;
}

/** Read current payer/admin receipts without starting a provider operation. */
export async function getPaymentRefunds(paymentId: string): Promise<PaymentRefundHistory> {
  return get<PaymentRefundHistory>(`/api/payments/${paymentId}/refunds`);
}

/** Keep requestId and original terms unchanged after any uncertain result. */
export async function refundPayment(
  paymentId: string,
  reason: string,
  amount?: number,
  options?: { requestId: string; description?: string },
): Promise<PaymentRefundResult> {
  return post<PaymentRefundResult>(`/api/payments/${paymentId}/refund`, { reason, amount, ...options });
}

/**
 * Add payment method
 */
export async function addPaymentMethod(data: {
  paymentMethodId: string; // From Stripe Elements (pm_xxx)
}): Promise<ApiResponse> {
  return post<ApiResponse>('/api/payments/methods', data);
}

/**
 * Get saved payment methods
 */
export async function getPaymentMethods(): Promise<{ 
  paymentMethods: Array<{
    id: string;
    type: string;
    last4: string;
    brand?: string;
    exp_month?: number;
    exp_year?: number;
    is_default: boolean;
  }>;
}> {
  return get<{ paymentMethods: any[] }>('/api/payments/methods');
}

/**
 * Delete payment method
 */
export async function deletePaymentMethod(paymentMethodId: string): Promise<ApiResponse> {
  return del<ApiResponse>(`/api/payments/methods/${paymentMethodId}`);
}

/**
 * Set default payment method
 */
export async function setDefaultPaymentMethod(paymentMethodId: string): Promise<ApiResponse> {
  return put<ApiResponse>(`/api/payments/methods/${paymentMethodId}/default`);
}

// ============================================================
// GIG PAYMENT LIFECYCLE ENDPOINTS
// ============================================================

/**
 * Get the payment record associated with a gig.
 */
export async function getPaymentForGig(gigId: string): Promise<{
  payment: Payment | null;
  stateInfo: PaymentStateInfo | null;
}> {
  return get<{ payment: Payment | null; stateInfo: PaymentStateInfo | null }>(
    `/api/gigs/${gigId}/payment`
  );
}

/**
 * Complete the SetupIntent flow (card saved for future gig).
 * Called after frontend confirms the SetupIntent.
 */
export async function completePaymentSetup(gigId: string): Promise<{
  success: boolean;
  payment: Payment;
}> {
  return post<{ success: boolean; payment: Payment }>(
    `/api/gigs/${gigId}/complete-payment-setup`
  );
}

/** Exact displayed terms required before resuming an assigned payment. */
export interface AssignedAuthorizationTerms {
  expectedActorId: string;
  expectedSessionScope: string;
  expectedPaymentId: string;
  expectedPayerId: string;
  expectedAmountCents: number;
  expectedPayeeId: string;
  currency: 'usd';
}

export interface AssignedAuthorizationProgress {
  gigId: string;
  actorId: string;
  sessionScope: string;
  paymentId: string;
  payerId: string;
  payeeId: string;
  authorizationAttemptId: string;
  paymentIntentId: string | null;
  amountCents: number;
  currency: 'usd';
  paymentStatus: string;
  providerStatus: string | null;
  authorizationReady: boolean;
  alreadyAuthorized: boolean;
  cancellationPending: boolean;
  authorizationAvailableAt: string | null;
  recoveryState: 'ready' | 'action_required' | 'pending' | 'needs_review';
  canRetry: boolean;
  /** The hold stands and ends soon: it can be renewed. */
  canRenew?: boolean;
  /** The last day of the hold that stands now, in words, while a renewal is under way. */
  holdUntil?: string | null;
  clientSecret?: string;
}

/** Resume the exact assigned authorization without replacing an active intent. */
export async function retryAuthorization(
  gigId: string, terms: AssignedAuthorizationTerms,
): Promise<AssignedAuthorizationProgress> {
  return post(`/api/gigs/${gigId}/retry-authorization`, terms);
}

export async function continueAuthorization(
  gigId: string, terms: AssignedAuthorizationTerms & { renew?: boolean },
): Promise<AssignedAuthorizationProgress> {
  return post(`/api/gigs/${gigId}/continue-authorization`, terms);
}

/**
 * Read provider state and reconcile its exact receipt; never creates an intent. With `renewal`, about the renewal of a
 * standing hold that this page started (its authorizationAttemptId).
 */
export async function refreshPaymentStatus(gigId: string, renewal?: string): Promise<AssignedAuthorizationProgress> {
  return post(`/api/gigs/${gigId}/refresh-payment-status`, ...(renewal ? [{ renewal }] : []));
}

export interface GigTipTerms {
  gigId: string;
  payerId: string;
  payeeId: string | null;
  ownerConfirmedAt: string | null;
}
export interface GigTipPreview {
  actorId: string;
  sessionScope: string;
  terms: GigTipTerms;
  eligible: boolean;
  unavailableReason: string | null;
  activeRequestId: string | null;
  legacyPaymentId: string | null;
  minimumAmountCents: number;
  maximumAmountCents: number;
  remainingTipSlots: number;
}
export interface GigTipRequest {
  /** Existing historical payment; check/cancel only, never new checkout. */
  source?: 'legacy';
  requestId: string;
  paymentId: string;
  gigId: string;
  payerId: string;
  payeeId: string;
  amountCents: number;
  currency: 'usd';
  terms: GigTipTerms;
  paymentMethodId: string | null;
}
export interface GigTipReceipt {
  requestId: string;
  paymentId: string;
  gigId: string;
  payerId: string;
  payeeId: string;
  amountCents: number;
  currency: 'usd';
  status: 'succeeded' | 'canceled';
  paymentIntentId: string | null;
  chargeId: string | null;
  amountChargedCents: number;
}
export interface GigTipCheckout {
  paymentIntentId: string;
  clientSecret: string;
  customer: string;
  ephemeralKey: string | null;
  publishableKey: string | null;
}
export interface GigTipProgress {
  actorId: string;
  sessionScope: string;
  request: GigTipRequest;
  status: 'pending' | 'requires_action' | 'needs_review' | 'succeeded' | 'canceled';
  paymentStatus: string;
  providerStatus: string | null;
  paymentIntentId: string | null;
  canRetry: boolean;
  canCancel: boolean;
  receipt: GigTipReceipt | null;
  checkout?: GigTipCheckout;
}
export interface GigTipCommand {
  requestId: string;
  gigId: string;
  amount: number;
  paymentMethodId: string | null;
  expectedActorId: string;
  expectedSessionScope: string;
  expectedTerms: GigTipTerms;
  mode: 'resume' | 'check' | 'cancel';
}

/** Current local eligibility and opening actor/session; no provider operation. */
export async function getTipPreview(gigId: string): Promise<GigTipPreview> {
  return get('/api/payments/tip-preview', { gigId });
}
/** Local original only. Absence never permits a replacement UUID. */
export async function getTipRequest(requestId: string): Promise<GigTipProgress> {
  return get(`/api/payments/tip-requests/${encodeURIComponent(requestId)}`);
}
/** Explicit same-ID resume/check/cancel; only a matching terminal receipt confirms the result. */
export async function createTip(command: GigTipCommand): Promise<GigTipProgress> {
  return post('/api/payments/tip', command);
}

/**
 * Refresh/reconcile a tip payment status with Stripe.
 * Used after mobile PaymentSheet succeeds so wallet/history reflect the tip
 * even if webhook delivery is delayed.
 */
export async function refreshTipPaymentStatus(paymentId: string): Promise<{
  paymentStatus: string;
  previousPaymentStatus: string;
  changed: boolean;
  stripeStatus?: string | null;
}> {
  return post<{
    paymentStatus: string;
    previousPaymentStatus: string;
    changed: boolean;
    stripeStatus?: string | null;
  }>(`/api/payments/tip/${paymentId}/refresh-status`);
}

/**
 * Get user's earnings summary
 */
export async function getEarnings(): Promise<{ earnings: any }> {
  return get<{ earnings: any }>('/api/payments/earnings');
}

/**
 * Get user's spending summary
 */
export async function getSpending(): Promise<{ spending: any }> {
  return get<{ spending: any }>('/api/payments/spending');
}

/**
 * Open Stripe Express dashboard
 */
export async function connectStripeDashboard(): Promise<{ dashboardUrl: string }> {
  return post<{ dashboardUrl: string }>('/api/payments/connect/dashboard');
}

/**
 * Get params for Stripe mobile PaymentSheet.
 */
export async function getPaymentSheetParams(gigId: string): Promise<{
  paymentIntent: string;
  ephemeralKey: string;
  customer: string;
  isSetupIntent: boolean;
  publishableKey: string;
}> {
  return post<{
    paymentIntent: string;
    ephemeralKey: string;
    customer: string;
    isSetupIntent: boolean;
    publishableKey: string;
  }>('/api/payments/payment-sheet-params', { gigId });
}

/**
 * Get params for Stripe mobile PaymentSheet in setup mode (add card).
 */
export async function getAddCardSheetParams(): Promise<{
  setupIntent: string;
  ephemeralKey: string;
  customer: string;
  publishableKey: string;
}> {
  return post<{
    setupIntent: string;
    ephemeralKey: string;
    customer: string;
    publishableKey: string;
  }>('/api/payments/payment-sheet-add-card');
}
