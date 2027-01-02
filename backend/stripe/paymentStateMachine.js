// ============================================================
// PAYMENT STATE MACHINE
// Defines payment lifecycle states and valid transitions.
// Keeps payment state decoupled from gig state.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

// Payment lifecycle states
const PAYMENT_STATES = {
  NONE: 'none',
  SETUP_PENDING: 'setup_pending',
  READY_TO_AUTHORIZE: 'ready_to_authorize',
  AUTHORIZE_PENDING: 'authorize_pending',
  AUTHORIZED: 'authorized',
  AUTHORIZATION_FAILED: 'authorization_failed',
  CAPTURE_PENDING: 'capture_pending',
  CAPTURED_HOLD: 'captured_hold',
  TRANSFER_SCHEDULED: 'transfer_scheduled',
  TRANSFER_PENDING: 'transfer_pending',
  TRANSFERRED: 'transferred',
  REFUND_PENDING: 'refund_pending',
  REFUNDED_PARTIAL: 'refunded_partial',
  REFUNDED_FULL: 'refunded_full',
  DISPUTED: 'disputed',
  CANCELED: 'canceled',
};

// A card hold that is being let go waits in the same state as money that goes back: only the second was ever charged.
const isHoldGoingBack = (payment) => payment?.payment_status === PAYMENT_STATES.REFUND_PENDING && !payment.captured_at;

// Valid state transitions: { fromState: [allowedToStates] }
const VALID_TRANSITIONS = {
  [PAYMENT_STATES.NONE]: [
    PAYMENT_STATES.SETUP_PENDING,
    PAYMENT_STATES.AUTHORIZE_PENDING,
  ],
  [PAYMENT_STATES.SETUP_PENDING]: [
    PAYMENT_STATES.READY_TO_AUTHORIZE,
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.READY_TO_AUTHORIZE]: [
    PAYMENT_STATES.AUTHORIZE_PENDING,
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.AUTHORIZE_PENDING]: [
    PAYMENT_STATES.AUTHORIZED,
    PAYMENT_STATES.AUTHORIZATION_FAILED,
    PAYMENT_STATES.CAPTURED_HOLD,  // Auto-capture PIs (tips, cancellation fees) skip authorized
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.AUTHORIZATION_FAILED]: [
    PAYMENT_STATES.AUTHORIZE_PENDING,
    PAYMENT_STATES.AUTHORIZED,
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.AUTHORIZED]: [
    PAYMENT_STATES.CAPTURE_PENDING,
    PAYMENT_STATES.CAPTURED_HOLD,
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.CAPTURE_PENDING]: [
    PAYMENT_STATES.CAPTURED_HOLD,
    PAYMENT_STATES.CANCELED,
  ],
  [PAYMENT_STATES.CAPTURED_HOLD]: [
    PAYMENT_STATES.TRANSFER_SCHEDULED,
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.DISPUTED,
  ],
  [PAYMENT_STATES.TRANSFER_SCHEDULED]: [
    PAYMENT_STATES.TRANSFER_PENDING,
    PAYMENT_STATES.TRANSFERRED,       // direct transition for synchronous wallet credits
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.DISPUTED,
  ],
  [PAYMENT_STATES.TRANSFER_PENDING]: [
    PAYMENT_STATES.TRANSFERRED,
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.DISPUTED,
  ],
  [PAYMENT_STATES.TRANSFERRED]: [
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.DISPUTED,
  ],
  [PAYMENT_STATES.REFUND_PENDING]: [
    PAYMENT_STATES.REFUNDED_PARTIAL,
    PAYMENT_STATES.REFUNDED_FULL,
  ],
  [PAYMENT_STATES.REFUNDED_PARTIAL]: [
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.DISPUTED,
  ],
  [PAYMENT_STATES.REFUNDED_FULL]: [],
  [PAYMENT_STATES.DISPUTED]: [
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.CAPTURED_HOLD,
    PAYMENT_STATES.TRANSFERRED,
    PAYMENT_STATES.REFUNDED_PARTIAL,  // a won dispute on a payment already refunded, in part or in full
    PAYMENT_STATES.REFUNDED_FULL,
  ],
  [PAYMENT_STATES.CANCELED]: [],
};

/**
 * Check if a state transition is valid.
 */
