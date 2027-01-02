// ============================================================
// PAYMENT OPS ROUTES — Admin-only operational endpoints
// for payment system health, stuck payment detection,
// manual transfer triggering, and reconciliation.
//
// All endpoints require admin auth and produce audit logs.
// Mount at: app.use('/api/admin/payment-ops', require('./routes/paymentOps'));
// ============================================================

const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const supabaseAdmin = require('../config/supabaseAdmin');
const { PAYMENT_STATES } = require('../stripe/paymentStateMachine');
const processPendingTransfers = require('../jobs/processPendingTransfers');
const { sendAlert, SEVERITY } = require('../services/alertingService');
const returnedRefunds = require('../services/returnedRefunds');
const logger = require('../utils/logger');

// All routes require admin auth
router.use(verifyToken, requireAdmin);

// A payment that waits for its visit or plan (payout_after) isn't stuck until that has passed too.
const payoutWasDue = (iso) => `payout_after.is.null,payout_after.lte."${iso}"`;

// ─── Audit log helper ───
function auditLog(action, adminUserId, details = {}) {
  const entry = {
    action,
    admin_user_id: adminUserId,
    timestamp: new Date().toISOString(),
    ...details,
  };
  logger.warn('[AUDIT] payment-ops', entry);
  return entry;
}

// ============================================================
// GET /api/admin/payment-ops/health
// Payment system health check — returns stuck payment counts
// and triggers alerts if thresholds are exceeded.
// ============================================================
router.get('/health', async (req, res) => {
  try {
    const now = new Date();
    // Flag captured_hold payments whose cooling-off ended >2h ago — the
    // transfer job runs every 15m, so 2h means ~8 missed cycles.
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

    const [capturedHoldStuck, transferScheduledStuck, transferPendingStuck, transferPendingCritical, recentFailures] = await Promise.all([
      // captured_hold where cooling off ended >2h ago (should have been transferred)
      supabaseAdmin
        .from('Payment')
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.CAPTURED_HOLD)
        .lte('cooling_off_ends_at', twoHoursAgo)
        .or(payoutWasDue(twoHoursAgo))
        .or('dispute_id.is.null,dispute_status.eq.won'),

      // transfer_scheduled older than 30m
      supabaseAdmin
        .from('Payment')
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.TRANSFER_SCHEDULED)
        .lte('updated_at', thirtyMinAgo),

      // transfer_pending older than 10m (detection threshold)
      supabaseAdmin
        .from('Payment')
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.TRANSFER_PENDING)
        .lte('updated_at', tenMinAgo),

      // transfer_pending older than 30m (escalation threshold)
      supabaseAdmin
        .from('Payment')
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.TRANSFER_PENDING)
        .lte('updated_at', thirtyMinAgo),

      // authorized payments where owner confirmed but capture hasn't happened (stuck captures)
      supabaseAdmin
        .from('Gig')
        .select('id', { count: 'exact', head: true })
        .not('owner_confirmed_at', 'is', null)
        .not('payment_id', 'is', null)
        .eq('payment_status', PAYMENT_STATES.AUTHORIZED),
    ]);

    // Fail loudly if any query errored — prevents false "healthy" on DB failures
    const queryErrors = [
      capturedHoldStuck.error && `captured_hold: ${capturedHoldStuck.error.message}`,
      transferScheduledStuck.error && `transfer_scheduled: ${transferScheduledStuck.error.message}`,
      transferPendingStuck.error && `transfer_pending_10m: ${transferPendingStuck.error.message}`,
      transferPendingCritical.error && `transfer_pending_30m: ${transferPendingCritical.error.message}`,
      recentFailures.error && `capture_failures: ${recentFailures.error.message}`,
    ].filter(Boolean);

    if (queryErrors.length > 0) {
      logger.error('[payment-ops] health check query errors', { errors: queryErrors });
      return res.status(503).json({
        error: 'Health check queries failed — cannot determine status',
        query_errors: queryErrors,
        status: 'unknown',
      });
    }

    const health = {
      stuck_captured_hold_gt_2h: capturedHoldStuck.count ?? 0,
      stuck_transfer_scheduled_gt_30m: transferScheduledStuck.count ?? 0,
      stuck_transfer_pending_gt_10m: transferPendingStuck.count ?? 0,
      stuck_transfer_pending_gt_30m: transferPendingCritical.count ?? 0,
      stuck_capture_failures: recentFailures.count ?? 0,
      checked_at: now.toISOString(),
      status: 'healthy',
    };

    // Determine overall status
    // transfer_pending: detect at 10m (degraded), escalate at 30m (critical)
    if (health.stuck_captured_hold_gt_2h > 0 || health.stuck_transfer_scheduled_gt_30m > 0 || health.stuck_transfer_pending_gt_10m > 0) {
      health.status = 'degraded';
    }
    if (health.stuck_captured_hold_gt_2h > 5 || health.stuck_transfer_scheduled_gt_30m > 3 || health.stuck_transfer_pending_gt_30m > 0) {
      health.status = 'critical';
    }

    auditLog('health_check', req.user.id, { result: health });

    res.json(health);
  } catch (err) {
    logger.error('[payment-ops] health check failed', { error: err.message });
    res.status(500).json({ error: 'Health check failed' });
  }
});

