// ============================================================
// JOB: Process Pending Transfers (Escrow Release)
// Runs hourly at :15. For payments in captured_hold state where
// the cooling-off period has ended, credits the provider's
// Pantopus wallet.
//
// Key decisions:
// - Idempotency keys prevent double-transfers on overlap/retry
// - Payee payout-enabled check skips providers not onboarded
// - Disputed/refund-flagged payments are excluded
// - balance_insufficient errors trigger admin alert
//
// Recovery: Stranded payments in transfer_scheduled or
// transfer_pending (older than 10 min) are recovered at the
// start of each run by checking whether the wallet was already
// credited.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const walletService = require('../services/walletService');
const stripeService = require('../stripe/stripeService');
const walletSettlement = require('../services/walletSettlementService');
const { getBusinessPrimaryOwnerId, getBusinessPayoutAccount } = require('../utils/businessPermissions');
const { capturedFeeCents } = require('../stripe/gigPaymentProof');
const businessMoney = require('../services/businessMoney/shared');
const invoicePayments = require('../services/businessMoney/invoicePayments');
const businessRefunds = require('../services/businessMoney/refunds');
const orderPayments = require('../services/businessCommerce/orderPayments');
const { PAYMENT_STATES, transitionPaymentStatus } = require('../stripe/paymentStateMachine');
const { createNotification } = require('../services/notificationService');
const { paymentSubject } = require('../services/paymentSubject');
const { sendAlert, SEVERITY } = require('../services/alertingService');
const logger = require('../utils/logger');

/**
 * New income pays what the payee still owes for refunded or disputed payments first (founder decision 2026-10-09).
 * The release already committed; a failure here leaves the debt for the next income or withdrawal, which collect
 * again, so it never fails the release.
 */
async function collectDebtsAfterIncome(payeeId, paymentId) {
  try {
    return (await walletService.collectDebts(payeeId)).collected;
  } catch (err) {
    logger.warn('processPendingTransfers: debt collection after release failed', {
      paymentId, payeeId, error: err.message,
    });
    return 0;
  }
}

/**
 * A business's wallet only passes money on: what it can withdraw goes to the business's own payout account, where
 * Stripe holds the balance and pays out. Returns the cents sent (0 when nothing went: below the $1 minimum, an open
 * dispute or debt, or a refusal that the next run retries).
 */
async function sendBusinessWalletToPayoutAccount(businessId) {
  try {
    // Only into a payout account Stripe has enabled; until then the money waits (sendWaitingBusinessPayouts).
    const account = await getBusinessPayoutAccount(businessId);
    if (!account?.payouts_enabled) return 0;
    // All that walletService.withdraw keeps in the wallet: with any of it left out, it would refuse the whole payout, each hour.
    const [wallet, hold, owed, rewards, returns] = await Promise.all([
      walletService.getWallet(businessId),
      walletService.getDisputeHold(businessId),
      walletService.getOpenDebt(businessId),
      require('../services/campaignMoney/earn').rewardHold(businessId, { fresh: true }),
      require('../services/businessMoney/afterPayout').heldForReturns(businessId),
    ]);
    const amount = Number(wallet?.balance || 0) - hold.cents - owed - rewards.cents - returns.cents;
    if (amount < 100) return 0;
    // A transfer comes out of the platform's available balance at Stripe. While a payment's funds are still clearing
    // there the transfer is refused, and every refused try wrote a withdrawal and its reversal into the wallet's
    // history, each hour. So it waits until Stripe can send it; the next run looks again. An unread balance tries
    // as before.
    const available = await walletService.platformAvailableCents();
    if (available !== null && available !== undefined && available < amount) {
      logger.info('processPendingTransfers: business payout waits for funds to clear at Stripe', { businessId, amount, available });
      return 0;
    }
    await walletService.withdraw(businessId, amount);
    return amount;
  } catch (err) {
    logger.warn('processPendingTransfers: business payout not sent; next run retries', { businessId, error: err.message });
    return 0;
  }
}

// What a business was paid for, in its owner's payout notice.
function saleWords(payment) {
  if (payment.payment_type === 'plan_payment') return 'A plan payment';
  if (payment.payment_type === 'booking_payment') return 'A booking payment';
  if (payment.payment_type === 'package_payment') return 'A package payment';
  if (payment.sold_type === 'pay_link') return 'A pay-link payment';
  if (payment.sold_type === 'catalog_order') return 'A storefront order';
  if (payment.sold_type === 'gift_card') return 'A gift card sale';
  if (payment.sold_type === 'dispatch') return 'A request payment';
  if (payment.metadata?.type === 'listing_offer_checkout') return 'A Marketplace sale';
  if (payment.metadata?.way_in === 'crew_day') return 'A Crew Day payment';
  return 'An invoice payment';
}

/** Tells a business's primary owner that a payment reached the business's payout account (or is on its way). */
async function notifyBusinessPayout(payment, { amountFormatted, sent }) {
  const businessId = payment.payee_id;
  const ownerId = await getBusinessPrimaryOwnerId(businessId);
  if (!ownerId) return;
  const { data: business } = await supabaseAdmin.from('User').select('name').eq('id', businessId).maybeSingle();
  const name = business?.name || 'your business';
  const what = saleWords(payment);
  const { accountOf, isDisconnected } = require('../services/payoutSetup');
  const gone = !sent && isDisconnected(await accountOf(businessId));
  await createNotification({
    userId: ownerId,
    type: 'payout_sent',
    title: sent ? `${amountFormatted} sent to ${name}'s payout account` : gone ? `${amountFormatted} waits in ${name}'s wallet` : `${amountFormatted} on its way to ${name}`,
    body: gone ? `${what} cleared. The business's account at Stripe was disconnected, so the money waits safely in its wallet and nothing is on its way to its bank. Write to us, and we’ll look at it with you.` : sent
      ? `${what} reached the business's Stripe account. Its balance and payouts are in the Stripe dashboard.`
      : `${what} cleared. It goes to the business's Stripe account shortly.`,
    icon: '💰',
    link: `/app/businesses/${businessId}/dashboard?tab=money`,
    metadata: payment.payment_type === 'plan_payment'
      ? { plan_id: payment.metadata?.plan_id, payment_id: payment.id, business_id: businessId }
      : { invoice_id: payment.metadata?.invoice_id, booking_id: payment.booking_id || undefined, payment_id: payment.id, business_id: businessId },
  });
}

