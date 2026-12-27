/**
 * What the apps read about a piece of mail (Mail tab, SRV-2): what object it is (`kind`), whether Pantopus sent it,
 * its postmark, whether it waits on the Counter, and the "Pantopus read this for you" note (`summary`). Every list,
 * search row and detail route answers pieces through present(), so the three apps draw the same piece the same way.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { localDate, FALLBACK_TIME_ZONE } = require('./mailDelivery');
const holidayCards = require('./holidayCards');

const KINDS = ['letter', 'bill', 'notice', 'postcard', 'booklet', 'parcel', 'bundle'];

// mail_extracted keys only the server writes: the kept note, Pantopus's mark, the postmark town, the private
// enclosures, a Christmas card, a reply to one and the reports that share a card (memories contract section 2). A
// sender's own extractedData never sets them (the send route strips them).
const SERVER_EXTRACTED_KEYS = ['summary', 'summary_source', 'summary_at', 'ai_summary', 'from_pantopus', 'postmark_town',
  'enclosures', 'pantopus_letter', 'invoice_bill', 'vacation_hold_id', 'natural_delivered_at', 'vacation_bundle_hold_id',
  'card', 'card_reply', 'reports', 'letter_actions'];

/** A sender's extractedData without the keys only the server writes. */
function withoutServerKeys(extracted) {
  if (!extracted || typeof extracted !== 'object' || Array.isArray(extracted)) return extracted;
  return Object.fromEntries(Object.entries(extracted).filter(([key]) => !SERVER_EXTRACTED_KEYS.includes(key)));
}

/**
 * The object a piece is drawn as, from the stored type fields: its physical object first (bundle, parcel, booklet,
 * postcard), then what it says (a bill, from an invoice or a statement; a notice), else a letter. Promotions and ads
 * are postcards. Certified mail is drawn as what it is (certified signing stays with mail_extras).
 */
function kindOf(mail) {
  const object = mail?.mail_object_type;
  const type = mail?.type;
  const mailType = mail?.mail_type;
  if (object === 'bundle') return 'bundle';
  if (object === 'package' || type === 'package') return 'parcel';
  if (object === 'booklet' || type === 'newsletter' || mailType === 'book') return 'booklet';
  if (object === 'postcard' || type === 'ad' || type === 'promotion' || mailType === 'promotion') return 'postcard';
  if (mail?.invoice_id || type === 'bill' || type === 'statement' || mailType === 'bill') return 'bill';
  if (type === 'notice' || mailType === 'notice') return 'notice';
  return 'letter';
}

/** Sent by Pantopus itself (services/pantopusLetters marks them); a person or business can never set this. */
function fromPantopus(mail) {
  return mail?.mail_extracted?.from_pantopus === true && !mail.sender_user_id && !mail.sender_entity_id;
}

// "PO Box 1201, Vancouver, WA 98668" → "Vancouver". A writer may name the town itself (mail_extracted.postmark_town).
function postmarkTown(mail) {
  const named = mail?.mail_extracted?.postmark_town;
  if (typeof named === 'string' && named.trim()) return named.trim().slice(0, 80);
  const match = /,\s*([^,]+?),\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\s*$/.exec(String(mail?.sender_address || ''));
  return match ? match[1].trim().slice(0, 80) : null;
}

/**
 * A piece that came from a Local Offer (Wave E), so a list can call it what it is instead of by the object it is drawn
 * as: a coupon saved to the Vault, or the receipt of an order paid with one. { kind: 'coupon' | 'receipt', label,
 * delivery_id }; null on anything else. `delivery_id` opens the live offer (GET /api/mailbox/v2/offers/:deliveryId).
 */
function localOfferOf(mail) {
  if (!mail?.campaign_delivery_id) return null;
  if (mail.type === 'coupon') return { kind: 'coupon', label: 'Coupon', delivery_id: mail.campaign_delivery_id };
  if (mail.type === 'receipt') return { kind: 'receipt', label: 'Receipt', delivery_id: mail.campaign_delivery_id };
  return null;
}

/** The buttons under a letter Pantopus wrote ({ label, href }, each an address in the app); null on anything else. */
function letterActions(mail) {
  if (!fromPantopus(mail) || !Array.isArray(mail.mail_extracted.letter_actions)) return null;
  const actions = mail.mail_extracted.letter_actions
    .filter((a) => typeof a?.label === 'string' && typeof a?.href === 'string' && a.href.startsWith('/app/'))
    .map((a) => ({ label: a.label.slice(0, 60), href: a.href }));
  return actions.length ? actions : null;
}

/** On the Counter: waiting in the box (delivered or opened, not archived) and due, or put there by someone. */
function onCounter(mail) {
  if (!['delivered', 'opened'].includes(mail?.lifecycle || 'delivered')) return false;
  if (mail.archived || mail.deleted_at) return false;
  return mail.action_required === true || Boolean(mail.due_date);
}

/** Key facts as { label, value } pairs, whichever way they were stored ({ field, value } from the summarizer). */
function keyFacts(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.map((fact) => ({
    label: String(fact?.label ?? fact?.field ?? '').trim(),
    value: String(fact?.value ?? '').trim(),
  })).filter((fact) => fact.label && fact.value).slice(0, 8);
}