// ============================================================
// GET /api/admin/payment-ops/stuck
// Returns detailed list of stuck payments for investigation.
// ============================================================
router.get('/stuck', async (req, res) => {
  try {
    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

    const [capturedHold, transferScheduled, transferPending] = await Promise.all([
      supabaseAdmin
        .from('Payment')
        .select('id, gig_id, payer_id, payee_id, amount_total, amount_to_payee, payment_status, cooling_off_ends_at, updated_at, payment_type')
        .eq('payment_status', PAYMENT_STATES.CAPTURED_HOLD)
        .lte('cooling_off_ends_at', twoHoursAgo)
        .or(payoutWasDue(twoHoursAgo))
        .or('dispute_id.is.null,dispute_status.eq.won')
        .order('updated_at', { ascending: true })
        .limit(100),

      supabaseAdmin
        .from('Payment')
        .select('id, gig_id, payer_id, payee_id, amount_total, amount_to_payee, payment_status, updated_at, payment_type')
        .eq('payment_status', PAYMENT_STATES.TRANSFER_SCHEDULED)
        .lte('updated_at', thirtyMinAgo)
        .order('updated_at', { ascending: true })
        .limit(100),

      supabaseAdmin
        .from('Payment')
        .select('id, gig_id, payer_id, payee_id, amount_total, amount_to_payee, payment_status, updated_at, payment_type')
        .eq('payment_status', PAYMENT_STATES.TRANSFER_PENDING)
        .lte('updated_at', tenMinAgo)
        .order('updated_at', { ascending: true })
        .limit(100),
    ]);

    // Fail loudly on query errors
    const queryErrors = [
      capturedHold.error && `captured_hold: ${capturedHold.error.message}`,
      transferScheduled.error && `transfer_scheduled: ${transferScheduled.error.message}`,
      transferPending.error && `transfer_pending: ${transferPending.error.message}`,
    ].filter(Boolean);

    if (queryErrors.length > 0) {
      logger.error('[payment-ops] stuck detection query errors', { errors: queryErrors });
      return res.status(503).json({
        error: 'Stuck detection queries failed',
        query_errors: queryErrors,
      });
    }

    const result = {
      captured_hold_stuck: capturedHold.data || [],
      transfer_scheduled_stuck: transferScheduled.data || [],
      transfer_pending_stuck: transferPending.data || [],
      total_stuck: (capturedHold.data?.length || 0) + (transferScheduled.data?.length || 0) + (transferPending.data?.length || 0),
      checked_at: now.toISOString(),
    };

    auditLog('stuck_detection', req.user.id, {
      total_stuck: result.total_stuck,
      captured_hold: capturedHold.data?.length || 0,
      transfer_scheduled: transferScheduled.data?.length || 0,
      transfer_pending: transferPending.data?.length || 0,
    });

    res.json(result);
  } catch (err) {
    logger.error('[payment-ops] stuck detection failed', { error: err.message });
    res.status(500).json({ error: 'Stuck detection failed' });
  }
});

// ============================================================
// POST /api/admin/payment-ops/trigger-transfers
// Manually trigger processPendingTransfers job.
// Use after deploy to recover stuck rows.
// ============================================================
router.post('/trigger-transfers', async (req, res) => {
  const audit = auditLog('manual_trigger_transfers', req.user.id, {
    reason: req.body?.reason || 'manual',
  });

  try {
    logger.info('[payment-ops] Manual trigger: processPendingTransfers', {
      adminUserId: req.user.id,
    });

    await processPendingTransfers();

    res.json({
      message: 'Transfer processing completed successfully',
      audit,
    });
  } catch (err) {
    logger.error('[payment-ops] Manual transfer trigger failed', { error: err.message });

    await sendAlert({
      severity: SEVERITY.CRITICAL,
      title: 'Manual transfer trigger failed',
      message: `Admin ${req.user.id} triggered processPendingTransfers manually but it failed: ${err.message}`,
      metadata: { admin_user_id: req.user.id, error: err.message },
    });

    res.status(500).json({ error: 'Transfer processing failed', message: err.message });
  }
});

// ============================================================
// POST /api/admin/payment-ops/run-alerts
// Manually run the stuck payment alert check.
// ============================================================
router.post('/run-alerts', async (req, res) => {
  try {
    const alerts = await checkAndAlertStuckPayments();

    auditLog('manual_alert_check', req.user.id, { alerts_sent: alerts.length });

    res.json({
      message: 'Alert check completed',
      alerts_sent: alerts.length,
      alerts,
    });
  } catch (err) {
    logger.error('[payment-ops] Manual alert check failed', { error: err.message });
    res.status(500).json({ error: 'Alert check failed' });
  }
});