/** Business wallets still holding money for a payout account Stripe has enabled (an earlier send that failed). */
async function sendWaitingBusinessPayouts() {
  const { data, error } = await supabaseAdmin
    .from('Wallet')
    .select('user_id, User!inner(account_type)')
    .eq('User.account_type', 'business')
    .gte('balance', 100);
  if (error) {
    logger.warn('processPendingTransfers: waiting business payouts unread', { error: error.message });
    return;
  }
  for (const { user_id: businessId } of data || []) {
    const account = await getBusinessPayoutAccount(businessId).catch(() => null);
    if (account?.payouts_enabled) await sendBusinessWalletToPayoutAccount(businessId);
  }
}

// The transaction rechecks exact income proof and serializes with refunds.
async function reconcileWalletRelease(paymentId) {
  const { data, error } = await supabaseAdmin.rpc('reconcile_payment_wallet_release', { p_payment_id: paymentId });
  if (error || !data || data.error) throw new Error('Wallet release requires reconciliation');
  return data.payment;
}
async function recoverStrandedTransfers() {
  const { data, error } = await supabaseAdmin.from('Payment').select('id')
    .in('payment_status', [PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING])
    .lte('updated_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).or('dispute_id.is.null,dispute_status.eq.won');
  if (error) throw new Error('Wallet release recovery is unavailable');
  for (const payment of data || []) {
    try { await reconcileWalletRelease(payment.id); }
    catch (err) { logger.error('Wallet release remains pending', { paymentId: payment.id, error: err.message }); }
  }
}

// A paid spot on a business's plan (Plans for the holidays B2): paid to the business itself, never before payout_after.
function isPlanPayment(payment) {
  return payment.payment_type === 'plan_payment';
}

/**
 * A business payment (a plan spot or bill, an invoice, a pay-link, a booking, a package; never a task's) refunded in
 * part before its payout (contract 10.4; Wave A section 5B). The shared release below takes only a payment with nothing
 * refunded and stays so; this one goes through its own database function, which nothing else reaches.
 */
function isPartiallyRefundedBusinessPayment(payment, status) {
  return businessRefunds.isBusinessRepriceablePayment(payment) && status === PAYMENT_STATES.REFUNDED_PARTIAL;
}

/** Pays out a business payment refunded in part, at its re-priced share. Answers true when it was paid out now. */
async function releasePartiallyRefundedBusinessPayment(payment) {
  // A refund recorded elsewhere (the webhook, the Stripe dashboard) before the share was re-priced: re-price it now.
  // Until that works the payment waits; a stale share is never paid out.
  if (String(payment.metadata?.repriced_refunded_amount ?? '') !== String(payment.refunded_amount)) {
    try {
      await businessRefunds.repriceAfterPartialRefund(payment.id);
    } catch (err) {
      logger.warn('processPendingTransfers: business payment not re-priced yet', { paymentId: payment.id, error: err.message });
      return false;
    }
  }
  if (isOrderPayment(payment) && await closeWithoutShare(payment.id)) return true;
  const { data, error } = await supabaseAdmin.rpc('business_payment_release_after_partial_refund', { p_payment_id: payment.id });
  if (error || !data || data.error) {
    logger.warn('processPendingTransfers: business payment refunded in part not released', { paymentId: payment.id, error: error?.message || data?.error });
    return false;
  }
  if (!data.changed) return false;
  const paid = data.payment;
  await collectDebtsAfterIncome(paid.payee_id, paid.id);
  const toBusiness = (await businessMoney.isBusinessAccount(paid.payee_id)) === true;
  const sent = toBusiness ? await sendBusinessWalletToPayoutAccount(paid.payee_id) : 0;
  if (toBusiness) {
    notifyBusinessPayout({ ...payment, ...paid }, { amountFormatted: `$${(paid.amount_to_payee / 100).toFixed(2)}`, sent: sent > 0 }).catch((err) => {
      logger.warn('processPendingTransfers: business payout notice skipped', { paymentId: payment.id, error: err.message });
    });
  }
  return true;
}

/**
 * Ends an order's payment whose whole remainder is sales tax that Pantopus sends in: its shop is owed nothing, so nothing goes to a wallet and nobody
 * is told of a payout. Answers whether it is ended; false where the shop has a share, or it isn't due yet.
 */
async function closeWithoutShare(paymentId) {
  const { data, error } = await supabaseAdmin.rpc('business_payment_close_without_share', { p_payment_id: paymentId });
  if (error) throw new Error('An order without a share could not be ended');
  // A share is the usual answer, and no news.
  if (data?.error && data.error !== 'HAS_A_SHARE') logger.warn('processPendingTransfers: an order without a share is not ended', { paymentId, reason: data.error });
  return data?.changed === true;
}

// A payment for a business invoice: a gig_payment with no gig, tagged by the invoice route.
function isInvoicePayment(payment) {
  return payment.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'invoice_payment';
}

// A storefront order paid by card (Wave D, services/businessCommerce): also a gig_payment with no task behind it. It
// is paid out only for an order its business accepted and did not cancel (orderPayments.releasable).
function isOrderPayment(payment) {
  return payment.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'catalog_order';
}

// A business's gift card bought by card (Phase C1, services/businessCommerce/giftCards.js): also a gig_payment with no
// task behind it. It is paid out only for a card that was issued and not voided (giftCards.releasable).
function isGiftCardPayment(payment) {
  return payment.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'gift_card';
}

// A dispatch's own payment (Real-World Dispatch, services/dispatch/payments.js): also a gig_payment with no task behind
// it. It is paid out only once its dispatch is confirmed or recorded, never while it is frozen (payments.releasable).
function isDispatchPayment(payment) {
  return payment.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'dispatch';
}

// A marketplace listing paid for by card (routes/pays.js): also a gig_payment with no task behind it.
function isListingPayment(payment) {
  return payment.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'listing_offer_checkout';
}

// A task's payment, its fee or a tip: the wallet settlement pays it, also what is left of it after a part refund.
function isWalletSettled(payment) {
  return ['gig_payment', 'tip'].includes(payment.payment_type) && !isInvoicePayment(payment) && !isListingPayment(payment) && !isOrderPayment(payment)
    && !isGiftCardPayment(payment) && !isDispatchPayment(payment);
}
// No dispute, or one the payee won. A lost one is over too: what the bank left of a business payment
// (refunded_partial) is paid out like any other partial refund. The loop below keeps every other payment back.
const NO_OPEN_DISPUTE = 'dispute_id.is.null,dispute_status.eq.won,and(dispute_status.eq.lost,payment_status.eq.refunded_partial,gig_id.is.null)';

/**
 * What this job would pay out for a payment now, in cents, from whatever pays it; for the staff's list (services/moneyCases.js). Null when its share
 * isn't fixed yet, and { none: true } for a kind of sale that this job doesn't pay out once it is refunded in part.
 */
function shareOf(payment) {
  try {
    if (isWalletSettled(payment)) { const cents = walletSettlement.walletShare(payment); return { cents: cents >= 0 ? cents : null }; }
    const whole = payment.payment_status !== PAYMENT_STATES.REFUNDED_PARTIAL;
    // (A Marketplace item's share is worked out by its own database function, by the same rule.)
    if (!whole && (isDispatchPayment(payment) || isListingPayment(payment))) return { cents: require('../services/dispatch/payments').partRefundShare(payment) };
    // Where the payee pays the card fee, its share waits for the card company's word.
    if ((businessRefunds.cardFeeOwedByBusiness(payment) || businessRefunds.hasVisitTerms(payment.metadata)) && !payment.metadata?.card_fee_reported_at) return { cents: null };
    if (whole) return { cents: payment.amount_to_payee ?? null };
    if (businessRefunds.isBusinessRepriceablePayment(payment)) {
      const priced = String(payment.metadata?.repriced_refunded_amount ?? '') === String(payment.refunded_amount);
      return { cents: priced ? payment.amount_to_payee : businessRefunds.repricedShare(payment).toPayeeCents };
    }
    return { cents: payment.amount_total - (payment.refunded_amount || 0), none: true };
  } catch (err) {
    logger.info('processPendingTransfers: a share is not fixed yet', { paymentId: payment.id, error: err.message });
    return { cents: null };
  }
}

/** The listing a captured payment bought, once its sale is completed (listingOfferService); null: not paid out. */
async function soldListingOf(payment) {
  const { data: offer, error } = await supabaseAdmin.from('ListingOffer')
    .select('id, status, buyer_id, seller_id, listing_id, handover, listing:listing_id(id, title)')
    .eq('id', payment.metadata.offer_id).maybeSingle();
  // The buyer said that something is wrong with it: the money waits until somebody has looked.
  if (offer?.handover?.problem && !offer.handover.problem.solved_at) return null;
  // The payment itself says its sale was completed, also once the seller has deleted the listing and its offers.
  const sold = payment.metadata.sale_completed_at || (offer?.status === 'completed' && offer.buyer_id === payment.payer_id
    && offer.seller_id === payment.payee_id);
  if (!error && sold) return { id: payment.metadata.listing_id, title: offer?.listing?.title || 'a listing' };
  // Its offer is gone and it was never noted as sold: nothing here can say whose the money is, so a person must.
  const report = !error && !offer ? logger.error : logger.warn;
  report.call(logger, 'processPendingTransfers: marketplace payment without its completed sale; not released', {
    paymentId: payment.id, offerId: payment.metadata.offer_id, offerStatus: offer?.status, error: error?.message,
  });
  return null;
}

/**
 * Pays out what is left of a Marketplace sale that was refunded in part: the seller's share of it, once, worked out and paid by the database under the
 * payment's lock (listing_payment_release_after_partial_refund). Both hear it, with what is left. Answers true when it was paid out now.
 */
async function releasePartiallyRefundedListing(payment) {
  const listing = await soldListingOf(payment);
  if (!listing) return false;
  const { data, error } = await supabaseAdmin.rpc('listing_payment_release_after_partial_refund', { p_payment_id: payment.id });
  if (error || !data || data.error) {
    // Not due yet, a refund begun or still going through, a dispute or a problem open: it waits for a later run.
    if (error || !['NOT_DUE', 'NOT_REFUNDED_IN_PART', 'REFUND_IN_PROGRESS', 'DISPUTED', 'PROBLEM_OPEN'].includes(data?.error)) {
      logger.warn('processPendingTransfers: item sale refunded in part not released', { paymentId: payment.id, error: error?.message || data?.error });
    }
    return false;
  }
  if (!data.changed) return false;
  const paid = data.payment;
  const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
  const towardDebt = await collectDebtsAfterIncome(paid.payee_id, paid.id);
  const toBusiness = (await businessMoney.isBusinessAccount(paid.payee_id)) === true;
  const sent = toBusiness ? await sendBusinessWalletToPayoutAccount(paid.payee_id) : 0;
  const about = paymentSubject(payment, { listingTitle: listing.title });
  const ids = { ...about.ids, payment_id: paid.id };
  if (toBusiness) {
    notifyBusinessPayout({ ...payment, ...paid }, { amountFormatted: dollars(paid.amount_to_payee), sent: sent > 0 }).catch((err) => {
      logger.warn('processPendingTransfers: business payout notice skipped', { paymentId: paid.id, error: err.message });
    });
  } else {
    const withdrawLine = towardDebt > 0 ? '' : await require('../services/payoutSetup').lineAfterIncome(paid.payee_id);
    createNotification({
      userId: paid.payee_id, type: 'payout_sent', icon: '💰', link: '/app/settings/payments', title: `${dollars(paid.amount_to_payee)} added to your wallet`,
      body: `Your payment for ${about.words}, without the ${dollars(paid.refunded_amount)} that went back to the buyer, has been added to your Pantopus wallet.${withdrawLine}`,
      metadata: { ...ids, amount: paid.amount_to_payee },
    });
  }
  createNotification({
    userId: paid.payer_id, type: 'payment_completed', icon: '✅', link: about.link, title: `Payment complete for ${about.words}`,
    body: `${dollars(paid.refunded_amount)} went back to you, and the other ${dollars(paid.amount_total - paid.refunded_amount)} has been sent to the seller.`,
    metadata: { ...ids, amount: paid.amount_total - paid.refunded_amount },
  });
  return true;
}

// The invoice behind an invoice payment must be this payer's (a pay-link's payer becomes its recipient when it is
// marked paid), linked to this payment, and not voided. A capture the payer's app never confirmed leaves the invoice
// unpaid; the money is theirs to give, so it is marked paid here, the one way every path marks it
// (invoicePayments.finalize).
async function confirmInvoiceForRelease(payment) {
  const invoiceId = payment.metadata?.invoice_id;
  const { data: invoice, error } = invoiceId ? await supabaseAdmin
    .from('BusinessInvoice')
    .select('id, status, payment_id, recipient_user_id, way_in, pay_link_token, crew_day_booking_id')
    .eq('id', invoiceId)
    .maybeSingle() : { data: null, error: null };
  if (error || !invoice || invoice.payment_id !== payment.id
    || (invoice.recipient_user_id && invoice.recipient_user_id !== payment.payer_id)
    || invoice.status === 'void') {
    logger.warn('processPendingTransfers: invoice payment does not match its invoice; not released', {
      paymentId: payment.id, invoiceId: invoiceId || null, error: error?.message,
    });
    // A voided invoice's payment is refunded (a failed refund is tried again here, the same request); one its invoice
    // no longer points at is reported to a person. Either way it is never paid out.
    if (invoice && (invoice.status === 'void' || invoice.payment_id !== payment.id)) {
      await invoicePayments.finalize(invoice.id, { paymentId: payment.id, source: 'release' }).catch((err) => {
        logger.warn('processPendingTransfers: stray invoice payment not settled', { paymentId: payment.id, error: err.message });
      });
    }
    return false;
  }
  // A street day's home whose household reported a problem: the crew is paid once Pantopus has settled it.
  if (invoice.crew_day_booking_id && !(await require('../services/crewDay/money').payable(invoice.crew_day_booking_id, invoice.id))) return false;
  // A business is paid itself only through its own payout account (the money goes straight on to it). Without one
  // that Stripe has enabled, an invoice sent before Wave A pays its owner, never a wallet nobody can open (a business
  // has no sign-in); a newer one (W4: sent only once payouts were set up) waits for the payout account to come back.
  const { data: payee } = await supabaseAdmin.from('User').select('account_type').eq('id', payment.payee_id).maybeSingle();
  const businessAccount = payee?.account_type === 'business' ? await getBusinessPayoutAccount(payment.payee_id) : null;
  const legacyInvoice = !invoice.way_in && !invoice.pay_link_token;
  if (payee?.account_type === 'business' && !businessAccount?.payouts_enabled && !legacyInvoice) {
    logger.warn('processPendingTransfers: business payout account not ready; invoice payment waits', { paymentId: payment.id });
    return false;
  }
  if (payee?.account_type === 'business' && !businessAccount?.payouts_enabled) {
    const { accountOf, isDisconnected } = require('../services/payoutSetup');
    // The business had its own account, and it was disconnected: the money is the business's and waits for it, like a newer invoice's.
    if (isDisconnected(await accountOf(payment.payee_id))) {
      logger.warn('processPendingTransfers: business payout account disconnected; invoice payment waits', { paymentId: payment.id });
      return false;
    }
    const ownerId = await getBusinessPrimaryOwnerId(payment.payee_id);
    const { data: moved, error: moveError } = ownerId ? await supabaseAdmin.from('Payment')
      .update({ payee_id: ownerId, updated_at: new Date().toISOString() })
      .eq('id', payment.id).eq('payee_id', payment.payee_id)
      .in('payment_status', [PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.REFUNDED_PARTIAL])
      .select('id').maybeSingle() : { data: null, error: null };
    if (moveError || !moved) {
      logger.warn('processPendingTransfers: invoice payment has no owner to receive it; not released', {
        paymentId: payment.id, error: moveError?.message,
      });
      return false;
    }
    payment.payee_id = ownerId;
  }
  if (invoice.status !== 'paid') {
    const result = await invoicePayments.finalize(invoice.id, { paymentId: payment.id, source: 'release' });
    if (result.outcome !== 'paid') {
      logger.warn('processPendingTransfers: invoice payment not marked paid; not released', { paymentId: payment.id, outcome: result.outcome });
      return false;
    }
  }
  return true;
}

/**
 * Holds placed but never captured: an invoice, pay-link or counter payment (invoicePayments.sweepAuthorized), and a
 * session package (bought at once, like its webhook does). Both were approved by their payer; Stripe's own reading
 * of the intent decides. A booking's hold is never taken here: its host approves it.
 */
async function captureMissedHolds() {
  try {
    const paid = await invoicePayments.sweepAuthorized();
    if (paid > 0) logger.info('processPendingTransfers: captured missed invoice holds', { count: paid });
  } catch (err) {
    logger.warn('processPendingTransfers: invoice hold sweep failed', { error: err.message });
  }
  // A paid invoice whose follow-ups never finished (its card in the chat, its receipt, the customer record, the
  // notices: the request died after 'paid' was saved, or a step failed) has them done now.
  try {
    const finished = await invoicePayments.sweepAfterPaid();
    if (finished > 0) logger.info('processPendingTransfers: finished paid invoices left half done', { count: finished });
  } catch (err) {
    logger.warn('processPendingTransfers: paid-invoice follow-up sweep failed', { error: err.message });
  }
  // A paid gift card whose code email never went (Phase C1) has it sent now, and one whose purchase went back to
  // its buyer in full is voided if the refund's own follow-up did not get to it.
  try {
    const giftCards = require('../services/businessCommerce/giftCards');
    const sent = await giftCards.sweepCodes();
    if (sent > 0) logger.info('processPendingTransfers: sent gift card codes left unsent', { count: sent });
    await giftCards.sweepRefunded();
    await giftCards.sweepGiveBacks();
    await giftCards.sweepFees();
    // A purchase nobody finished in a day has its payment let go and the code it would have had erased.
    const closed = await giftCards.sweepAbandoned();
    if (closed > 0) logger.info('processPendingTransfers: closed gift card purchases nobody finished', { count: closed });
  } catch (err) {
    logger.warn('processPendingTransfers: gift card sweep failed', { error: err.message });
  }
  // Counter payments a customer started and left a day ago are closed, and their unfinished payment let go.
  try {
    const closed = await invoicePayments.sweepAbandonedCounter();
    if (closed > 0) logger.info('processPendingTransfers: closed abandoned counter payments', { count: closed });
  } catch (err) {
    logger.warn('processPendingTransfers: abandoned counter sweep failed', { error: err.message });
  }
  // Marketplace sales that stopped between being marked sold and being charged, or the other way round.
  try {
    const settled = await require('../services/marketplace/listingOfferService').settleUnfinishedSales();
    if (settled > 0) logger.info('processPendingTransfers: marketplace sales settled late', { count: settled });
  } catch (err) {
    logger.warn('processPendingTransfers: marketplace sale sweep failed', { error: err.message });
  }
  try {
    const packages = require('../services/scheduling/packageService');
    const taken = await packages.sweepAuthorized();
    if (taken > 0) logger.info('processPendingTransfers: captured missed package holds', { count: taken });
  } catch (err) {
    logger.warn('processPendingTransfers: package hold sweep failed', { error: err.message });
  }
  // Email receipts of the last day that the payment's own steps didn't send.
  try {
    const tried = await require('../services/receipts/receiptEmails').sweep();
    if (tried > 0) logger.info('processPendingTransfers: email receipts sent late', { count: tried });
  } catch (err) {
    logger.warn('processPendingTransfers: email receipt sweep failed', { error: err.message });
  }
}

/**
 * Withdrawals that took money from a wallet and recorded no transfer (Stripe never answered): sent, found at Stripe
 * and recorded, or given back (walletService.settleUnsettledWithdrawals). Before the business payouts below, so a
 * business's wallet is right when what is left of it is sent on.
 */
async function settleUnansweredWithdrawals() {
  try {
    const settled = await walletService.settleUnsettledWithdrawals();
    if (settled && (settled.sent || settled.reversed || settled.waiting)) {
      logger.info('processPendingTransfers: unanswered withdrawals settled', settled);
    }
  } catch (err) {
    logger.warn('processPendingTransfers: unanswered withdrawals not settled', { error: err.message });
  }
}

async function processPendingTransfers() {
  await captureMissedHolds();
  await settleUnansweredWithdrawals();
  await sendWaitingBusinessPayouts();
  const now = new Date();
  const nowIso = now.toISOString();
  const legacyCoolingFallbackIso = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

  try {
    // ─── Phase 1: Recover stranded transfers from prior runs ───
    await recoverStrandedTransfers(nowIso);

    // ─── Phase 2: Process new transfers ───
    // Criteria:
    //   - payment_status = 'captured_hold'
    //   - cooling_off_ends_at <= now (cooling period has passed)
    //   - No active dispute or refund
    const selectFields = `
      id,
      gig_id,
      booking_id,
      payer_id,
      payee_id,
      amount_total,
      amount_to_payee,
      amount_platform_fee,
      currency,
      payment_type,
      captured_at,
      stripe_customer_id,
      stripe_transfer_id,
      refunded_amount,
      transfer_status,
      transfer_completed_at,
      stripe_charge_id,
      stripe_payment_intent_id,
      payment_status,
      cooling_off_ends_at,
      created_at,
      dispute_id,
      dispute_status,
      payout_after,
      sold_type,
      fee_pct,
      tip_cents,
      metadata
    `;
    // A payment may also name the earliest its payout goes (shared piece 4: a plan's payout waits until 48 hours
    // after the plan ends). Without it, the cooling-off below is the only wait, as before.
    const payoutDue = `payout_after.is.null,payout_after.lte."${nowIso}"`;
    const [standardReadyRes, legacyReadyRes] = await Promise.all([
      supabaseAdmin
        .from('Payment')
        .select(selectFields)
        .in('payment_status', [PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.REFUNDED_PARTIAL, PAYMENT_STATES.REFUNDED_FULL])
        .is('transfer_completed_at', null)
        .lte('cooling_off_ends_at', nowIso)
        .or(NO_OPEN_DISPUTE)
        .or(payoutDue),
      // Legacy safety-net: older captured_hold rows may have null cooling_off_ends_at.
      // Treat them as transferable once they are at least 48h old.
      supabaseAdmin
        .from('Payment')
        .select(selectFields)
        .in('payment_status', [PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.REFUNDED_PARTIAL, PAYMENT_STATES.REFUNDED_FULL])
        .is('transfer_completed_at', null)
        .is('cooling_off_ends_at', null)
        .lte('created_at', legacyCoolingFallbackIso)
        .or(NO_OPEN_DISPUTE)
        .or(payoutDue),
    ]);

    if (standardReadyRes.error || legacyReadyRes.error) {
      logger.error('processPendingTransfers: query error', {
        standardError: standardReadyRes.error?.message,
        legacyError: legacyReadyRes.error?.message,
      });
      return;
    }

    const paymentsById = new Map();
    for (const payment of (standardReadyRes.data || [])) paymentsById.set(payment.id, payment);
    for (const payment of (legacyReadyRes.data || [])) paymentsById.set(payment.id, payment);
    const payments = Array.from(paymentsById.values());

    if (!payments || payments.length === 0) {
      logger.info('processPendingTransfers: no payments ready for transfer');
      return;
    }

    logger.info('processPendingTransfers: found eligible payments', { count: payments.length });

    let successCount = 0;
    let skipCount = 0;
    let errorCount = 0;

    for (const payment of payments) {
      try {
        // Safety: double-check state hasn't changed (race condition guard)
        const { data: fresh } = await supabaseAdmin
          .from('Payment')
          .select('payment_status, dispute_id, dispute_status, updated_at')
          .eq('id', payment.id)
          .single();

        // An invoice payment has no task behind it, so the task-bound settlement below (which proves the task was
        // completed and confirmed) can never apply; it is released straight into the owner's wallet.
        const invoicePayment = isInvoicePayment(payment);
        const listingPayment = isListingPayment(payment);
        const orderPayment = isOrderPayment(payment);
        const giftCardPayment = isGiftCardPayment(payment);
        const dispatchPayment = isDispatchPayment(payment);
        const protectedWalletPayment = isWalletSettled(payment);
        const partialBusinessPayment = isPartiallyRefundedBusinessPayment(payment, fresh?.payment_status);
        // A dispatch payment refunded in part (a deposit kept in part) is paid out for what is left, by its own
        // database function (services/dispatch/payments.releaseAfterPartRefund).
        const partialDispatchPayment = dispatchPayment && fresh?.payment_status === PAYMENT_STATES.REFUNDED_PARTIAL;
        // A Marketplace item, the same way (releasePartiallyRefundedListing).
        const partialListingPayment = listingPayment && fresh?.payment_status === PAYMENT_STATES.REFUNDED_PARTIAL;
        const partial = partialBusinessPayment || partialDispatchPayment || partialListingPayment;
        const admittedStates = protectedWalletPayment ? ['captured_hold', 'refunded_partial', 'refunded_full']
          : partial ? ['refunded_partial'] : ['captured_hold'];
        const disputeSettled = !fresh?.dispute_id || fresh.dispute_status === 'won'
          || (partial && fresh.dispute_status === 'lost');
        if (!fresh || !admittedStates.includes(fresh.payment_status) || !disputeSettled) {
          logger.info('processPendingTransfers: skipping (state changed)', {
            paymentId: payment.id,
            currentStatus: fresh?.payment_status,
          });
          skipCount++;
          continue;
        }

        // The wallet is in US dollars, and nothing converts a currency: a payment charged in any other waits for a
        // person (the same rule stands in the database's own wallet credit).
        if (String(payment.currency || 'usd').toLowerCase() !== 'usd') {
          logger.error('processPendingTransfers: payment is not in US dollars; not released', { paymentId: payment.id, currency: payment.currency });
          await sendAlert({
            severity: SEVERITY.CRITICAL,
            title: 'Payment in another currency is waiting',
            message: `Payment ${payment.id} was charged in ${payment.currency}. It is not paid out; refund it or settle it by hand.`,
            metadata: { paymentId: payment.id, currency: payment.currency },
            dedup_key: `pantopus-non-usd-payment:${payment.id}`,
          }).catch(() => null);
          skipCount++;
          continue;
        }

        // Safety: verify amount makes sense
        let transferAmount = payment.amount_to_payee;
        const onlyTax = orderPayment && transferAmount === 0 && require('../services/businessMoney/shared').taxHeld(payment) > 0;
        if (!protectedWalletPayment && !onlyTax && (!transferAmount || transferAmount <= 0)) {
          logger.error('processPendingTransfers: invalid transfer amount', {
            paymentId: payment.id,
            amount: transferAmount,
          });
          errorCount++;
          continue;
        }

        if (partialDispatchPayment) {
          const paid = await require('../services/dispatch/payments').releaseAfterPartRefund(payment.id);
          if (!paid) { skipCount++; continue; }
          successCount++;
          await collectDebtsAfterIncome(paid.payee_id, paid.id);
          // A crew is a business: what it is paid goes straight on to its own payout account, as any business payment.
          if ((await businessMoney.isBusinessAccount(paid.payee_id)) === true) await sendBusinessWalletToPayoutAccount(paid.payee_id);
          continue;
        }

        if (partialListingPayment) {
          if (await releasePartiallyRefundedListing(payment)) successCount++; else skipCount++;
          continue;
        }

        if (partialBusinessPayment) {
          // An invoice, pay-link or counter payment is paid out only for its own paid invoice, as below.
          if (invoicePayment && !(await confirmInvoiceForRelease(payment))) { skipCount++; continue; }
          if (orderPayment && !(await orderPayments.releasable(payment))) { skipCount++; continue; }
          // Of a gift card: what was spent before the rest went back to its buyer (giftCards.giveBack).
          if (giftCardPayment && !(await require('../services/businessCommerce/giftCards').releasable({ ...payment, ...fresh }))) { skipCount++; continue; }
          if (await releasePartiallyRefundedBusinessPayment(payment)) successCount++; else skipCount++;
          continue;
        }

        if (protectedWalletPayment) {
          // A cancelled task's charged poster-fault fee has its own settlement:
          // only the worker share of the fee, never the task payment path. Only
          // a recorded fee capture routes there; any other fee record does not.
          const result = payment.payment_type === 'gig_payment' && capturedFeeCents(payment) !== null
            ? await walletSettlement.settleFee(payment) : await walletSettlement.settle(payment);
          if (result.reused || result.settlement.status === 'no_earnings') { skipCount++; continue; }
          // Money, in-app notices and delivery events committed together. The
          // durable relay sends the same notification after a process restart.
          successCount++;
          await collectDebtsAfterIncome(payment.payee_id, payment.id);
          continue;
        } else {
          if (invoicePayment && !(await confirmInvoiceForRelease(payment))) { skipCount++; continue; }
          if (orderPayment && !(await orderPayments.releasable(payment))) { skipCount++; continue; }
          if (giftCardPayment && !(await require('../services/businessCommerce/giftCards').releasable(payment))) { skipCount++; continue; }
          if (dispatchPayment && !(await require('../services/dispatch/payments').releasable(payment))) { skipCount++; continue; }
          if (listingPayment) {
            payment.listing = await soldListingOf(payment);
            if (!payment.listing) { skipCount++; continue; }
          }
          // Where the business pays the card fee (all of it, or a tip's share of it), its share is fixed only once the
          // card company has reported that fee (contract K9); until then the payment waits for the next run.
          if ((businessRefunds.cardFeeOwedByBusiness(payment) || businessRefunds.hasVisitTerms(payment.metadata))
              && !payment.metadata?.card_fee_reported_at) {
            const settled = await stripeService.settleCardFeeShare(payment.id).catch((err) => {
              logger.warn('processPendingTransfers: card fee not reported yet', { paymentId: payment.id, error: err.message });
              return null;
            });
            if (!settled?.metadata?.card_fee_reported_at) { skipCount++; continue; }
            payment.amount_to_payee = settled.amount_to_payee;
            transferAmount = settled.amount_to_payee;
          }
          // All that is left of it is tax that Pantopus sends in, also where the card fee took the rest.
          if (orderPayment && transferAmount === 0) {
            if (await closeWithoutShare(payment.id)) successCount++; else skipCount++;
            continue;
          }
          // ─── Transition to transfer_scheduled (concurrency guard) ───
          try {
            // A request's: a refund asked for and refused since it was read above leaves it as it was, and it may not go out.
            const scheduled = await transitionPaymentStatus(payment.id, PAYMENT_STATES.TRANSFER_SCHEDULED, {}, null, dispatchPayment ? { unchangedSince: fresh.updated_at } : {});
            // The share as it stands now that nothing else can change it: its fee may have been corrected since this run read it (businessMoney/feeCases.js).
            if (scheduled?.amount_to_payee > 0) transferAmount = scheduled.amount_to_payee;
          } catch (transErr) {
            // If transition fails, another process probably got here first
            logger.warn('processPendingTransfers: transition to transfer_scheduled failed (likely race)', {
              paymentId: payment.id,
              error: transErr.message,
            });
            skipCount++;
            continue;
          }

          // ─── Credit provider's WALLET ───
          // Funds sit in the provider's Pantopus wallet balance.
          // Provider can withdraw to bank whenever they want.
          const isTipPayment = payment.payment_type === 'tip';
          if (isTipPayment) {
            await walletService.creditTipIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
            );
          } else if (invoicePayment) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Invoice payment received' },
            );
          } else if (orderPayment) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Storefront order paid' },
            );
          } else if (giftCardPayment) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Gift card sold' },
            );
          } else if (isPlanPayment(payment)) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Plan spot paid' },
            );
          } else if (listingPayment) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Marketplace sale' },
            );
          } else if (dispatchPayment) {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
              { description: 'Paid for a request' },
            );
          } else {
            await walletService.creditGigIncome(
              payment.payee_id,
              transferAmount,
              payment.gig_id,
              payment.id,
              payment.payer_id,
            );
          }

          // ─── Transition directly to transferred ───
          // Wallet credit is synchronous — no need for intermediate
          // transfer_pending state. transfer_pending is reserved for
          // async Stripe Transfers if ever needed in the future.
          const completed = await reconcileWalletRelease(payment.id);
          if (completed?.payment_status !== PAYMENT_STATES.TRANSFERRED) throw new Error('Wallet release state changed');
        }

        successCount++;
        const paidTowardDebt = await collectDebtsAfterIncome(payment.payee_id, payment.id);
        // Anything paid to a business itself (an invoice, a pay-link, a plan, a booking, a package) goes straight on to
        // its own payout account; its owner hears of it (a business account has no sign-in, so nobody reads its
        // notices). Never left in a business wallet nobody can open.
        const planPayment = isPlanPayment(payment);
        const businessPayee = (await businessMoney.isBusinessAccount(payment.payee_id)) === true;
        const sentToPayoutAccount = businessPayee ? await sendBusinessWalletToPayoutAccount(payment.payee_id) : 0;
        // Money that went straight to what the payee owed isn't withdrawable; its own notice says where it went.
        const withdrawLine = paidTowardDebt > 0 || businessPayee ? '' : await require('../services/payoutSetup').lineAfterIncome(payment.payee_id);

        // Booking payments have no gig. Keep their notices on invitee-accessible
        // booking pages instead of producing a /gigs/null destination. An invoice's notices point at the invoice
        // and the wallet.
        const isBooking = payment.payment_type === 'booking_payment';
        const { data: gig } = payment.gig_id ? await supabaseAdmin
          .from('Gig')
          .select('title')
          .eq('id', payment.gig_id)
          .single() : { data: null };

        const about = paymentSubject(payment, { gigTitle: gig?.title, listingTitle: payment.listing?.title });
        const amountFormatted = `$${(transferAmount / 100).toFixed(2)}`;
        // What the payer paid, not what the provider keeps after the platform fee.
        const paidFormatted = `$${(payment.amount_total / 100).toFixed(2)}`;

        // Notify provider: funds added to wallet (a business: its owner, about its payout account)
        if (businessPayee) {
          notifyBusinessPayout(payment, { amountFormatted, sent: sentToPayoutAccount > 0 }).catch((err) => {
            logger.warn('processPendingTransfers: business payout notice skipped', { paymentId: payment.id, error: err.message });
          });
        } else {
          createNotification({
            userId: payment.payee_id,
            type: 'payout_sent',
            title: `${amountFormatted} added to your wallet`,
            body: invoicePayment
              ? `An invoice payment has been added to your Pantopus wallet.${withdrawLine}`
              : isBooking
                ? `Your booking payment has been added to your Pantopus wallet.${withdrawLine}`
                : `Your payment for ${about.words} has been added to your Pantopus wallet.${withdrawLine}`,
            icon: '💰',
            link: invoicePayment ? '/app/wallet' : '/app/settings/payments',
            metadata: {
              ...about.ids,
              payment_id: payment.id,
              amount: transferAmount,
            },
          });
        }

        // A guest who paid for a plan spot already had "You're in · Paid"; the payout is the business's news alone.
        // A package buyer's receipt is the package itself (My packages); there is no task page to send them to.
        // A guest who paid without an account has nobody to notify; their receipt went to their email.
        // A storefront order's buyer heard of it when it was accepted and when it was ready; a gift card's, when its code
        // was emailed.
        if (planPayment || orderPayment || giftCardPayment || payment.payment_type === 'package_payment' || !payment.payer_id) continue;
        // Notify requester: payment complete
        createNotification({
          userId: payment.payer_id,
          type: 'payment_completed',
          title: invoicePayment
            ? 'Invoice payment complete'
            : isBooking ? 'Booking payment complete' : `Payment complete for ${about.words}`,
          body: invoicePayment
            ? `Your payment of ${paidFormatted} has been sent to the business.`
            : `Your payment of ${paidFormatted} has been sent to the ${listingPayment ? 'seller' : 'provider'}.`,
          icon: '✅',
          link: about.link,
          metadata: {
            ...about.ids,
            payment_id: payment.id,
            amount: payment.amount_total,
          },
        });

        logger.info('processPendingTransfers: wallet credit successful', {
          paymentId: payment.id,
          gigId: payment.gig_id,
          amount: transferAmount,
        });
      } catch (paymentErr) {
        errorCount++;
        const errMessage = paymentErr.message || 'Unknown error';

        logger.error('processPendingTransfers: error processing payment', {
          paymentId: payment.id,
          gigId: payment.gig_id,
          error: errMessage,
        });

        // The paid-gig transaction commits money and receipt together. Its
        // failed/unknown response is retried with the same payment; never run
        // a legacy status repair against a residual receipt.
        if (payment.payment_type === 'gig_payment') continue;
        try { await reconcileWalletRelease(payment.id); }
        catch (revertErr) {
          logger.error('processPendingTransfers: recovery remains pending', { paymentId: payment.id, error: revertErr.message });
        }
      }
    }

    logger.info('processPendingTransfers: batch complete', {
      total: payments.length,
      success: successCount,
      skipped: skipCount,
      errors: errorCount,
    });

    // Alert on repeated failures
    if (errorCount > 0) {
      await sendAlert({
        severity: errorCount >= 3 ? SEVERITY.CRITICAL : SEVERITY.WARNING,
        title: 'Transfer processing errors',
        message: `processPendingTransfers completed with ${errorCount} error(s) out of ${payments.length} payments.`,
        metadata: { total: payments.length, success: successCount, skipped: skipCount, errors: errorCount },
        dedup_key: 'pantopus-transfer-batch-errors',
      });
    }
  } catch (err) {
    logger.error('processPendingTransfers: fatal error', { error: err.message });

    await sendAlert({
      severity: SEVERITY.CRITICAL,
      title: 'processPendingTransfers fatal error',
      message: `Transfer job crashed: ${err.message}`,
      metadata: { error: err.message },
      dedup_key: 'pantopus-transfer-fatal',
    });
  }
}

module.exports = Object.assign(processPendingTransfers, { NO_OPEN_DISPUTE, shareOf });
