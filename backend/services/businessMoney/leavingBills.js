'use strict';

/**
 * Somebody deletes their account, and the bills they haven't paid go with it: each business hears once of every one that
 * it sent them. Never who it was, nor that an account was closed.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const UNPAID = ['sent', 'viewed', 'overdue'];

/** One the business sent: as overdueInvoices', and a check it sent for a plan. Never what the person started, or a person's own request. */
const sentByBusiness = (bill) => !bill.crew_day_booking_id && bill.quote_part !== 'deposit'
  && (bill.plan_post_id ? bill.started_by === 'business' : [null, 'invoice', 'pay_link'].includes(bill.way_in));

/**
 * Read before, while the bills are there; `finish` is for once the account is gone.
 * @returns {Promise<{ ids: Set<string>, finish: (told?: Set<string>) => Promise<void> }>} told: bills already spoken of, in
 *   the notice of the job they are for
 */
async function ofLeaving(userId) {
  const bills = (await shared.readAllRows((from, to) => supabaseAdmin.from('BusinessInvoice')
    .select('id, business_user_id, total_cents, line_items, memo, due_date, created_at, way_in, started_by, plan_post_id, crew_day_booking_id, quote_part', { count: 'exact' })
    .eq('recipient_user_id', userId).in('status', UNPAID).order('id').range(from, to))).filter(sentByBusiness);
  return {
    ids: new Set(bills.map((bill) => bill.id)),
    finish: async (told = new Set()) => {
      const { DateTime } = require('luxon');
      for (const bill of bills.filter((one) => !told.has(one.id))) {
        /* eslint-disable no-await-in-loop -- a person's few bills */
        try {
          const zone = await shared.businessClock(bill.business_user_id);
          const sent = DateTime.fromISO(bill.created_at, { zone }).setLocale('en-US').toFormat('LLL d, yyyy');
          const due = bill.due_date ? `, due ${DateTime.fromISO(bill.due_date, { zone: 'utc' }).setLocale('en-US').toFormat('LLL d, yyyy')}` : '';
          await require('../businessNotifications').notifyBusinessTeam(bill.business_user_id, {
            permissions: ['finance.view'],
            type: 'invoice_unpayable',
            title: 'This bill can\'t be paid through Pantopus any more',
            body: `${[require('../moneyCards').whatFor(bill), shared.money(bill.total_cents)].filter(Boolean).join(', ')}, sent ${sent}${due}.`,
            icon: '🧾',
            link: `/app/businesses/${bill.business_user_id}/dashboard?tab=money`,
            metadata: { business_id: bill.business_user_id, amount_cents: bill.total_cents },
            idempotencyKeyPrefix: `invoice-unpayable:${bill.id}`,
            orThrow: true,
          });
        } catch (err) {
          logger.warn('leavingBills.notice_skipped', { invoiceId: bill.id, error: err.message });
        }
        /* eslint-enable no-await-in-loop */
      }
    },
  };
}

module.exports = { ofLeaving };