// ============================================================
// Automated alert check — called by cron or manually
// ============================================================
async function checkAndAlertStuckPayments() {
  const now = new Date();
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000).toISOString();

  const alerts = [];

  // Check captured_hold where cooling ended >2h ago
  const { count: stuckCaptured, error: capturedErr } = await supabaseAdmin
    .from('Payment')
    .select('id', { count: 'exact', head: true })
    .eq('payment_status', PAYMENT_STATES.CAPTURED_HOLD)
    .lte('cooling_off_ends_at', twoHoursAgo)
    .or(payoutWasDue(twoHoursAgo))
    .or('dispute_id.is.null,dispute_status.eq.won');

  if (capturedErr) {
    logger.error('[payment-ops] alert query failed for captured_hold', { error: capturedErr.message });
    const alert = {
      severity: SEVERITY.CRITICAL,
      title: 'Payment health query failed',
      message: `Cannot check stuck captured_hold payments: ${capturedErr.message}`,
      metadata: { query: 'captured_hold', error: capturedErr.message },
      dedup_key: 'pantopus-health-query-failure',
    };
    await sendAlert(alert);
    alerts.push(alert);
  } else if (stuckCaptured > 0) {
    const alert = {
      severity: stuckCaptured > 5 ? SEVERITY.CRITICAL : SEVERITY.WARNING,
      title: 'Stuck payments in captured_hold',
      message: `${stuckCaptured} payment(s) still in captured_hold >2h past cooling-off end. Transfer job may be failing.`,
      metadata: { count: stuckCaptured, threshold: '2h past cooling_off_ends_at' },
      dedup_key: 'pantopus-stuck-captured-hold',
    };
    await sendAlert(alert);
    alerts.push(alert);
  }

  // Check transfer_scheduled > 30m
  const { count: stuckScheduled, error: scheduledErr } = await supabaseAdmin
    .from('Payment')
    .select('id', { count: 'exact', head: true })
    .eq('payment_status', PAYMENT_STATES.TRANSFER_SCHEDULED)
    .lte('updated_at', thirtyMinAgo);

  if (scheduledErr) {
    logger.error('[payment-ops] alert query failed for transfer_scheduled', { error: scheduledErr.message });
    const alert = {
      severity: SEVERITY.CRITICAL,
      title: 'Payment health query failed',
      message: `Cannot check stuck transfer_scheduled payments: ${scheduledErr.message}`,
      metadata: { query: 'transfer_scheduled', error: scheduledErr.message },
      dedup_key: 'pantopus-health-query-failure-scheduled',
    };
    await sendAlert(alert);
    alerts.push(alert);
  } else if (stuckScheduled > 0) {
    const alert = {
      severity: stuckScheduled > 3 ? SEVERITY.CRITICAL : SEVERITY.WARNING,
      title: 'Stuck payments in transfer_scheduled',
      message: `${stuckScheduled} payment(s) stuck in transfer_scheduled >30m. Wallet credit may have failed.`,
      metadata: { count: stuckScheduled, threshold: '30m' },
      dedup_key: 'pantopus-stuck-transfer-scheduled',
    };
    await sendAlert(alert);
    alerts.push(alert);
  }

  // Check transfer_pending: detect at 10m (WARNING), escalate at 30m (CRITICAL)
  const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const [pendingDetect, pendingEscalate] = await Promise.all([
    supabaseAdmin
      .from('Payment')
      .select('id', { count: 'exact', head: true })
      .eq('payment_status', PAYMENT_STATES.TRANSFER_PENDING)
      .lte('updated_at', tenMinAgo),
    supabaseAdmin
      .from('Payment')
      .select('id', { count: 'exact', head: true })
      .eq('payment_status', PAYMENT_STATES.TRANSFER_PENDING)
      .lte('updated_at', thirtyMinAgo),
  ]);

  if (pendingDetect.error || pendingEscalate.error) {
    const errMsg = pendingDetect.error?.message || pendingEscalate.error?.message;
    logger.error('[payment-ops] alert query failed for transfer_pending', { error: errMsg });
    const alert = {
      severity: SEVERITY.CRITICAL,
      title: 'Payment health query failed',
      message: `Cannot check stuck transfer_pending payments: ${errMsg}`,
      metadata: { query: 'transfer_pending', error: errMsg },
      dedup_key: 'pantopus-health-query-failure-pending',
    };
    await sendAlert(alert);
    alerts.push(alert);
  } else if ((pendingEscalate.count ?? 0) > 0) {
    // Any payment stuck >30m is critical regardless of count
    const alert = {
      severity: SEVERITY.CRITICAL,
      title: 'Stuck payments in transfer_pending >30m',
      message: `${pendingEscalate.count} payment(s) stuck in transfer_pending >30m. Recovery job has failed repeatedly.`,
      metadata: { count_gt_10m: pendingDetect.count, count_gt_30m: pendingEscalate.count, threshold: '30m' },
      dedup_key: 'pantopus-stuck-transfer-pending',
    };
    await sendAlert(alert);
    alerts.push(alert);
  } else if ((pendingDetect.count ?? 0) > 0) {
    const alert = {
      severity: SEVERITY.WARNING,
      title: 'Stuck payments in transfer_pending >10m',
      message: `${pendingDetect.count} payment(s) stuck in transfer_pending >10m. Recovery job should resolve on next cycle.`,
      metadata: { count: pendingDetect.count, threshold: '10m' },
      dedup_key: 'pantopus-stuck-transfer-pending',
    };
    await sendAlert(alert);
    alerts.push(alert);
  }

  // Check repeated capture failures
  const { count: captureFailures, error: captureErr } = await supabaseAdmin
    .from('Gig')
    .select('id', { count: 'exact', head: true })
    .not('owner_confirmed_at', 'is', null)
    .not('payment_id', 'is', null)
    .eq('payment_status', PAYMENT_STATES.AUTHORIZED);

  if (captureErr) {
    logger.error('[payment-ops] alert query failed for capture failures', { error: captureErr.message });
    const alert = {
      severity: SEVERITY.CRITICAL,
      title: 'Payment health query failed',
      message: `Cannot check capture failure gigs: ${captureErr.message}`,
      metadata: { query: 'capture_failures', error: captureErr.message },
      dedup_key: 'pantopus-health-query-failure-captures',
    };
    await sendAlert(alert);
    alerts.push(alert);
  } else if (captureFailures > 0) {
    const alert = {
      severity: captureFailures > 3 ? SEVERITY.CRITICAL : SEVERITY.WARNING,
      title: 'Payments stuck after capture failure',
      message: `${captureFailures} gig(s) have owner_confirmed_at set but payment still in authorized state. Capture retries may be exhausted.`,
      metadata: { count: captureFailures },
      dedup_key: 'pantopus-stuck-capture-failures',
    };
    await sendAlert(alert);
    alerts.push(alert);
  }

  // The stalls the payout pipeline's own checks above never looked at (never fails the checks above).
  try {
    alerts.push(...await checkMoneyStalls(now));
  } catch (err) {
    logger.error('[payment-ops] money stall check failed', { error: err.message });
  }

  // Bank disputes: the notice that reached nobody, and the reminder before a deadline. It sends its own notices, never an answer to a bank.
  try {
    await require('../services/disputeDesk').remind();
  } catch (err) {
    logger.error('[payment-ops] bank dispute check failed', { error: err.message });
  }

  return alerts;
}

