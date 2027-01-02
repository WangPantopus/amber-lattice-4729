/**
 * The fields of a membership's Stripe objects that moved in Stripe's 2025 API (the one this SDK speaks; an event comes in the
 * version set for its webhook). Each is read here in both forms, and nowhere else.
 */
const idOf = (value) => (value && typeof value === 'object' ? value.id : value) || null;

/** The subscription an invoice bills, or null. */
const subscriptionOf = (invoice) => idOf(invoice?.subscription) || idOf(invoice?.parent?.subscription_details?.subscription);

/** The period a subscription is in, in Stripe's seconds: { start, end }, or null. Now on its item. */
function periodOf(subscription) {
  const from = subscription?.current_period_end ? subscription : subscription?.items?.data?.[0];
  return from?.current_period_start && from.current_period_end ? { start: from.current_period_start, end: from.current_period_end } : null;
}

/** What a subscription costs for a period, in cents, or null: what it was sold for, whatever its level costs today. */
const priceOf = (subscription) => subscription?.items?.data?.[0]?.price?.unit_amount ?? null;

/**
 * The period an invoice pays for: its subscription's own line. Null when it has none (an upgrade bills only the difference).
 * Never the invoice's own period_start and period_end, which look one period back.
 */
function periodPaid(invoice) {
  const lines = (invoice?.lines?.data || []).filter((line) => {
    const item = line.parent?.subscription_item_details;
    return item ? !item.proration : line.type === 'subscription' && !line.proration;
  }).filter((line) => line.period?.start && line.period.end);
  return lines.length ? lines.reduce((a, b) => (b.period.end > a.period.end ? b : a)).period : null;
}

/** What an invoice was paid with: { payment_intent }, or { charge } where there is no intent, or null. */
async function paymentOf(stripe, invoice, opts) {
  let paid = [invoice];
  if (!invoice.payment_intent && !invoice.charge) {
    const { data } = await stripe.invoicePayments.list({ invoice: invoice.id, status: 'paid', limit: 10 }, opts);
    paid = data.map((one) => one.payment);
  }
  for (const key of ['payment_intent', 'charge']) {
    const one = paid.find((payment) => payment?.[key]);
    if (one) return { [key]: idOf(one[key]) };
  }
  return null;
}

/**
 * The subscription a charge paid for, or null. Only for a connected account, where memberships are billed: for the platform's own
 * charges (tasks, orders) Stripe isn't asked at all.
 */
async function subscriptionOfCharge(stripe, charge, opts) {
  if (!opts?.stripeAccount) return null;
  let invoiceId = idOf(charge?.invoice);
  const intent = idOf(charge?.payment_intent);
  if (!invoiceId && intent) {
    const { data } = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: intent }, limit: 10 }, opts);
    invoiceId = idOf(data.find((one) => one.invoice)?.invoice);
  }
  if (!invoiceId) return null;
  const subscriptionId = subscriptionOf(await stripe.invoices.retrieve(invoiceId, opts));
  return subscriptionId ? stripe.subscriptions.retrieve(subscriptionId, opts) : null;
}

module.exports = { subscriptionOf, periodOf, priceOf, periodPaid, paymentOf, subscriptionOfCharge };