function canTransition(fromState, toState) {
  const allowed = VALID_TRANSITIONS[fromState];
  if (!allowed) return false;
  return allowed.includes(toState);
}

function matchPaymentSnapshot(query, payment) {
  // A provider check may outlive a local edit. Bind its complete financial
  // identity and status in the same query that reads or changes the row.
  for (const field of ['id', 'payer_id', 'payee_id', 'gig_id', 'payment_type', 'payment_status',
    'stripe_customer_id', 'stripe_payment_intent_id', 'amount_total', 'amount_subtotal',
    'amount_platform_fee', 'amount_to_payee', 'amount_processing_fee', 'tip_amount', 'currency']) {
    query = payment[field] == null ? query.is(field, null) : query.eq(field, payment[field]);
  }
  if (payment.gig_id && payment.metadata?.agent_attempt_id && payment.metadata.acceptance_attempt_id) {
    const { agent_attempt_id, acceptance_attempt_id } = payment.metadata;
    query = query.contains('metadata', { agent_attempt_id, acceptance_attempt_id })
      .is('metadata->>was_automatic', null).is('booking_id', null).is('sold_type', null).is('sold_id', null)
      .is('dispute_id', null).eq('stripe_payment_method_id', payment.stripe_payment_method_id).eq('updated_at', payment.updated_at);
  }
  const refused = payment.metadata?.booking_link_refused;
  if (payment.payment_type === 'booking_payment' && (payment.metadata?.offer_redemption_id || refused)) {
    // A pending coupon checkout can be replaced without changing the amount.
    // Bind the same links and funds state on the final conditional write too.
    for (const field of ['booking_id', 'sold_type', 'sold_id', 'dispute_id', 'captured_at', 'held_at',
      'payment_succeeded_at', 'stripe_charge_id', 'stripe_transfer_id', 'refunded_amount', 'updated_at']) {
      query = payment[field] == null ? query.is(field, null) : query.eq(field, payment[field]);
    }
    if (refused) {
      const { kind, booking_id, booking_attempt, event_type_id } = payment.metadata;
      return query.eq('is_guest', payment.is_guest)
        .is('metadata->>booking_linked', null).is('metadata->>booking_cancellation', null)
        .contains('metadata', { kind, booking_id, booking_attempt, event_type_id, booking_link_refused: refused });
    }
    const { kind, booking_id, business_user_id, offer_redemption_id, coupon_discount_cents } = payment.metadata;
    query = query.contains('metadata', { kind, booking_id, business_user_id, offer_redemption_id, coupon_discount_cents });
  }
  return query;
}

/**
 * Transition a payment to a new state.
 * Validates the transition, updates the Payment record, and syncs
 * the denormalized payment_status on the linked Gig.
 *
 * @param {string} paymentId - Payment UUID
 * @param {string} newStatus - Target payment state
 * @param {object} extraUpdates - Additional columns to update on Payment
 * @param {object|null} expectedPayment - Original financial snapshot to bind atomically
 * @returns {object} Updated payment record
 * @throws {Error} If transition is invalid or payment not found
 */