/**
 * Money that can stall outside the payout pipeline, each reported once it has stood too long:
 *  - a capture that began and never finished ('capture_pending');
 *  - a card hold nobody captured (an invoice, pay-link, counter, person or package payment left 'authorized'; a
 *    booking's hold waits for its host and is not counted);
 *  - a refund still going through;
 *  - a withdrawal that took money from a wallet with no transfer recorded;
 * and, once an hour: a wallet whose balance is not the sum of its ledger, and wallets that together hold more than
 * the platform's Stripe balance (withdrawals would be refused). Answers the alerts it sent.
 */
async function checkMoneyStalls(now = new Date()) {
  const alerts = [];
  const ago = (minutes) => new Date(now.getTime() - minutes * 60 * 1000).toISOString();
  const send = async (alert) => {
    await sendAlert(alert);
    alerts.push(alert);
  };
  const count = async (query) => {
    const { count: rows, error } = await query;
    if (error) throw new Error(error.message);
    return rows || 0;
  };
  const checks = [
    {
      key: 'pantopus-stuck-capture-pending', title: 'Payments stuck being captured',
      words: (n) => `${n} payment(s) have been 'capture_pending' for over 30 minutes. The card may be charged with nothing recorded. The payout job takes them up each hour. A request’s own clock asks Stripe every few minutes; one that was never charged waits for its hold’s end, or for support’s decision.`,
      query: () => supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.CAPTURE_PENDING).lte('updated_at', ago(30)),
    },
    {
      key: 'pantopus-stuck-authorized-hold', title: 'Card holds nobody captured',
      words: (n) => `${n} payment(s) outside tasks and bookings have held a card for over an hour without being captured. The hold lapses after seven days and the seller is never paid.`,
      query: () => supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true })
        .eq('payment_status', PAYMENT_STATES.AUTHORIZED).is('gig_id', null).neq('payment_type', 'booking_payment').lte('updated_at', ago(60)),
    },
    {
      key: 'pantopus-stuck-refund-request', title: 'Refunds still going through',
      words: (n) => `${n} refund request(s) have been pending for over an hour. Their payments are neither refunded nor paid out until they finish.`,
      query: () => supabaseAdmin.from('PaymentRefundRequest').select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'requires_action']).lte('created_at', ago(60)),
    },
    {
      key: 'pantopus-stuck-withdrawal', title: 'Withdrawals with no transfer recorded',
      words: (n) => `${n} withdrawal(s) took money from a wallet over 90 minutes ago and have no Stripe transfer recorded. The payout job settles them each hour; these are still open.`,
      query: () => supabaseAdmin.from('WalletTransaction').select('id', { count: 'exact', head: true })
        .eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed').lte('created_at', ago(90)),
    },
  ];
  for (const check of checks) {
    try {
      const stuck = await count(check.query());
      if (stuck > 0) {
        await send({ severity: stuck > 3 ? SEVERITY.CRITICAL : SEVERITY.WARNING, title: check.title, message: check.words(stuck),
          metadata: { count: stuck }, dedup_key: check.key });
      }
    } catch (err) {
      logger.error('[payment-ops] money stall query failed', { check: check.key, error: err.message });
    }
  }

  // Once an hour (the alarm runs every 15 minutes): the ledger and Stripe's balance.
  if (now.getUTCMinutes() >= 15) return alerts;
  try {
    const { data: ledger, error } = await supabaseAdmin.rpc('wallet_ledger_check', { p_limit: 20 });
    if (error || !ledger) throw new Error(error?.message || 'no answer');
    if (Number(ledger.mismatch_count) > 0) {
      await send({
        severity: SEVERITY.CRITICAL, title: 'Wallet balance does not match its ledger',
        message: `${ledger.mismatch_count} wallet(s) hold an amount that is not the sum of their ledger rows. A balance changed without a ledger entry, or an entry without the balance.`,
        metadata: { count: Number(ledger.mismatch_count), wallets: ledger.mismatches }, dedup_key: 'pantopus-wallet-ledger-mismatch',
      });
    }
    const balance = await require('../services/walletService').platformBalance();
    const walletsTotal = Number(ledger.wallets_total_cents) || 0;
    if (balance && walletsTotal > balance.availableCents + balance.pendingCents) {
      await send({
        severity: SEVERITY.WARNING, title: 'Wallets hold more than the Stripe balance',
        message: `Wallets hold $${(walletsTotal / 100).toFixed(2)} together; the platform's Stripe balance is $${((balance.availableCents + balance.pendingCents) / 100).toFixed(2)} (available and pending). Withdrawals beyond it will be refused until it is topped up.`,
        metadata: { wallets_total_cents: walletsTotal, stripe_available_cents: balance.availableCents, stripe_pending_cents: balance.pendingCents },
        dedup_key: 'pantopus-wallets-above-stripe-balance',
      });
    }
  } catch (err) {
    logger.error('[payment-ops] wallet ledger check failed', { error: err.message });
  }
  return alerts;
}

