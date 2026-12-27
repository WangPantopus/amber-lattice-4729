'use strict';

/**
 * Why somebody cancels when that is nobody's business (docs/product/deal-agent/17-founder-review.md, 2.4): only Pantopus reads these. They have their own
 * list, so that whatever quotes a reason to the other side (marketplace/handover.js, reasonLine) can't know them, and the other side reads the same as
 * without a reason and as after a block: "This was canceled." The keys of the last two are the ones a task's stop has had all along.
 */

const REASONS = [['rather_not_say', 'I’d rather not say'], ['emergency', 'Personal or family emergency'], ['safety_concern', 'Safety concern']];
const KEYS = REASONS.map(([key]) => key);
const LINE = 'Only Pantopus sees this.';

/** The part of the sheet under the reasons that are told. `name`: the other one's first name. `none`: sent as no reason at all, where a list can't grow. */
const choices = (name, { none = [] } = {}) => ({
  line: LINE,
  choices: REASONS.map(([key, label]) => ({
    key: none.includes(key) ? null : key, label,
    // Blocking and reporting are the ones that exist, each with its own page.
    safety: key === 'safety_concern' ? { line: 'In danger? Call 911.', block: `Block ${name || 'them'}`, report: `Report ${name || 'them'}` } : null,
  })),
});
/** For the person at Pantopus who looks at it, or null. */
const forAdmin = (key) => { const found = REASONS.find(([one]) => one === key); return found ? `Said to Pantopus alone: ${found[1]}` : null; };

module.exports = { KEYS, choices, forAdmin };
