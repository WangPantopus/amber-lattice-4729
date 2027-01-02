'use strict';

/**
 * Whether somebody changed what a card in the chat proposed before they said yes, for the scorecard (services/ai/scorecard.js). Of the cards with a
 * button only the one that starts a deal (`deal_start`, ai/dealTools.js) can be changed: "Adjust preferences" opens its terms in the sheet, and what is
 * turned on there is a preview of its own. Every other button does exactly what its card says.
 *
 * Kept is one word with the chat's card ("AgentStep".result.edited): true or false. Never which field, and never the old or the new value. A card
 * without it was said yes to before this was kept, or it couldn't be told.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const CHAT_CARD = 'deal_start';
const TRIES = 3;
const HOUR_MS = 60 * 60 * 1000;

// The sheet sends the names in `said` back with each preview, in every app (19-short-sheet-contract.md, section 3). The card it was opened from goes
// along as one more of them: 37 letters, where a name may have 40.
const MARK = /^card:([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/;
const markOf = (cardId) => `card:${cardId.toLowerCase().replace(/-/g, '')}`;
const cardIn = (said = []) => said.map((name) => MARK.exec(name)).filter(Boolean).map((found) => found.slice(1).join('-'))[0] || null;

/** A value without what makes no difference: spaces, capitals, "5" for 5, how a time is written, the order of a list, and empty for not said. */
function plain(value) {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const text = value.trim().replace(/\s+/g, ' ').toLowerCase();
    if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
    return /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}/.test(text) && Number.isFinite(Date.parse(text)) ? Date.parse(text) : text || null;
  }
  if (Array.isArray(value)) {
    const items = value.map(plain).filter((item) => item !== null).map((item) => JSON.stringify(item)).sort();
    return items.length ? items : null;
  }
  if (typeof value !== 'object') return value;
  const fields = Object.keys(value).sort().map((key) => [key, plain(value[key])]).filter(([, item]) => item !== null);
  return fields.length ? fields : null;
}

const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));
/** The end that is filled in for who names none moves with the clock while the sheet is open. A search for work ends with a day, by the phone's own clock. */
const sameEnd = (role) => (a, b) => same(a, b) || Math.abs(Date.parse(a) - Date.parse(b)) < (role === 'helper' ? 12 : 1) * HOUR_MS;

/** Whether a deal says something else than the card did. `fields`: what a person can say in the sheet. */
const differs = (before, after, fields) => Boolean(after.repeat) !== Boolean(before.repeat) || Boolean(after.share_home) !== Boolean(before.share_home)
  || fields.some((field) => field !== 'learned' && !(field === 'until' ? sameEnd(before.terms.role) : same)(before.terms[field], after.terms[field]));

/**
 * After a yes: notes it with the card in the chat that it came from, if there is one. `card`: the preview that was said yes to, as it was read. `read`:
 * reads another preview of this person. The first yes stands. It never throws, and nothing waits for what it couldn't note.
 */
async function noteYes(userId, card, { fields, read }) {
  try {
    const { deal, id } = card.payload;
    const from = deal.from_card && deal.from_card !== id ? deal.from_card : null;
    // Used or gone: what it said isn't there any more, so nobody can tell.
    const before = from ? (await read(userId, from))?.payload?.deal : deal;
    if (!before?.terms) return;
    const edited = from ? differs(before, deal, fields) : false;
    for (let i = 0; i < TRIES; i++) {
      const { data, error } = await supabaseAdmin.from('AgentStep').select('id, result, updated_at').eq('user_id', userId).eq('type', 'proposal').eq('name', CHAT_CARD)
        .contains('payload', { actions: [{ request: { body: { card_id: from || id } } }] }).limit(1);
      if (error) throw new Error(error.message);
      const [step] = data;
      if (!step || typeof step.result?.edited === 'boolean') return;
      // The app reports the same press at this moment (ai/cardState.js): written only over what was read, neither loses the other's.
      const saved = await supabaseAdmin.from('AgentStep').update({ result: { ...(step.result || {}), edited }, updated_at: new Date().toISOString() })
        .eq('id', step.id).eq('updated_at', step.updated_at).select('id');
      if (saved.error) throw new Error(saved.error.message);
      if (saved.data.length) return;
    }
    throw new Error('the card kept changing');
  } catch (err) {
    logger.warn('deals.edit_not_noted', { userId, error: err.message });
  }
}

module.exports = { markOf, cardIn, noteYes, CHAT_CARD };