// ============================================================
// GET  /api/admin/payment-ops/returned-refunds?refund=…
// POST /api/admin/payment-ops/returned-refunds/:id/settled { settled, owed_cents, note }, or { settled: false }
// Refunds the customer's bank sent back (services/returnedRefunds.js), and "settled another way" with its undo: who said it,
// when and why stays on the refund, and in the log. It moves no money. The admins' email links here (/app/admin/refunds).
// ============================================================
const REFUND_ROW = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get('/returned-refunds', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = req.query.refund ? String(req.query.refund) : null;
  if (id && !REFUND_ROW.test(id)) return res.status(400).json({ error: 'This refund could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ refunds: await returnedRefunds.listForAdmins({ id }) });
  } catch (err) {
    logger.error('payment-ops returned refunds error', { error: err.message });
    return res.status(503).json({ error: "We couldn't read these refunds. Please try again.", code: 'UNAVAILABLE' });
  }
});

router.post('/returned-refunds/:id/settled', async (req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (!REFUND_ROW.test(req.params.id) || typeof req.body?.settled !== 'boolean' || note.length > 500) {
    return res.status(400).json({ error: 'Say how it was settled, in up to 500 letters.', code: 'INVALID_REQUEST' });
  }
  // How it was settled is the whole point of the trace; its undo speaks for itself.
  if (req.body.settled && !note) return res.status(400).json({ error: 'Say how it was settled.', code: 'NOTE_NEEDED' });
  // What the page showed as owed: more may have come back since.
  if (req.body.settled && !Number.isSafeInteger(req.body.owed_cents)) return res.status(400).json({ error: 'Look at this refund again.', code: 'INVALID_REQUEST' });
  try {
    const row = await require('../services/paymentRefundService').settleReturned(req.params.id, { settled: req.body.settled, owedCents: req.body.owed_cents, note: note || null, adminId: req.user.id });
    auditLog(req.body.settled ? 'returned_refund_settled' : 'returned_refund_unsettled', req.user.id, { refund_id: row.id, payment_id: row.payment_id });
    return res.json({ refund: (await returnedRefunds.listForAdmins({ id: row.id }))[0] });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops settle refund error', { error: err.message });
    return res.status(503).json({ error: "That wasn't saved. Please try again.", code: 'UNAVAILABLE' });
  }
});

// ============================================================
// GET  /api/admin/payment-ops/unended-memberships/:id?subscription=sub_…&creator=1
// POST /api/admin/payment-ops/unended-memberships/:id/ended { subscription, note, creator }
// A paid membership that kept somebody from deleting their account because it couldn't be ended at Stripe
// (services/leavingMemberships.js). `creator`: the creator leaves, not the member. The staff notice links here (/app/admin/memberships?membership=…&subscription=…).
// ============================================================
const unendedMembership = (what) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { subscription, creator } = (req.method === 'POST' ? req.body : req.query) || {};
  if (!REFUND_ROW.test(req.params.id) || typeof subscription !== 'string' || !/^sub_\w{1,200}$/.test(subscription)) return res.status(400).json({ error: 'This membership could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ membership: await what(req, require('../services/leavingMemberships'), subscription, creator === true || creator === '1') });
  } catch (err) {
    if (err.statusCode && err.code && err.statusCode < 500 && !err.type) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops unended membership error', { error: err.message });
    return res.status(503).json({ error: "That didn't work. Please try again.", code: 'UNAVAILABLE' });
  }
};
router.get('/unended-memberships/:id', unendedMembership((req, memberships, subscription, creator) => memberships.forStaff(req.params.id, subscription, creator)));
router.post('/unended-memberships/:id/ended', unendedMembership((req, memberships, subscription, creator) => {
  const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
  // `by`: Stripe ended it, or the word of staff, with their note.
  return memberships.endedByStaff(req.params.id, subscription, note, (said) => auditLog('membership_ended', req.user.id,
    { membership_id: req.params.id, subscription_id: subscription, ...(creator ? { creator: true } : {}), ...said }), creator);
}));

// ============================================================
// GET  /api/admin/payment-ops/memberships?number=acct_… | cus_… | sub_…
// POST /api/admin/payment-ops/memberships/:id/end { subscription, reason }
// Paid memberships behind a number of Stripe's, and staff end one by hand (services/endedByHand.js). No money goes back by it.
// ============================================================
const membershipAnswer = (what, sorry) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await what(req, require('../services/endedByHand')));
  } catch (err) {
    if (err.statusCode && err.code && err.statusCode < 500 && !err.type) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops membership error', { error: err.message });
    return res.status(503).json({ error: err.goesOn || sorry, code: 'UNAVAILABLE' });
  }
};
const askAgain = (message) => Object.assign(new Error(message), { statusCode: 400, code: 'INVALID_REQUEST' });
router.get('/memberships', membershipAnswer((req, byHand) => {
  const number = String(req.query.number || '').trim();
  if (!/^(acct|cus|sub)_\w{1,200}$/.test(number)) throw askAgain('Enter a number from Stripe that begins with acct_, cus_ or sub_.');
  return byHand.find(number);
}, "We couldn't look this up. Please try again."));
router.post('/memberships/:id/end', membershipAnswer(async (req, byHand) => {
  const { subscription, reason } = req.body || {};
  if (!REFUND_ROW.test(req.params.id) || typeof subscription !== 'string' || !/^sub_\w{1,200}$/.test(subscription)) throw askAgain('This membership could not be found.');
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (why.length < 5 || why.length > 500) throw askAgain('Say why it ends, in 5 to 500 characters.');
  return {
    membership: await byHand.end({ id: req.params.id, subscriptionId: subscription, adminId: req.user.id, reason: why }, (said) => auditLog('membership_ended_by_hand', req.user.id,
      { membership_id: req.params.id, subscription_id: subscription, ...said })),
  };
}, "That didn't get through, so nothing has changed here yet. Please try again in a few minutes."));

