'use strict';

/**
 * The Home Money Check's yearly watch: tells a house's confirmed owner, once for each year of county values, when the
 * county values their home high beside what their state's boards count (data/appealPrograms.js `evidence`,
 * propertyRecords/similarHomes.js):
 *   - similar houses on its street, everywhere but where boards go by sales;
 *   - in Washington, what similar houses sold for, and only where those sales are evidence enough for a packet (`points_lower`), since
 *     the street doesn't count there (the founder's decision of December 26, 2026). Sales keep coming in all year, so nobody is told
 *     once the year's value is past questioning. It opens Tax appeal, which says the same; Place's money page compares with the street.
 * A county's new roll reaches a Home through its release, so the week it arrives is the week the owner hears. Nothing is said for a home
 * that isn't high, and nothing twice for the same year: the notification's own key is the claim, so several servers running this send one.
 *
 * Only in counties with similar homes switched on, and only to the owner whose ownership is confirmed, as on Place.
 * Words state the county's figures: never "you should appeal", never a saving.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const config = require('../config/propertyRecords');
const router = require('./propertyRecords/router');
const homeRecords = require('./propertyRecords/homeRecord');
const similarHomes = require('./propertyRecords/similarHomes');
const notificationService = require('./notificationService');
const { stateCode } = require('./propertyRecords/addressKey');
const { appealForState, appealFor, lastFilingDay, todayIn50States } = require('../data/appealPrograms');

const BATCH_SIZE = 500;
const HOME_SELECT = 'id, owner_id, ownership_state, address, address2, city, state, zipcode, niche_data';

// This job is in no hurry: a sales comparison reads more of the index than a screen waits for.
const WAIT_MS = 5000;

const goesBySales = (home) => appealForState(stateCode(home.state))?.evidence?.goes_by === 'sales';

/** The comparison to tell an owner about, or null: it isn't high, or it is too late to question it. */
async function highBeside(home) {
  const copy = await homeRecords.liveCopy(home);
  if (!goesBySales(home)) {
    const found = await similarHomes.forHome(home, copy);
    return found?.stance === 'above' ? found : null;
  }
  const found = await similarHomes.forHome(home, copy, { sales: true, waitMs: WAIT_MS });
  if (!found?.sales?.points_lower) return null;
  const last = lastFilingDay(appealFor(stateCode(home.state), copy.jurisdiction), Number(String(found.value_date).slice(0, 4)));
  return last && last < todayIn50States() ? null : found;
}

/** What the owner is told, from the comparison. Pure, so its words can be read without a database. Never a sale's price. */
function notice(home, found) {
  const year = found.value_year ? `${found.value_year} ` : '';
  const beside = found.sales || found;
  return {
    userId: home.owner_id,
    type: 'property_tax_check',
    title: found.sales ? 'The county values your home above recent sales' : 'The county values your home above similar homes',
    body: found.sales
      ? `The county's ${year}value for your home is ${beside.pct}% above the typical price of ${beside.homes} similar homes sold nearby, per square foot. See the comparison and the date to file.`
      : `The county's ${year}value for your home is ${beside.pct}% above similar homes on your street, per square foot. See the comparison.`,
    icon: '🏛️',
    // Both open the same page on the phones and the web: Tax appeal for this home, or Place's money page (as the rate watch's).
    link: found.sales ? `/tax-appeal?home=${home.id}` : '/place?section=money',
    metadata: { home_id: home.id, value_year: found.value_year || null, pct: beside.pct, homes: beside.homes },
    idempotencyKey: `property_tax_check:${home.id}:${home.owner_id}:${found.value_year || 'year'}`,
  };
}

/**
 * Looks at every confirmed owner's house in the switched-on counties and tells the ones the county values high.
 * @returns {Promise<{homes: number, above: number, told: number}>}
 */
async function evaluate() {
  const counties = config.enabled() ? router.similarHomesCounties() : [];
  if (!counties.length) return { homes: 0, above: 0, told: 0 };
  let homes = 0;
  let above = 0;
  let told = 0;
  // Paged by id: an unpaged read stops at the server's row cap and would leave the rest out without a word.
  for (let after = null; ;) {
    let query = supabaseAdmin.from('Home').select(HOME_SELECT)
      .not('owner_id', 'is', null)
      .eq('ownership_state', 'owner_verified')
      .in('niche_data->property_record->>jurisdiction', counties)
      .order('id', { ascending: true })
      .limit(BATCH_SIZE);
    if (after) query = query.gt('id', after);
    const { data: page, error } = await query;
    if (error) {
      logger.warn('propertyTaxWatch: scan failed', { error: error.message });
      break;
    }
    for (const home of page || []) {
      homes += 1;
      const found = await highBeside(home);
      if (!found) continue;
      above += 1;
      // Null when this year's notice was already written (or the owner turned home reminders off).
      if (await notificationService.createNotification(notice(home, found))) told += 1;
    }
    if (!page || page.length < BATCH_SIZE) break;
    after = page[page.length - 1].id;
  }
  logger.info('propertyTaxWatch: evaluation complete', { counties: counties.length, homes, above, told });
  return { homes, above, told };
}

module.exports = { evaluate, notice };
