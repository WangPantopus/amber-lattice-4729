'use strict';

/**
 * The kinds of business a household can ask for (Wave E): a fixed, listed set, so the settings sheet can offer them
 * and a choice always means the same thing.
 *
 * They are the business map's groups (services/businessCatalog/groups.js): a business's own free-text categories
 * ("Bakery", "coffee shop", "plumbing") fold into one or more of thirteen keys, and a household's
 * `preferred_categories` holds those keys. A business with no category, or one that folds nowhere, is 'other'.
 */

const { GROUPS, LABELS, groupOfCode } = require('../businessCatalog/groups');

const OTHER_LABEL = 'Other local businesses';

/** [{ key, label }], in the order the sheet lists them. */
const OPTIONS = Object.freeze(GROUPS.map((key) => Object.freeze({ key, label: LABELS[key] || OTHER_LABEL })));
const KEYS = Object.freeze(OPTIONS.map((option) => option.key));

/** The keys a business belongs to, from its own categories: every group one of them folds into, else ['other']. */
function groupsOfBusiness(categories) {
  const found = new Set();
  for (const category of Array.isArray(categories) ? categories : []) {
    const group = groupOfCode(category);
    if (group && group !== 'other') found.add(group);
  }
  return found.size ? [...found] : ['other'];
}

/** A household's saved choice as keys: anything that isn't a listed key is dropped. */
function validKeys(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((key) => KEYS.includes(key)))];
}

module.exports = { OPTIONS, KEYS, groupsOfBusiness, validKeys };