// ============================================================
// Marketplace handovers where something is wrong (services/marketplace/handoverProblems.js): the open ones with their deadlines, or one with its
// log, and what an admin does with it. No card is ever charged from here. The admins' email links to /app/admin/handovers?offer=….
// ============================================================
router.get('/item-problems', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = req.query.offer ? String(req.query.offer) : null;
  if (id && !REFUND_ROW.test(id)) return res.status(400).json({ error: 'This sale could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ problems: await require('../services/marketplace/handoverProblems').list({ id }) });
  } catch (err) {
    logger.error('payment-ops item problems error', { error: err.message });
    return res.status(503).json({ error: "We couldn't read these. Please try again.", code: 'UNAVAILABLE' });
  }
});

router.post('/item-problems/:offerId', async (req, res) => {
  const { what, note, to_both: toBoth, starts_at: startsAt, ends_at: endsAt, request_id: requestId } = req.body || {};
  const said = typeof note === 'string' ? note.trim() : '';
  const instant = (value) => value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
  if (!REFUND_ROW.test(req.params.offerId) || !['begin', 'ask', 'new_time', 'let_go', 'give_back', 'settle'].includes(what) || said.length > 1000 || !instant(startsAt) || !instant(endsAt) || (requestId != null && !REFUND_ROW.test(String(requestId)))) {
    return res.status(400).json({ error: 'Look at this again.', code: 'INVALID_REQUEST' });
  }
  try {
    const problem = await require('../services/marketplace/handoverProblems').act({ offerId: req.params.offerId, adminId: req.user.id, what, note: said || null, toBoth: toBoth === true, startsAt, endsAt, requestId });
    auditLog(`item_problem_${what}`, req.user.id, { offer_id: req.params.offerId });
    return res.json({ problem });
  } catch (err) {
    const status = err.status || err.statusCode;
    if (status && status < 500) return res.status(status).json({ error: err.message, code: err.code, ...(err.more || {}) });
    logger.error('payment-ops item problem error', { error: err.message, offerId: req.params.offerId });
    return res.status(503).json({ error: "That wasn't saved. Please try again.", code: 'UNAVAILABLE' });
  }
});

// ============================================================
// The late fee of a task that somebody canceled for an emergency and asked us to look at (services/gigLateFee.js): it waits until somebody decides here, and
// is never charged when nobody does in time.
// ============================================================
// ============================================================
// Money whose owner or outcome nobody knows (services/moneyCases.js): what, how much, since when, who has it, and how it ended. No money moves from here.
// GET  /open-money?subject=…       all of them, or one
// GET  /open-money/bank?subject=…  what Stripe says about one, asked at this moment
// POST /open-money                 { subject, action: 'take', from } | { subject, action: 'resolve', note, kind } | { subject, action: 'close' } | { subject, action: 'reopen' }
// In the same list, as `fees`: a business that says a sale's customer was its own already (services/businessMoney/feeCases.js), subject fee:<payment>.
// Somebody answers it: { subject, action: 'take', from } | { subject, action: 'decide', round, yes, note }. Here a yes does move money: it corrects the fee, once.
// ============================================================
const openMoney = (act) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await act(req, require('../services/moneyCases')));
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops open money error', { error: err.message });
    return res.status(503).json({ error: req.method === 'GET' ? 'We couldn’t read these. Please try again.' : 'That wasn’t saved. Please try again.', code: 'UNAVAILABLE' });
  }
};
router.get('/open-money', openMoney(async (req, cases) => {
  const feeCases = require('../services/businessMoney/feeCases');
  const find = typeof req.query.subject === 'string' && req.query.subject ? req.query.subject : null;
  if (feeCases.paymentIdOf(find)) return { open: [], resolved: [], more: false, fees: [await feeCases.oneOf(find, req.user.id)] };
  const [money, fees] = await Promise.all([cases.list({ adminId: req.user.id, find }), find ? [] : feeCases.list({ adminId: req.user.id })]);
  return { ...money, fees };
}));
router.get('/open-money/bank', openMoney((req, cases) => cases.bank(String(req.query.subject || ''))));
router.post('/open-money', openMoney(async (req, cases) => {
  const { subject, action, from, note, kind, round, yes } = req.body || {};
  const feeCases = require('../services/businessMoney/feeCases');
  if (['take', 'decide'].includes(action) && feeCases.paymentIdOf(subject)) {
    const answered = await feeCases[action]({ subject, adminId: req.user.id, from: typeof from === 'string' ? from : null, round, yes, note });
    auditLog(`fee_case_${action}`, req.user.id, { subject, case_id: answered.id, ...(action === 'decide' ? { yes } : {}) });
    return { fee: await feeCases.oneOf(subject, req.user.id) };
  }
  if (!['take', 'resolve', 'close', 'reopen'].includes(action) || typeof subject !== 'string') throw Object.assign(new Error('Look at this again.'), { statusCode: 400, code: 'INVALID_REQUEST' });
  const row = await cases[action]({ subject, adminId: req.user.id, from: typeof from === 'string' ? from : null, note, kind });
  auditLog(`open_money_${action}`, req.user.id, { subject, case_id: row.id });
  return { item: await cases.oneOf(subject, req.user.id) };
}));

