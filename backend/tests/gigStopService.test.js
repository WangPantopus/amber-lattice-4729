const mockStripe = { paymentIntents: { retrieve: jest.fn(), cancel: jest.fn(), capture: jest.fn() }, charges: { retrieve: jest.fn() } };
// Nobody is being booked by Pantopus itself at that moment (services/deals/spend/taskBooking.js).
jest.mock('../services/deals/spend/taskBooking', () => ({ wish: jest.fn().mockResolvedValue(null), askedFor: jest.fn().mockResolvedValue(null) }));
jest.mock('../stripe/getStripeClient', () => ({ getStripeClient: () => mockStripe }));
jest.mock('../services/paymentRefundService', () => ({ create: jest.fn(), reconcile: jest.fn() }));
const db = require('./__mocks__/supabaseAdmin');
const refunds = require('../services/paymentRefundService');
const stop = require('../services/gigStopService');
const notifications = require('./__mocks__/notificationService');
const payment = { id: 'payment', gig_id: 'gig', payer_id: 'payer', payee_id: 'worker', amount_total: 1000,
  currency: 'USD', stripe_customer_id: 'cus_stop', stripe_payment_intent_id: 'pi_stop', metadata: {} };
const command = { gigId: 'gig', actorId: 'payer', sessionScope: 'a'.repeat(64), requestId: 'operation', action: 'cancel', expectedTerms: { amountCents: 1000 } };
const note = 'A synthetic change of plans — no personal information.';
const noteHash = require('node:crypto').createHash('sha256').update(note).digest('hex');
let data, intent, charge, handler;
const rpc = jest.fn(async (name, args) => handler(name, args));
beforeEach(() => {
  jest.clearAllMocks(); db.resetTables(); db.setRpcMock(rpc);
  data = { request: { id: 'operation', gig_id: 'gig', payment_id: 'payment', actor_id: 'payer', terms: command.expectedTerms,
    action: 'cancel', financial_action: 'release', state: 'pending' }, payment, canRetry: true };
  intent = { id: 'pi_stop', customer: 'cus_stop', amount: 1000, currency: 'usd', capture_method: 'manual', status: 'requires_capture',
    amount_received: 0, amount_capturable: 1000, latest_charge: 'ch_stop', metadata: { payer_id: 'payer', payee_id: 'worker', gig_id: 'gig' } };
  charge = { id: 'ch_stop', customer: 'cus_stop', payment_intent: 'pi_stop', amount: 1000, currency: 'usd', paid: true,
    captured: false, amount_captured: 0, refunded: false, amount_refunded: 0 };
  mockStripe.paymentIntents.retrieve.mockImplementation(async () => structuredClone(intent));
  mockStripe.charges.retrieve.mockImplementation(async () => structuredClone(charge));
  mockStripe.paymentIntents.cancel.mockImplementation(async () => { intent.status = 'canceled'; intent.amount_capturable = 0; return structuredClone(intent); });
  handler = async name => {
    if (['begin_gig_stop', 'read_gig_stop_request', 'check_gig_stop_current'].includes(name)) return { data };
    if (name === 'claim_gig_stop') { data.request.lease_id = 'lease'; return { data }; }
    if (name === 'record_gig_stop_evidence' || name === 'release_gig_stop_lease') return { data: true };
    if (name === 'finish_gig_stop') { data.request.state = 'completed'; data.request.receipt = { requestId: 'operation', financialStatus: 'released' }; return { data }; }
    throw new Error(`Unexpected ${name}`);
  };
});
test('exact hold release uses one durable original request and a fresh zero-capture receipt', async () => {
  expect(await stop.execute(command)).toMatchObject({ requestId: 'operation', status: 'completed', financialStatus: 'released', canRetry: false });
  expect(mockStripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_stop', { cancellation_reason: 'requested_by_customer' }, { idempotencyKey: 'gig-stop:operation:pi_stop' });
  expect(rpc).toHaveBeenCalledWith('record_gig_stop_evidence', expect.objectContaining({ p_proof: expect.objectContaining({ status: 'canceled', amount_received: 0, amount_captured: 0 }) }));
  expect(mockStripe.charges.retrieve).toHaveBeenCalledTimes(2);
});
test.each([['customer', 'cus_foreign'], ['payment_intent', 'pi_foreign'], ['amount', 900], ['currency', 'eur'],
  ['captured', true], ['amount_captured', 1], ['amount_captured', null], ['refunded', true]])('invalid Charge %s leaves the original task pending', async (key, value) => {
  charge[key] = value;
  expect(await stop.execute(command)).toMatchObject({ status: 'pending', financialStatus: 'release_pending', receipt: null });
  expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled(); expect(rpc).not.toHaveBeenCalledWith('finish_gig_stop', expect.anything());
});
test.each(['processing', 'succeeded'])('%s intent cannot be labeled released', async status => {
  intent.status = status; expect(await stop.execute(command)).toMatchObject({ status: 'pending' });
  expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test('current payer/worker/amount intent metadata binding precedes cancellation', async () => {
  intent.metadata.payee_id = 'other'; expect(await stop.execute(command)).toMatchObject({ status: 'pending' });
  expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test('provider offline retains the operation and no terminal receipt or notice is created', async () => {
  mockStripe.paymentIntents.cancel.mockRejectedValue(new Error('Offline'));
  expect(await stop.execute(command)).toMatchObject({ status: 'pending', receipt: null, canRetry: true });
  expect(rpc).toHaveBeenCalledWith('release_gig_stop_lease', expect.objectContaining({ p_request_id: 'operation', p_lease_id: 'lease' }));
  expect(rpc).not.toHaveBeenCalledWith('finish_gig_stop', expect.anything());
});
test('lost provider response is recovered from the same canceled intent without creating a refund', async () => {
  mockStripe.paymentIntents.cancel.mockImplementation(async () => { intent.status = 'canceled'; intent.amount_capturable = 0; throw new Error('Lost response'); });
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' }); expect(refunds.create).not.toHaveBeenCalled();
});
test('lost final database response returns the saved receipt on the next read', async () => {
  const base = handler; handler = async (name, args) => {
    const result = await base(name, args); return name === 'finish_gig_stop' ? { error: {} } : result;
  };
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' });
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' }); expect(mockStripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
});
test('current actor revocation at the locked lease prevents provider mutation', async () => {
  const base = handler; handler = async (name, args) => name === 'claim_gig_stop' ? { data: { error: 'FORBIDDEN' } } : base(name, args);
  await expect(stop.execute(command)).rejects.toMatchObject({ statusCode: 403 }); expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test('dispute while canceling retains exact provider evidence without a task-completion claim', async () => {
  const base = handler; handler = async (name, args) => name === 'finish_gig_stop' ? { data: { error: 'DISPUTED' } } : base(name, args);
  expect(await stop.execute(command)).toMatchObject({ status: 'pending', receipt: null });
  expect(rpc).toHaveBeenCalledWith('record_gig_stop_evidence', expect.anything());
});
test('cold terminal provider cancellation requires no new provider mutation', async () => {
  intent.status = 'canceled'; intent.amount_capturable = 0;
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' }); expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test.each(['requires_action', 'requires_payment_method', 'requires_confirmation'])('uncaptured %s with no Charge releases the exact existing intent', async status => {
  intent.status = status; intent.latest_charge = null; intent.amount_capturable = 0;
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' }); expect(mockStripe.charges.retrieve).not.toHaveBeenCalled();
});
test('legacy provider refund reporting on an uncaptured cancellation is accepted without claiming capture', async () => {
  intent.status = 'canceled'; intent.amount_capturable = 0; charge.refunded = true; charge.amount_refunded = 1000;
  expect(await stop.execute(command)).toMatchObject({ status: 'completed' }); expect(refunds.create).not.toHaveBeenCalled();
});
test('captured zero-fee stop uses the exact reserved policy refund and awaits its receipt', async () => {
  data.request.financial_action = 'refund';
  const base = handler; handler = async (name, args) => name === 'finish_gig_stop' ? { data } : base(name, args);
  refunds.create.mockResolvedValue({ success: false, refundRequest: { status: 'pending' } });
  expect(await stop.execute(command)).toMatchObject({ status: 'pending', financialStatus: 'refund_pending', receipt: null });
  expect(refunds.create).toHaveBeenCalledWith({ paymentId: 'payment', actorId: 'payer', actorMode: 'policy', requestId: 'operation', amount: null, reason: 'requested_by_customer', description: null });
  expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test('read status never calls provider or retries a pending refund', async () => {
  data.request.financial_action = 'refund'; expect(await stop.readRequest(command)).toMatchObject({ status: 'pending' });
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled(); expect(refunds.create).not.toHaveBeenCalled();
});
test('Other explanation binds the existing reason text while the receipt exposes only its fingerprint', async () => {
  data.request.state = 'completed'; data.request.reason = `other: ${note}`;
  data.request.receipt = { requestId: 'operation', financialStatus: 'released' };
  const result = await stop.execute({ ...command, reason: 'other', reasonNote: note, reasonNoteHash: noteHash });
  expect(rpc).toHaveBeenCalledWith('begin_gig_stop', expect.objectContaining({ p_reason: `other: ${note}` }));
  expect(result.request).toMatchObject({ reason: 'other', reasonNoteHash: noteHash });
  expect(JSON.stringify(result)).not.toContain(note);
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});
test('same-ID retry recovers the original explanation from the existing server record', async () => {
  data.request.state = 'completed'; data.request.reason = `other: ${note}`;
  data.request.receipt = { requestId: 'operation', financialStatus: 'released' };
  const result = await stop.execute({ ...command, reason: 'other', reasonNoteHash: noteHash });
  expect(rpc).toHaveBeenCalledWith('read_gig_stop_request', { p_gig_id: 'gig', p_actor_id: 'payer', p_request_id: 'operation' });
  expect(rpc).toHaveBeenCalledWith('begin_gig_stop', expect.objectContaining({ p_reason: `other: ${note}` }));
  expect(result.request.reasonNoteHash).toBe(noteHash);
});
test('a changed explanation fingerprint cannot resume or charge the original request', async () => {
  data.request.reason = `other: ${note}`;
  await expect(stop.execute({ ...command, reason: 'other', reasonNoteHash: 'b'.repeat(64) }))
    .rejects.toMatchObject({ code: 'STOP_REASON_CHANGED' });
  expect(rpc).not.toHaveBeenCalledWith('begin_gig_stop', expect.anything());
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});
test.each([
  { reason: 'changed_plans', reasonNote: note, reasonNoteHash: noteHash },
  { reason: 'other', reasonNote: note, reasonNoteHash: 'b'.repeat(64) },
  { reason: 'other', reasonNote: '', reasonNoteHash: noteHash },
  { reason: 'other', reasonNote: 'x'.repeat(1001), reasonNoteHash: noteHash },
])('invalid explanation is rejected before reservation: %j', async details => {
  await expect(stop.execute({ ...command, ...details })).rejects.toMatchObject({ code: 'STOP_REASON_INVALID' });
  expect(rpc).not.toHaveBeenCalled(); expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});
test('different active request is disclosed only as STOP_ACTIVE', async () => {
  handler = async () => ({ data: { error: 'STOP_ACTIVE', requestId: 'other' } });
  await expect(stop.execute(command)).rejects.toMatchObject({ code: 'STOP_ACTIVE', activeRequestId: 'other' });
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});
test('a fresh authorized session preserves the original request terms on explicit retry', async () => {
  expect(await stop.execute({ ...command, sessionScope: 'b'.repeat(64) })).toMatchObject({ requestId: 'operation' });
  expect(rpc).toHaveBeenCalledWith('begin_gig_stop', expect.objectContaining({ p_request_id: 'operation', p_session_scope: 'b'.repeat(64), p_expected: command.expectedTerms }));
});
test('a current denied retry returns local pending status without provider reads', async () => {
  data.canRetry = false; expect(await stop.execute(command)).toMatchObject({ status: 'pending', canRetry: false });
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled(); expect(refunds.create).not.toHaveBeenCalled();
});
test('background reconciliation records a hold that was canceled already without asking for it again', async () => {
  data.request.created_at = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  intent.status = 'canceled'; intent.amount_capturable = 0;
  const base = handler; handler = async (name, args) => name === 'claim_gig_stop_reconciliation' ? { data: [{ id: 'operation', actor_id: 'payer' }] } : base(name, args);
  expect(await stop.reconcilePending()).toEqual({ checked: 1, completed: 1 });
  expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled(); expect(refunds.create).not.toHaveBeenCalled();
});
test('background reconciliation observes a pending refund without creating or retrying a provider refund', async () => {
  data.request.financial_action = 'refund';
  const base = handler; handler = async (name, args) => name === 'claim_gig_stop_reconciliation' ? { data: [{ id: 'operation', actor_id: 'payer' }] }
    : name === 'finish_gig_stop' ? { data } : base(name, args);
  expect(await stop.reconcilePending()).toEqual({ checked: 1, completed: 0 }); expect(refunds.reconcile).toHaveBeenCalledWith('payment');
  expect(refunds.create).not.toHaveBeenCalled(); expect(mockStripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
describe('durable stop notice relay', () => {
  function delivery(eligible = true) {
    let claimed = false;
    handler = async name => {
      if (name === 'claim_gig_stop_delivery') { if (claimed) return { data: null }; claimed = true; return { data: { id: 'event', lease_id: 'lease' } }; }
      if (name === 'read_gig_stop_delivery') return { data: { eligible, notification: { id: 'original-notice', type: 'gig_cancelled' } } };
      if (name === 'finish_gig_stop_delivery') return { data: true };
      throw new Error(`Unexpected ${name}`);
    };
  }
  test('revoked or replaced task context suppresses a stored notice without transport', async () => {
    delivery(false); expect(await stop.deliverPending()).toEqual({ delivered: 0 });
    expect(notifications.deliverStoredGigNotification).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('finish_gig_stop_delivery', expect.objectContaining({ p_outcome: 'suppressed' }));
  });
  test.each([{}, { acceptedCount: 1 }, { acceptedCount: -1, unresolvedCount: 0 }, { acceptedCount: 1, unresolvedCount: 1 }])('unknown transport receipt retains the original notice: %j', async receipt => {
    delivery(); notifications.deliverStoredGigNotification.mockResolvedValue(receipt);
    expect(await stop.deliverPending()).toEqual({ delivered: 0 });
    expect(rpc).toHaveBeenCalledWith('finish_gig_stop_delivery', expect.objectContaining({ p_id: 'event', p_lease_id: 'lease', p_outcome: 'retry' }));
  });
  test('exact transport receipt acknowledges the original stored identity', async () => {
    delivery(); notifications.deliverStoredGigNotification.mockResolvedValue({ acceptedCount: 1, unresolvedCount: 0 });
    expect(await stop.deliverPending()).toEqual({ delivered: 1 });
    expect(notifications.deliverStoredGigNotification).toHaveBeenCalledWith({ id: 'original-notice', type: 'gig_cancelled' },
      { delivery: { p_kind: 'gig_stop', p_id: 'event', p_lease_id: 'lease' } });
  });
});
describe('reserved poster no-show fee recovery', () => {
  const reserved = extra => ({ ...payment, payment_type: 'gig_payment', amount_to_payee: 850, payment_status: 'capture_pending',
    capture_attempts: 1, metadata: { gig_fee: { kind: 'poster_no_show', state: 'pending', fee_cents: 250, released_cents: 750,
      actor_id: 'worker', request_id: 'reservation' } }, ...extra });
  let recorded;
  beforeEach(() => {
    db.seedTable('User', [{ id: 'worker', name: 'Synthetic worker' }]);
    recorded = null;
    handler = async (name, args) => {
      if (name === 'record_gig_fee_capture') {
        recorded = args;
        const charged = args.p_proof.status === 'succeeded';
        return { data: { reused: false, gig: { id: 'gig', user_id: 'payer', title: 'Synthetic task', status: 'cancelled' },
          payment: { ...reserved(), payment_status: charged ? 'captured_hold' : 'canceled',
            metadata: { gig_fee: charged ? { kind: 'poster_no_show', state: 'captured', fee_cents: 250, released_cents: 750 }
              : { kind: 'poster_no_show', state: 'not_charged', reason: 'HOLD_UNAVAILABLE', fee_cents: 0 } } } } };
      }
      if (name === 'prepare_gig_fee_capture') return { data: { error: 'FEE_BELOW_MINIMUM', incident: { id: 'incident' } } };
      throw new Error(`Unexpected ${name}`);
    };
  });
  test('a hold canceled after the webhook marked the payment canceled records not charged and notifies the poster once', async () => {
    db.seedTable('Payment', [reserved({ payment_status: 'canceled' })]);
    intent.status = 'canceled'; intent.amount_capturable = 0;
    const result = await stop.reconcileNoShowFee('payment');
    expect(result.outcome).toEqual({ status: 'not_charged', reason: 'HOLD_UNAVAILABLE', feeCents: 0 });
    expect(recorded).toEqual(expect.objectContaining({ p_payment_id: 'payment', p_actor_id: 'worker',
      p_proof: expect.objectContaining({ status: 'canceled', amount_received: 0, amount_captured: 0 }) }));
    expect(mockStripe.paymentIntents.capture).not.toHaveBeenCalled();
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'payer', type: 'no_show_reported',
      idempotencyKey: 'gig-no-show:gig:payer', body: 'Synthetic W. reported you as a no-show. This affects your reliability score.' }));
  });
  test('a webhook never captures a live reserved hold; the scheduled replay completes the same capture once', async () => {
    db.seedTable('Payment', [reserved()]);
    expect(await stop.reconcileNoShowFee('payment')).toBeNull();
    expect(mockStripe.paymentIntents.capture).not.toHaveBeenCalled(); expect(recorded).toBeNull();
    mockStripe.paymentIntents.capture.mockImplementation(async () => {
      Object.assign(intent, { status: 'succeeded', amount_received: 250, amount_capturable: 0 });
      Object.assign(charge, { captured: true, amount_captured: 250, disputed: false });
      return structuredClone(intent);
    });
    const result = await stop.reconcileNoShowFee('payment', { replay: true });
    expect(mockStripe.paymentIntents.capture).toHaveBeenCalledTimes(1);
    expect(mockStripe.paymentIntents.capture).toHaveBeenCalledWith('pi_stop', { amount_to_capture: 250 }, { idempotencyKey: 'gig-fee:payment:pi_stop' });
    expect(recorded.p_proof).toEqual(expect.objectContaining({ status: 'succeeded', amount_received: 250, amount_captured: 250, charge_amount: 1000 }));
    expect(result.outcome).toEqual({ status: 'charged', feeCents: 250, releasedCents: 750 });
    expect(notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'gig-no-show:gig:payer',
      body: 'Synthetic W. reported you as a no-show. No-show fee $2.50 charged · $7.50 released. This affects your reliability score.' }));
  });
  test.each([['captured_hold'], ['refunded_full']])('a recorded or unrelated %s payment is not recovered again', async status => {
    db.seedTable('Payment', [reserved({ payment_status: status })]);
    expect(await stop.reconcileNoShowFee('payment', { replay: true })).toBeNull();
    expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled(); expect(recorded).toBeNull();
  });
  test('a fee below the provider minimum is admitted without a reservation and keeps its single incident', async () => {
    expect(await stop.reserveNoShowFee({ gigId: 'gig', actorId: 'worker', feeCents: 38, description: 'Synthetic', evidenceUrls: ['a', 7] }))
      .toEqual({ belowMinimum: true, incident: { id: 'incident' } });
    expect(rpc).toHaveBeenCalledWith('prepare_gig_fee_capture', { p_gig_id: 'gig', p_actor_id: 'worker', p_fee_cents: 38,
      p_description: 'Synthetic', p_evidence_urls: ['a'] });
  });
});