async function transitionPaymentStatus(paymentId, newStatus, extraUpdates = {}, expectedPayment = null, { unchangedSince = null } = {}) {
  if (expectedPayment && expectedPayment.id !== paymentId) throw new Error('Payment identity changed');
  // Fetch current payment
  const { data: payment, error: fetchErr } = await supabaseAdmin
    .from('Payment')
    .select('id, payment_status, gig_id')
    .eq('id', paymentId)
    .single();

  if (fetchErr || !payment) {
    throw new Error(`Payment not found: ${paymentId}`);
  }

  const currentStatus = payment.payment_status;

  // Validate transition
  if (!canTransition(currentStatus, newStatus)) {
    throw new Error(
      `Invalid payment transition: ${currentStatus} → ${newStatus} (payment ${paymentId})`
    );
  }

  // Update Payment record
  const updateData = {
    payment_status: newStatus,
    updated_at: new Date().toISOString(),
    ...extraUpdates,
  };

  let updateQuery = supabaseAdmin
    .from('Payment')
    .update(updateData)
    .eq('id', paymentId)
    .eq('payment_status', currentStatus);
  if (expectedPayment) updateQuery = matchPaymentSnapshot(updateQuery, expectedPayment);
  // `unchangedSince`: its updated_at when the caller looked. One that was changed and changed back since isn't what was looked at.
  if (unchangedSince) updateQuery = updateQuery.eq('updated_at', unchangedSince);
  const { data: updated, error: updateErr } = await updateQuery.select().single();

  if (updateErr || !updated) {
    logger.error('Failed to transition payment status', {
      paymentId,
      from: currentStatus,
      to: newStatus,
      error: updateErr?.message || 'Concurrent payment transition',
    });
    throw new Error(`Failed to update payment: ${updateErr?.message || 'Concurrent payment transition'}`);
  }

  // Sync denormalized status on Gig
  if (payment.gig_id) {
    await supabaseAdmin
      .from('Gig')
      .update({
        payment_status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', payment.gig_id)
      .eq('payment_id', paymentId);
  }

  logger.info('Payment status transitioned', {
    paymentId,
    from: currentStatus,
    to: newStatus,
  });

  return updated;
}

/**
 * Get display info for a payment status (for frontend rendering).
 */
function getPaymentStateInfo(status) {
  const stateMap = {
    [PAYMENT_STATES.NONE]: {
      label: 'No Payment',
      color: 'gray',
      description: 'No payment has been set up for this gig.',
    },
    [PAYMENT_STATES.SETUP_PENDING]: {
      label: 'Saving Card',
      color: 'yellow',
      description: 'Card is being saved for future authorization.',
    },
    [PAYMENT_STATES.READY_TO_AUTHORIZE]: {
      label: 'Authorization needed',
      color: 'blue',
      description: 'Payment must be authorized before work starts.',
    },
    [PAYMENT_STATES.AUTHORIZE_PENDING]: {
      label: 'Authorizing',
      color: 'yellow',
      description: 'Payment authorization is in progress.',
    },
    [PAYMENT_STATES.AUTHORIZED]: {
      label: 'Authorized',
      color: 'green',
      description: 'Payment is authorized. Funds are held on your card.',
    },
    [PAYMENT_STATES.AUTHORIZATION_FAILED]: {
      label: 'Authorization Failed',
      color: 'red',
      description: 'Payment authorization failed. Please update your payment method.',
    },
    [PAYMENT_STATES.CAPTURE_PENDING]: {
      label: 'Capturing',
      color: 'yellow',
      description: 'Payment is being captured.',
    },
    [PAYMENT_STATES.CAPTURED_HOLD]: {
      label: 'Payment Captured',
      color: 'green',
      description: 'Payment has been captured. Provider payout is pending.',
    },
    [PAYMENT_STATES.TRANSFER_SCHEDULED]: {
      label: 'Transfer Scheduled',
      color: 'blue',
      description: 'Provider payout has been scheduled.',
    },
    [PAYMENT_STATES.TRANSFER_PENDING]: {
      label: 'Transferring',
      color: 'yellow',
      description: 'Provider payout is being processed.',
    },
    [PAYMENT_STATES.TRANSFERRED]: {
      label: 'Paid Out',
      color: 'green',
      description: 'Provider has been paid.',
    },
    [PAYMENT_STATES.REFUND_PENDING]: {
      label: 'Refund Pending',
      color: 'yellow',
      description: 'A refund is being processed.',
    },
    [PAYMENT_STATES.REFUNDED_PARTIAL]: {
      label: 'Partially Refunded',
      color: 'orange',
      description: 'A partial refund has been issued.',
    },
    [PAYMENT_STATES.REFUNDED_FULL]: {
      label: 'Refunded',
      color: 'gray',
      description: 'A full refund has been issued.',
    },
    [PAYMENT_STATES.DISPUTED]: {
      label: 'Disputed',
      color: 'red',
      description: 'This payment is under dispute.',
    },
    [PAYMENT_STATES.CANCELED]: {
      label: 'Canceled',
      color: 'gray',
      description: 'Payment has been canceled.',
    },
  };

  return stateMap[status] || { label: status, color: 'gray', description: '' };
}

module.exports = {
  PAYMENT_STATES,
  isHoldGoingBack,
  VALID_TRANSITIONS,
  canTransition,
  transitionPaymentStatus,
  matchPaymentSnapshot,
  getPaymentStateInfo,
};