// ─── Helpers that Pantopus booked by mistake, on work that has begun (21-hiring-hold-contract.md, section 11) ───
router.get('/task-bookings', async (req, res) => {
  try {
    res.json({ bookings: await require('../services/deals/spend/taskWatchman').list() });
  } catch (err) {
    logger.error('[payment-ops] task bookings', { error: err.message });
    res.status(500).json({ error: 'The bookings could not be read' });
  }
});
// Looked at, with a sentence for our record. What the helper is paid beyond the task is the founder's own payment.
router.post('/task-bookings/:attemptId', async (req, res) => {
  const note = String(req.body?.note || '').trim();
  if (!note) return res.status(400).json({ error: 'Write a sentence about what you decided.' });
  try {
    if (!(await require('../services/deals/spend/taskWatchman').lookedAt(req.params.attemptId, req.user.id, note))) return res.status(404).json({ error: 'This isn’t here any more.' });
    auditLog('task_booking_looked_at', req.user.id, { attempt_id: req.params.attemptId });
    res.json({ bookings: await require('../services/deals/spend/taskWatchman').list() });
  } catch (err) {
    logger.error('[payment-ops] task booking', { error: err.message });
    res.status(500).json({ error: 'This could not be saved' });
  }
});

router.get('/task-fees', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = req.query.request ? String(req.query.request) : null;
  if (id && !REFUND_ROW.test(id)) return res.status(400).json({ error: 'This fee could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ fees: await require('../services/gigLateFee').list({ id }) });
  } catch (err) {
    logger.error('payment-ops task fees error', { error: err.message });
    return res.status(503).json({ error: "We couldn't read these. Please try again.", code: 'UNAVAILABLE' });
  }
});

router.post('/task-fees/:requestId', async (req, res) => {
  const { what, note } = req.body || {};
  const said = typeof note === 'string' ? note.trim() : '';
  if (!REFUND_ROW.test(req.params.requestId) || !['waive', 'stand'].includes(what) || said.length > 1000) return res.status(400).json({ error: 'Look at this again.', code: 'INVALID_REQUEST' });
  try {
    const fee = await require('../services/gigLateFee').decide({ requestId: req.params.requestId, adminId: req.user.id, what, note: said || null });
    auditLog(`task_fee_${what}`, req.user.id, { request_id: req.params.requestId });
    return res.json({ fee });
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('payment-ops task fee error', { error: err.message, requestId: req.params.requestId });
    return res.status(503).json({ error: "That wasn't saved. Please try again.", code: 'UNAVAILABLE' });
  }
});

// ============================================================
// Tasks that wait for a decision (services/gigEnding.js): the two don't agree on ending work that has started, or the poster reported a problem with
// finished work. Ending it lets the hold go. Finished work can count as confirmed instead: then the held amount is charged, once. Both read the note.
// ============================================================
router.get('/task-endings', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = req.query.task ? String(req.query.task) : null;
  if (id && !REFUND_ROW.test(id)) return res.status(400).json({ error: 'This task could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ tasks: await require('../services/gigEnding').list({ id }) });
  } catch (err) {
    logger.error('payment-ops task endings error', { error: err.message });
    return res.status(503).json({ error: "We couldn't read these. Please try again.", code: 'UNAVAILABLE' });
  }
});

router.post('/task-endings/:gigId', async (req, res) => {
  const { what } = req.body || {};
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (REFUND_ROW.test(req.params.gigId) && ['end', 'confirm', 'go_on'].includes(what) && (note.length < 5 || note.length > 500)) {
    return res.status(400).json({ error: 'Write a sentence that both will read (at most 500 characters).', code: 'NOTE' });
  }
  if (!REFUND_ROW.test(req.params.gigId) || !['end', 'confirm', 'go_on'].includes(what)) return res.status(400).json({ error: 'Look at this again.', code: 'INVALID_REQUEST' });
  try {
    const gig = await require('../services/gigEnding').decide({ gigId: req.params.gigId, adminId: req.user.id, what, note });
    auditLog(`task_ending_${what}`, req.user.id, { gig_id: gig.id });
    return res.json({ id: gig.id, over: gig.status === 'cancelled' || Boolean(gig.owner_confirmed_at) });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops task ending error', { error: err.message, gigId: req.params.gigId });
    return res.status(503).json({ error: "That wasn't saved. Please try again.", code: 'UNAVAILABLE' });
  }
});

// ============================================================
// Requests that wait for a decision (services/dispatch/problems.js): one of the two said that something is wrong with help, a job or an item.
// The work counts as confirmed, or everything held and paid for it goes back. Both read the note.
// ============================================================
router.get('/request-problems', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = req.query.request ? String(req.query.request) : null;
  if (id && !REFUND_ROW.test(id)) return res.status(400).json({ error: 'This request could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json({ requests: await require('../services/dispatch/problems').list({ id }) });
  } catch (err) {
    logger.error('payment-ops request problems error', { error: err.message });
    return res.status(503).json({ error: "We couldn't read these. Please try again.", code: 'UNAVAILABLE' });
  }
});

