'use strict';

/**
 * Somebody deletes their account with bills unpaid. Each stays with whoever sent it, without the person (the database does that as
 * the account goes), and its sender hears once that it can't be paid any more. Never who it was, nor that an account was closed.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const UNPAID = ['sent', 'viewed', 'overdue'];

/**
 * Which bills stay with whoever sent them, and of which that sender hears. One rule in two places: here, and
 * keep_unpaid_bills_of_deleted_user (migration 20261231130748), which keeps them. Change both.
 *   Unpaid (sent, viewed, overdue), and
 *   sent by a business (an invoice, a payment link, a check it sent for a plan) or asked for by a person;
 *   never a quote's deposit, a street day's card hold, a counter payment or a Pay the person started themselves.
 */
const stays = (bill) => UNPAID.includes(bill.status) && !bill.crew_day_booking_id && bill.quote_part !== 'deposit'
  && (bill.plan_post_id ? bill.started_by === 'business' : ['invoice', 'pay_link', 'person_request'].includes(bill.way_in || 'invoice'));

/**
 * Read before, while the bills are there; `finish` is for once the account is gone.
 * @returns {Promise<{ ids: Set<string>, finish: (told?: Set<string>) => Promise<void> }>} told: bills already spoken of, in
 *   the notice of the job they are for
 */
async function ofLeaving(userId) {
  const bills = (await shared.readAllRows((from, to) => supabaseAdmin.from('BusinessInvoice')
    .select('id, business_user_id, total_cents, line_items, memo, due_date, created_at, status, way_in, started_by, plan_post_id, crew_day_booking_id, quote_part', { count: 'exact' })
    .eq('recipient_user_id', userId).in('status', UNPAID).order('id').range(from, to))).filter(stays);
  return {
    ids: new Set(bills.map((bill) => bill.id)),
    finish: async (told = new Set()) => {
      const { DateTime } = require('luxon');
      const moneyCards = require('../moneyCards');
      for (const bill of bills) {
        /* eslint-disable no-await-in-loop -- a person's few bills */
        // The team's notice that it is overdue began with the person's name (overdueInvoices.tellBusiness).
        const { error } = await supabaseAdmin.from('Notification').update({ title: `A ${shared.money(bill.total_cents)} invoice is overdue` })
          .eq('type', 'invoice_overdue').eq('metadata->>invoice_id', bill.id);
        if (error) logger.warn('leavingBills.name_left_in_notice', { invoiceId: bill.id, error: error.message });
        if (told.has(bill.id)) continue;
        try {
          const zone = await shared.businessClock(bill.business_user_id);
          const sent = DateTime.fromISO(bill.created_at, { zone }).setLocale('en-US').toFormat('LLL d, yyyy');
          const due = bill.due_date ? `, due ${DateTime.fromISO(bill.due_date, { zone: 'utc' }).setLocale('en-US').toFormat('LLL d, yyyy')}` : '';
          const title = moneyCards.unpayableText(bill);
          const body = `${[moneyCards.whatFor(bill), shared.money(bill.total_cents)].filter(Boolean).join(', ')}, sent ${sent}${due}.`;
          if (bill.way_in === 'person_request') {
            await require('../moneyRequests').tellUnpayable(bill, { title, body });
          } else {
            await require('../businessNotifications').notifyBusinessTeam(bill.business_user_id, {
              permissions: ['finance.view'],
              type: 'invoice_unpayable',
              title,
              body,
              icon: '🧾',
              link: `/app/businesses/${bill.business_user_id}/dashboard?tab=money`,
              metadata: { business_id: bill.business_user_id, amount_cents: bill.total_cents },
              idempotencyKeyPrefix: `invoice-unpayable:${bill.id}`,
              orThrow: true,
            });
          }
        } catch (err) {
          logger.warn('leavingBills.notice_skipped', { invoiceId: bill.id, error: err.message });
        }
        /* eslint-enable no-await-in-loop */
      }
    },
  };
}

module.exports = { ofLeaving, stays };
