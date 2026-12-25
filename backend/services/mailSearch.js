'use strict';

/** Words looked for in mail, one rule for the Mail tab (routes/mailboxV2.js), the Vault and the assistant's mail list. */

const { typedWords, holdingWords, holdsWord } = require('../utils/typedWords');

const FIELDS = ['subject', 'display_title', 'sender_display', 'sender_business_name', 'preview_text', 'content',
  'mail_extracted->>summary'];

const holding = (query, words) => holdingWords(query, words, FIELDS);

/**
 * After a letter's sender is named as people see them now (their Local Profile): a letter a person sent still counts only
 * by the name they show, so no one finds a sender by a name they no longer show.
 */
function stillHolds(item, words) {
  if (!item.sender_user_id) return true;
  const texts = [item.sender_display, item.subject, item.display_title, item.preview_text, item.content, item.mail_extracted?.summary];
  return words.every((word) => holdsWord(texts, word));
}

module.exports = { typedWords, holding, stillHolds };
