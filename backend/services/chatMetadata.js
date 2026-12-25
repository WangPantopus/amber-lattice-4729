/**
 * What a person's app may store with a message (`metadata` on POST /api/chat/messages).
 *
 * Everyone in the chat reads it back as it was sent, so nothing in it is trusted: only plain values the apps' cards
 * draw (text, numbers, true or false), and no address of a picture outside our own storage. A picture's address is
 * loaded as the message is drawn, so one on someone else's server would tell that server who read the message, when,
 * and from which IP address. An object where an app expects text used to break the whole conversation page on the web.
 *
 * `item` and `ask` (something in Pantopus sent or asked for) pass as small flat objects: the step that admits them
 * checks what they point to.
 */
const { publicFileKey } = require('./s3Service');

const MAX_KEYS = 40;
const MAX_TEXT = 2000;
const POINTERS = new Set(['item', 'ask']);
// Attached files carry a message's pictures. These two older names only ever held a loose address.
const NEVER = new Set(['image_url', 'image_urls', '__proto__', 'constructor', 'prototype']);

const plain = (value) => (typeof value === 'string' && value.length <= MAX_TEXT)
  || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean';

function plainFields(source) {
  return Object.fromEntries(Object.entries(source).slice(0, MAX_KEYS).filter(([key, value]) => !NEVER.has(key) && plain(value)));
}

function clientMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const kept = plainFields(metadata);
  // A shared listing shows its photo, which is a public file of ours.
  if (kept.imageUrl !== undefined && !(typeof kept.imageUrl === 'string' && publicFileKey(kept.imageUrl))) delete kept.imageUrl;
  for (const key of POINTERS) {
    const pointer = metadata[key];
    if (pointer && typeof pointer === 'object' && !Array.isArray(pointer)) kept[key] = plainFields(pointer);
  }
  return kept;
}

module.exports = { clientMetadata };