/** "Pantopus read this for you": the stored note, or null (the apps then draw no note). */
function summaryOf(mail) {
  const text = mail?.mail_extracted?.summary;
  if (typeof text !== 'string' || !text.trim()) return null;
  return { text: text.trim(), key_facts: keyFacts(mail.key_facts) };
}

/**
 * The piece with the fields the apps read added. `timeZone` is the viewer's mailbox zone (the postmark's date).
 * Existing fields are kept as they are, so older app builds read the same piece.
 */
function present(mail, { timeZone = FALLBACK_TIME_ZONE } = {}) {
  if (!mail) return mail;
  const posted = mail.created_at || mail.delivered_at;
  // card_signature, card_media and card_photo_covered only carry a card's signature, photo and voice to cardView (GET
  // /api/mailbox/:id); apps read them under card. Which reports share a card is the server's and the admins' alone.
  // card_travel carries a travelling card's view to cardView the same way (services/cardTravel readerView).
  // card_joined_for says the reader joined for this card (holidayCards.joinedFor), the same way.
  // card_front_thumb carries a photo card's front for a list to cardView the same way (holidayCardMedia.frontThumbs).
  const { card_signature: _signature, card_media: _media, card_photo_covered: _covered, card_travel: _travel,
    card_joined_for: _joinedFor, card_send_thank_you: _sendThankYou, card_front_thumb: _frontThumb, ...rest } = mail;
  if (rest.mail_extracted?.reports) {
    const { reports: _reports, ...extracted } = rest.mail_extracted;
    rest.mail_extracted = extracted;
  }
  // The mark that a card carries its own photo or voice (it spent a bought stamp) is the server's alone: a sealed card
  // never says what's inside. So is where a card by email's email got to (services/cardEmail).
  // A travelling card's stored journey (its parent's id, who heard of it) is the server's too: apps read card.travel.
  // The same goes for the marks of a card on one of its sender's free photo or voice cards (media_free and how many
  // they have, media_free_limit), and the day a right-away card counts for (instant_day); the card round of November 28.
  // And the mark that its reader uncovered a photo card's photo (photo_uncovered; holidayCardMedia.noteUncovered), and
  // that a card by link took no stamp (free_link): what it cost its sender is theirs to know.
  if (rest.mail_extracted?.card?.media_stamp !== undefined || rest.mail_extracted?.card?.email !== undefined
    || rest.mail_extracted?.card?.travel !== undefined || rest.mail_extracted?.card?.media_free !== undefined
    || rest.mail_extracted?.card?.instant_day !== undefined || rest.mail_extracted?.card?.photo_uncovered !== undefined
    || rest.mail_extracted?.card?.free_link !== undefined) {
    const { media_stamp: _mediaStamp, media_free: _mediaFree, media_free_limit: _mediaFreeLimit, instant_day: _instantDay,
      email: _email, travel: _storedTravel, photo_uncovered: _photoUncovered, free_link: _freeLink, ...card } = rest.mail_extracted.card;
    rest.mail_extracted = { ...rest.mail_extracted, card };
  }
  return {
    ...rest,
    kind: kindOf(mail),
    from_pantopus: fromPantopus(mail),
    postmark: { town: postmarkTown(mail), date: posted ? localDate(new Date(posted), timeZone) : null },
    on_counter: onCounter(mail),
    summary: summaryOf(mail),
    // A saved coupon or a coupon order's receipt (Wave E): what to call it and the offer it came from. The key is
    // there only on such a piece, so every other piece reads exactly as before.
    ...(localOfferOf(mail) ? { local_offer: localOfferOf(mail) } : {}),
    // The buttons under Pantopus's own letter (the owner's week); the key is there only on such a piece.
    ...(letterActions(mail) ? { letter_actions: letterActions(mail) } : {}),
    // A Christmas card: its picture, caption and year, and whether it's still sealed (services/holidayCards).
    card: holidayCards.cardView(mail),
    // A reply to one (card_replies): the card it answers, drawn on the same picture; null on anything else.
    card_reply: holidayCards.replyView(mail),
  };
}

/**
 * Pieces with the label of the bundle they came in (`bundle_label`, read from the bundle; SRV-5). A bundle is one piece
 * in Incoming; the Counter, Vault, Archived, search and the bundle's own detail list its pieces on their own, and the
 * label says which bundle each one came in. Answers new objects; never throws (a failed read leaves the label as stored).
 */
async function withBundleLabels(pieces) {
  const list = Array.isArray(pieces) ? pieces : [pieces];
  const ids = [...new Set(list.filter((p) => p?.bundle_id && !p.bundle_label).map((p) => p.bundle_id))];
  if (!ids.length) return pieces;
  let labels = new Map();
  try {
    const { data, error } = await supabaseAdmin.from('Mail').select('id, bundle_label, subject').in('id', ids);
    if (error) throw new Error(error.message);
    labels = new Map((data || []).map((b) => [b.id, b.bundle_label || b.subject || null]));
  } catch (error) {
    logger.warn('Bundle labels not read', { error: error.message });
  }
  const out = list.map((p) => (p?.bundle_id && !p.bundle_label && labels.get(p.bundle_id)
    ? { ...p, bundle_label: labels.get(p.bundle_id) } : p));
  return Array.isArray(pieces) ? out : out[0];
}

module.exports = { KINDS, SERVER_EXTRACTED_KEYS, withoutServerKeys, kindOf, fromPantopus, postmarkTown, onCounter, keyFacts,
  summaryOf, present, withBundleLabels };