router.post('/request-problems/:requestId', async (req, res) => {
  const { what } = req.body || {};
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (!REFUND_ROW.test(req.params.requestId) || !['confirm', 'give_back'].includes(what)) return res.status(400).json({ error: 'Look at this again.', code: 'INVALID_REQUEST' });
  if (note.length < 5 || note.length > 500) return res.status(400).json({ error: 'Write a sentence that both will read (at most 500 characters).', code: 'NOTE' });
  try {
    const row = await require('../services/dispatch/problems').decide({ dispatchId: req.params.requestId, adminId: req.user.id, what, note });
    auditLog(`request_problem_${what}`, req.user.id, { dispatch_id: row.id });
    return res.json({ id: row.id, status: row.status });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('payment-ops request problem error', { error: err.message, dispatchId: req.params.requestId });
    return res.status(503).json({ error: "That wasn't finished. Press it again: nothing is charged or given back twice.", code: 'UNAVAILABLE' });
  }
});

// ============================================================
// GET  /api/admin/payment-ops/disputes          the payments that a cardholder disputed with their bank: open ones first, the nearest deadline first
// GET  /api/admin/payment-ops/disputes/:id      one (a payment's or a mail campaign's id), with what would be sent to the bank and its version
// POST /api/admin/payment-ops/disputes/:id/preview { include }: the same with the messages and notes that staff picked; none of them is in it otherwise
// POST /api/admin/payment-ops/disputes/:id/send { version, include }
// POST /api/admin/payment-ops/disputes/:id/given-back { how: 'wallet' | 'outside', reference, cents, left_cents }: how a payee got their money
// back after a dispute that was won late. It writes that down, and moves nothing.
// The answer goes to the bank only by this press, for the version that was read, and once (services/disputeDesk.js). Who pressed stays on the
// dispute, and in the log. The admins' email links to /app/admin/disputes?dispute=….
// ============================================================
function disputeFailed(res, err, words) {
  if (err.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code });
  logger.error('payment-ops dispute error', { error: err.message });
  return res.status(503).json({ error: words, code: 'UNAVAILABLE' });
}

router.get('/disputes', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json({ disputes: await require('../services/disputeDesk').list() });
  } catch (err) {
    return disputeFailed(res, err, "We couldn't read the disputes. Please try again.");
  }
});

router.get('/disputes/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!REFUND_ROW.test(req.params.id)) return res.status(400).json({ error: 'This dispute could not be found.', code: 'INVALID_REQUEST' });
  try {
    return res.json(await require('../services/disputeDesk').one(req.params.id));
  } catch (err) {
    return disputeFailed(res, err, "We couldn't read this dispute. Please try again.");
  }
});

// A note ('memo') or a message ('message:' and its id), by the names that disputeService gives them.
const picksOf = (value = []) => (Array.isArray(value) && value.length <= 100 && value.every((id) => typeof id === 'string' && /^[a-z_]{1,20}(:[0-9a-f-]{1,40})?$/.test(id)) ? value : null);

router.post('/disputes/:id/preview', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const include = picksOf(req.body?.include);
  if (!REFUND_ROW.test(req.params.id) || !include) return res.status(400).json({ error: 'Read this dispute again.', code: 'INVALID_REQUEST' });
  try {
    return res.json(await require('../services/disputeDesk').one(req.params.id, include));
  } catch (err) {
    return disputeFailed(res, err, "We couldn't read this dispute. Please try again.");
  }
});

router.post('/disputes/:id/send', async (req, res) => {
  const { version } = req.body || {};
  const include = picksOf(req.body?.include);
  if (!REFUND_ROW.test(req.params.id) || !include || typeof version !== 'string' || !/^[0-9a-f]{32}$/.test(version)) return res.status(400).json({ error: 'Read this dispute again, then send it.', code: 'INVALID_REQUEST' });
  try {
    const { sent, already, dispute } = await require('../services/disputeDesk').submit({ id: req.params.id, version, include, adminId: req.user.id });
    if (sent) auditLog('dispute_evidence_submitted', req.user.id, { id: dispute.id, dispute_id: dispute.dispute_id, version });
    return res.json({ sent, already, dispute });
  } catch (err) {
    // It may have gone out all the same: that press is in the log too.
    if (err.code === 'UNSURE') auditLog('dispute_evidence_unsure', req.user.id, { id: req.params.id, version });
    return disputeFailed(res, err, "That wasn't finished. Press the button again: nothing is sent twice.");
  }
});

router.post('/disputes/:id/given-back', async (req, res) => {
  const { how, cents = null, left_cents: left } = req.body || {};
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
  if (!REFUND_ROW.test(req.params.id) || !Number.isSafeInteger(left) || !['wallet', 'outside'].includes(how) || (how === 'wallet' && !REFUND_ROW.test(reference))) {
    return res.status(400).json({ error: 'Look at this again.', code: 'INVALID_REQUEST' });
  }
  if (how === 'outside' && (reference.length < 3 || reference.length > 200)) return res.status(400).json({ error: 'Say how they got it, with its number. Use 3 to 200 letters.', code: 'REFERENCE_NEEDED' });
  if (how === 'outside' && !(Number.isSafeInteger(cents) && cents > 0)) return res.status(400).json({ error: 'Say how much they got.', code: 'AMOUNT_NEEDED' });
  try {
    const desk = require('../services/disputeDesk');
    const { already, left: rest, cents: given } = await desk.givenBack({ id: req.params.id, how, reference, cents, left, adminId: req.user.id });
    if (!already) auditLog('dispute_given_back', req.user.id, { id: req.params.id, how, cents: given });
    return res.json({ already, left_cents: rest });
  } catch (err) {
    return disputeFailed(res, err, "We don't know if that was saved. Press the button again: nothing is counted twice.");
  }
});

module.exports = router;
module.exports.checkAndAlertStuckPayments = checkAndAlertStuckPayments;

module.exports.checkMoneyStalls = checkMoneyStalls;
