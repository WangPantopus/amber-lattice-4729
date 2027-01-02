'use strict';

/**
 * When a home's card would have to be asked anew, its household says so first. A hold can end before the money is taken (a
 * case that stays open for days), and a price can go down below what is held. Neither ever becomes a new hold or a charge by
 * itself: the visit waits (`payment_failed`, with one of WHY as its reason) until the household approves this sum on this card.
 *
 * Kept on the booking as `proposal.pay`: { by, held_cents, asked_at, approved, reminded_at, support_at }. It is written in the
 * same move that lets a hold go or lowers a price, so a server that stops halfway leaves no visit that looks as if its card
 * had never been held. `approved` { total_cents, payment_method_id, at } is the household's yes: for one sum, one card and one
 * charge that isn't refused.
 *
 * What the crew reads never has the reason. What was let go is only said once the payment company says so (money.holdsGone).
 */

const rules = require('./rules');
const cards = require('./cards');

const { CrewDayError, ENDED } = rules;
// Before the work: the hold went and nobody can say that its bank ended it. Its home confirms its card again.
const LOST = 'hold_lost';
// The home gave another card, and its bank took its time to end the earlier hold: the home confirms the new card before it is asked.
const CONFIRM = 'card_confirm';
// Its sales tax is another one since it reserved. Its home agrees to the new total, and until then no card is asked (./money.js, newTotal).
const TOTAL = 'total_changed';
// The same, and there is no room for the higher total: it can't be offered yet, and its home can give no card.
const ROOM = 'total_no_room';
/** It is Pantopus that has to look at it: its bank has taken the money, or hasn't answered for a while and staff were told. */
const lookedInto = (b) => Boolean(b?.proposal?.letting_go) && require('./lostHolds').remembered(b.proposal).some((one) => one.told_at || one.taken_cents);
/** The record alone says that a payment of this visit may still be under way: a claim, a yes or an earlier payment that waits for its bank, a hold being let go, or a tap whose end nobody has written down. */
const unfinished = (b) => Boolean(b.hold_claimed_at || b.charge_claimed_at || payOf(b)?.approved || firstOpen(b) || b.extra?.claim || ['letting_go', 'late_holds', 'try', 'claim'].some((key) => b.proposal?.[key]));
/** Its bank did answer: it has taken the money of a hold that was let go. Somebody at Pantopus decides about that, so no clock ends the visit and nobody says that nothing was charged. */
const bankTook = (b) => Boolean(b?.proposal) && require('./lostHolds').remembered(b.proposal).some((one) => one.taken_cents);
/** Before its work, or never done for money: what its bank took was taken too early. After the work the payment has its own words. */
const tookEarly = (b) => bankTook(b) && (!rules.workDone(b) || rules.doneFree(b));
/** That visit has ended, was missed, or gets another time: its home may not owe what was taken. Never of work that was done and has to be paid. */
const offItsDay = (b) => (!rules.workDone(b) || rules.doneFree(b)) && (ENDED.includes(b.status) || b.status === 'new_dates' || Boolean(b.missed_at || b.new_date_choice || b.proposal?.other_day) || !b.hold_state);
/** What its home reads while that lasts (the owner of payments, January 1): the sum its bank says it took, and no promise that nothing was charged. */
function tookText(b) {
  const cents = require('./lostHolds').remembered(b.proposal).reduce((sum, one) => sum + (one.taken_cents || 0), 0);
  return `Your bank already took the ${m(cents)} for this visit.${rules.workDone(b) ? '' : ' That\'s earlier than it should be.'} We're looking into it, and nothing more is charged for this visit meanwhile.${offItsDay(b) ? ' We give back what you don\'t owe.' : ''} `
    + `We'll write to you. Questions? Write to ${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}.`;
}
/** The same for finished work: its charge waits, for an open report or for somebody here, and its bank has the money already. */
function tookInCase(b) {
  const cents = require('./lostHolds').remembered(b.proposal).reduce((sum, one) => sum + (one.taken_cents || 0), 0);
  return `Your bank already took the ${m(cents)} for this visit. We're looking into it, and nothing more is charged ${b.problem_status === 'open' ? 'until your report is settled' : 'for this visit meanwhile'}. We'll write to you. Questions? Write to ${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}.`;
}
/** What its bank took too early went back to it, all of it. Kept for as long as the visit is: from then on nobody says that nothing was ever charged. */
const gaveBack = (b) => Boolean(b?.proposal?.gave_back);
/** No money of this visit was ever taken, and nothing of it is unknown: only of such visits anybody may read that nobody was charged. */
const untouched = (b) => !['paid', 'refunded'].includes(b.status) && !unfinished(b) && !bankTook(b) && !gaveBack(b) && !rules.extraHolds(b).some((hold) => hold.paid);
const BACK = 'The money that your bank took for this visit went back. Your bank can take a few days to show it.';
/** What was paid for extra work and is back, in cents: `gave_back.extras`, by its bill (./money.js, toldBack). Nothing where its bank took money too early as well (`early`): that has words for all of it. */
const extrasBack = (b) => (b?.proposal?.gave_back?.early ? 0 : Object.values(b?.proposal?.gave_back?.extras || {}).reduce((sum, cents) => sum + cents, 0));
const backText = (b) => (extrasBack(b) ? `${m(extrasBack(b))} was charged for extra work and went back to you. Your bank can take a few days to show it.` : BACK);
/** The visit couldn't be read again after its hold was let go (./bookings.js, readAfter). */
const UNREAD = 'We couldn\'t see yet what your bank did with the hold on your card. Your visit\'s page shows it as soon as we know.';
/** What a visit that ended says of money. */
const owes = (b) => (b.unread ? UNREAD : tookEarly(b) ? tookText(b) : apart(b) && !asksBank(b) ? `You owe nothing. ${nothing(b)}` : gaveBack(b) ? `You owe nothing. ${backText(b)}` : 'You owe nothing.');

// Words that say that no money moved, or that none will: a sentence of their own up to its full stop, or the end of another one.
/**
 * What a person wrote, inside a text of ours: a message, a note, a reason. It goes out as it was written, letter for letter. Only for a text that passes `truly`, which takes these marks
 * off again. They are no characters: nobody can type them.
 */
const OPEN = '\uFDD0';
const CLOSE = '\uFDD1';
const NAME = '\uFDD2';
const theirs = (text) => (text ? `${OPEN}${String(text).replace(/[\uFDD0-\uFDD2]/g, '')}${CLOSE}` : text);
const REST = `(?:[^.${OPEN}]|\\.(?=\\S))*?\\.(?=\\s|$)`;
const WAS = [new RegExp(`(?<=^|[.!?${CLOSE}] )Nothing (?:was|has been|(?:is|was) held or) charged(${REST})`, 'g'), /,? and (?:that )?nothing was charged(?=[.,])/g];
const IS = [new RegExp(`(?<=^|[.!?${CLOSE}] )(?:Nothing is charged|Until then nothing is charged|You (?:pay|owe) nothing|The charge is paused)(${REST})`, 'g'), /,? and (?:that )?(?:nothing is charged|you pay nothing|nobody was charged)(?: [^.,\uFDD0]*)?(?=[.,])/g];
// Of an earlier hold whose bank is silent. True until its bank says that it took the money, and not after that.
const NEVER = [new RegExp(`(?<=^|[.!?${CLOSE}] )(?:Your bank may still show a hold, but it will never be charged|If it still allows a hold, we let that go and never charge it)\\.(?=\\s|$)`, 'g')];
const drop = (text, patterns) => (patterns.some((one) => text.search(one) >= 0) ? patterns.reduce((left, one) => left.replace(one, (_all, rest) => {
  // "Nothing was held or charged, and your card is forgotten.": what follows is still true.
  const more = typeof rest === 'string' && /^, and (your .*)$/.exec(rest);
  return more ? `${more[1][0].toUpperCase()}${more[1].slice(1)}` : '';
}), text).replace(/ {2,}/g, ' ').trim() : text);
const SHORT = { took: 'Pantopus is looking into what your bank took.', asks: 'We\'re still asking your bank.', back: 'The money that your bank took went back.' };
/**
 * The one place that every text about a visit passes, on its page, in its notices and for its crew: whatever it says of its own matter, it never says that nothing was
 * charged when its bank took the money, hasn't answered about an earlier hold, or gave money back. Those words go, and what is true takes their place.
 * `who`: household; short, for a line with little room; or crew, staff too, who read only what is left: what a home's bank did isn't the crew's to know.
 * It looks at our own words alone. What a person wrote (`theirs`, and the `names` of the day and its crew) is set aside before, and put back as it was.
 */
function truly(b, text, who = 'household', names = []) {
  if (!text) return text;
  const kept = [];
  let ours = text.replace(new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`, 'g'), (_all, words) => `${OPEN}${kept.push(words) - 1}${CLOSE}`);
  // Only a name with a dot or with words about money in it can be taken for a sentence of ours. It isn't marked where it stands: the same text names it in a title too. It may stand within a sentence of ours, and goes with it. Another sign than for what somebody wrote, and a sign
  // for each, no number: a name that is a number is no part of the marks.
  const known = b?.proposal || b?.unread ? [...new Set(names.filter((name) => name && /\.|nothing |nobody |you (?:pay|owe) |charge is /i.test(name) && ours.includes(name)))].sort((a, z) => z.length - a.length) : [];
  known.forEach((name, at) => { ours = ours.split(new RegExp(`(${OPEN}\\d+${CLOSE}|${NAME}+${CLOSE})`)).map((part) => (part.startsWith(OPEN) || part.startsWith(NAME) ? part : part.split(name).join(`${NAME.repeat(at + 1)}${CLOSE}`))).join(''); });
  return (b?.proposal || b?.unread ? checked(b, ours, who) : ours).replace(new RegExp(`(${NAME}+)${CLOSE}`, 'g'), (_all, signs) => known[signs.length - 1]).replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (_all, at) => kept[at]);
}
function checked(b, text, who) {
  // A payment was pressed before its report, and its bank may have taken the money. That it was asked about earlier, and that an extra is paid, has its own words.
  if (who !== 'crew' && b.problem_status === 'open' && silent(b) && !bankTook(b) && !asksBank(b)) {
    const open = drop(text, [...WAS, ...IS]);
    return open === text || /asking your bank/.test(open) ? open : `${open} ${who === 'short' ? SHORT.asks : SILENT_CASE}`.trim();
  }
  const took = bankTook(b) && !['paid', 'refunded'].includes(b.status);
  const left = took || b.unread ? drop(text, [...WAS, ...IS, ...(took ? NEVER : [])]) : gaveBack(b) ? drop(text, [...WAS, ...NEVER]) : asksBank(b) ? drop(text, WAS) : text;
  if (left === text || who === 'crew') return left;
  const said = b.unread ? left.includes(UNREAD) : took ? /Your bank already took|looking into what/.test(left) : asksBank(b) ? /asking your bank|(?:hasn't|haven't) (?:answered|confirmed)|looking into/.test(left) : left.includes(backText(b));
  if (said) return left;
  const fact = who === 'short' ? SHORT[took ? 'took' : asksBank(b) || b.unread ? 'asks' : 'back'] : b.unread ? UNREAD : took ? (tookEarly(b) ? tookText(b) : tookInCase(b)) : asksBank(b) ? nothing(b) : backText(b);
  return `${left} ${fact}`.trim();
}
const WHY = { ended: 'hold_ended', lower: 'price_lowered', changed: 'total_changed' };
const m = (cents) => rules.formatReceipt(cents);

/**
 * The one place that decides whether a hold may be taken for less than it holds. Not yet: the shared payment code captures a
 * hold in full. Once it can take a part, this answers true, and a lower price is taken from the hold the household approved,
 * with nothing let go and nobody asked.
 */
const takesLess = () => false;

// The bank approves this one only together with the household: their page opens it again, however often it was closed.
const BANK = 'authentication_required';

const payOf = (b) => b.proposal?.pay || null;
const withPay = (b, fields) => ({ ...(b.proposal || {}), pay: { ...payOf(b), ...fields } });
/**
 * Another card is given while an earlier payment of finished work is still open (`invoice_id`). Its bank is asked about that one first, and the new card isn't written on the visit before it is gone
 * (./money.js, charge). Until the bank has answered this stands as `pay.first`: { invoice_id, at }. It counts for that very bill only.
 */
const firstOpen = (b) => Boolean(b.invoice_id) && payOf(b)?.first?.invoice_id === b.invoice_id;
/** How often a bank was asked since the yes, or the other card, that waits for its answer now. `charge_attempts` counts every charge the visit ever had. */
const triesSince = (b) => (b.charge_attempts || 0) - ((firstOpen(b) ? payOf(b).first.tries : payOf(b)?.approved?.tries ?? payOf(b)?.tries) || 0);
/** That earlier payment has paid the visit, and the card that was given after it wasn't used. */
const firstPaid = (b) => b.status === 'paid' && firstOpen(b);
/** The same for the home's page: { card_brand, card_last4, text }. */
const firstView = (b) => ({ card_brand: b.card_brand || null, card_last4: b.card_last4 || null,
  text: `Your first payment went through on ${b.card_last4 ? `your ${cards.label(b)}` : 'the card you gave first'}. The new card wasn't used.` });
/** Waiting for the household to approve its payment. */
const waits = (b) => b.status === 'payment_failed' && Object.values(WHY).includes(b.charge_failure);
/** Finished work whose card was never held. */
const neverHeld = (b) => !b.invoice_id && !b.hold_state && !payOf(b);
/** The same, and nothing was added or taken off since: what was agreed at reservation covers its one charge (money.reservedFor has the sum). */
const asReserved = (b) => neverHeld(b) && !(b.line_items || []).some((item) => ['extra', 'credit'].includes(item.kind) || item.taken_off);

/** Every hold of this visit still stands, for all that is agreed. */
function stands(b, now = Date.now()) {
  return b.hold_state === 'placed' && Boolean(b.invoice_id) && Date.parse(b.hold_expires_at) > now
    && rules.extraHolds(b).every((hold) => hold.paid || Date.parse(hold.expires_at) > now);
}
/** When the first of its holds ends, or null when nothing is held. */
function endsAt(b) {
  if (b.hold_state !== 'placed' || !b.hold_expires_at) return null;
  return [b.hold_expires_at, ...rules.extraHolds(b).filter((hold) => !hold.paid).map((hold) => hold.expires_at)].filter(Boolean).sort((x, y) => Date.parse(x) - Date.parse(y))[0];
}
/** Something is really held for this visit now. Not while its bank is asked whether a hold that is lost still stands. */
const held = (b, now = Date.now()) => b.hold_state === 'placed' && Date.parse(b.hold_expires_at) > now && !b.proposal?.letting_go?.lost;
/** What is or was held for what is still due, in cents; null when nothing ever was. */
const heldCents = (b) => (b.hold_state === 'placed' ? rules.dueCents(b) : payOf(b)?.held_cents ?? null);

const paidExtras = (b) => rules.extraHolds(b).filter((hold) => hold.paid);
const centsOf = (holds) => holds.reduce((sum, hold) => sum + hold.amount_cents, 0);
/** Paid extra work that a lower price gives back: `pay.gives_back`, its bills, written with that price. Not one whose bank has refused that for good (`pay.stays`, ./money.js, letGo). Nothing else sends it back. */
const goesBack = (b) => paidExtras(b).filter((hold) => (payOf(b)?.gives_back || []).includes(hold.invoice_id) && !(payOf(b)?.stays || []).includes(hold.invoice_id));
/** Its home's yes, or only a new price, waits for nothing but that: no card was asked since that price, whatever tap the visit notes. Whether an older payment is open is for its bank to say (./money.js, openPayment). */
const backFirst = (b) => b.status === 'payment_failed' && goesBack(b).length > 0 && payOf(b)?.unasked === true && !unfinished({ ...b, proposal: { ...withPay(b, { approved: null }), try: null } });
/** What of it stays paid at this price, in cents. A new lower price gives back all but what its bank has refused. */
const staysPaid = (b, total = b.price_cents) => centsOf(total === b.price_cents ? paidExtras(b).filter((hold) => !goesBack(b).includes(hold)) : paidExtras(b).filter((hold) => (payOf(b)?.stays || []).includes(hold.invoice_id)));
// A card can't be charged less.
const LEAST = 50;
/**
 * What is due now for finished work, the one answer for its page, a tap that pays, another card, the clock and support:
 *   { state: 'unread' }                      the record or the bank can't be read: it waits
 *   { state: 'back', back_cents }            extra work that was paid goes back first: it waits, with or without a yes
 *   { state: 'nothing', paid_cents, over_cents }   what stays paid is all of the price but for less than a card can be asked for, or `over_cents` more than it
 *   { state: 'amount', cents }               this is asked
 * It reads the visit's own row alone. Only 'amount' is ever offered to pay.
 */
function dueNow(b) {
  if (b.payment_unknown === true) return { state: 'unread' };
  const back = goesBack(b);
  if (back.length) return { state: 'back', back_cents: centsOf(back) };
  const paid = staysPaid(b);
  const cents = b.price_cents - paid;
  return paid && cents < LEAST ? { state: 'nothing', paid_cents: paid, over_cents: Math.max(0, -cents) } : { state: 'amount', cents };
}
/** Its home has money coming back of what it paid for extra work, or paid more of it than the visit costs by now: until that is settled the crew isn't paid out for it. */
const owesBack = (b) => paidExtras(b).length > 0 && !['paid', 'refunded'].includes(b.status) && (!['done', 'payment_failed'].includes(b.status) || dueNow(b).state === 'back' || dueNow(b).over_cents > 0);
/** The bank wants the household's approval, and hasn't had it. */
const bankAsks = (b) => b.status === 'payment_failed' && b.charge_failure === BANK;

/** Why the card would have to be asked anew to be paid `total`, or null when the hold that stands can be taken. */
function asks(b, total = b.price_cents) {
  if (total === 0) return null;
  if (waits(b)) return b.charge_failure;
  if (bankAsks(b)) return total === b.price_cents ? BANK : WHY.lower;
  // A card that was refused: another one pays what is due, and a new price is a new question.
  if (b.status === 'payment_failed') return total === b.price_cents ? null : WHY.lower;
  if (b.status !== 'done') return null;
  if (neverHeld(b)) return total !== b.price_cents ? WHY.lower : asReserved(b) ? null : WHY.changed;
  if (!stands(b)) return WHY.ended;
  return total === b.price_cents || (total < b.price_cents && takesLess()) ? null : WHY.lower;
}

/** The household said yes to exactly what is due now, on the card that is saved now. `apart_cents`: what was paid for extra work when it said so. */
function approved(b) {
  const yes = payOf(b)?.approved;
  if (!yes || yes.payment_method_id !== b.payment_method_id) return false;
  // Extra work that this very yes has paid since, or that stays paid since its bank didn't take it back, is no new sum: the rest is still what its home said yes to.
  const since = yes.apart_cents === undefined ? 0 : staysPaid(b) - yes.apart_cents;
  return since >= 0 && yes.total_cents - since === dueFor(b, b.price_cents);
}

/** Its bank is still being asked about an earlier hold: until it has answered nobody can say that nothing was charged, and no card is asked. */
const asksBank = (b) => Boolean(b.proposal?.letting_go);
/** Its card is being asked this very moment, before the work: nobody has refused it, and nothing is held yet. Whatever an earlier card did is no news now. */
const asking = (b) => rules.ON_ROUTE.includes(b.status) && !b.started_at && b.hold_state !== 'placed' && !asksBank(b) && require('./money').claimLive(b.hold_claimed_at);
/** A yes is on record and the bank's answer isn't, or an earlier payment is being asked about: nobody can say yet whether money moved, and nobody pays a second time. No clock ends it, only the
 * bank's answer: money.runCharges goes on asking.
 * Whoever refuses a card or ends a hold takes the yes off. So it counts while it is written, also where less is due by now: extra work may have been paid from its own hold since. */
const unanswered = (b) => b.status === 'payment_failed' && (Boolean(payOf(b)?.approved) || firstOpen(b));
/** Its report is open, and the bank has said that up to its last charge nothing was taken (`known_tries`, ./money.js, askWhileReported). A hold, and a yes, may still stand: nothing is charged before the report is closed. */
const answered = (b) => b.problem_status === 'open' && !b.charge_claimed_at && b.proposal?.case?.known_tries !== undefined && (b.charge_attempts || 0) <= b.proposal.case.known_tries;
/**
 * `unanswered`, or a charge of finished work that began before its report: neither paid nor refused, and the report stops only what comes after it. Whoever began it, the home, the clock or staff:
 * finished work counts a try only when its charge begins. One that turned back before it asked anything counts too, until the next run has asked the bank.
 */
const silent = (b) => !answered(b) && (unanswered(b) || (b.status === 'done' && b.problem_status === 'open' && (Boolean(b.charge_claimed_at) || b.charge_attempts > 0)));
/** What its home reads of that while its report is open: no promise that nothing was charged, and no new charge either. */
const SILENT_CASE = 'We\'re still asking your bank whether your last payment went through. We don\'t charge your card again until your report is settled.';
/** Its charge was begun after the home's "Looks good", or after its time to look, and it is neither paid nor refused: that tap's answer is missing too. Not while a report is open: then nothing is asked. */
const begun = (b) => b.status === 'done' && b.problem_status !== 'open' && (Boolean(b.charge_claimed_at) || Boolean(payOf(b)?.approved)
  || (b.charge_attempts > 0 && (Boolean(b.household_confirmed_at) || Date.parse(b.charge_due_at) <= Date.now())));
/** `payment_unknown`: set where the page is built, when the record and the bank together leave it open whether a payment stands (./money.js, openPayment). Nothing is offered to pay then. */
const checking = (b) => (['done', 'payment_failed'].includes(b.status) && b.problem_status !== 'open' && ['back', 'nothing'].includes(dueNow(b).state)) || (b.status === 'done' && (asksBank(b) || begun(b))) || (b.status === 'payment_failed' && (asksBank(b) || (unanswered(b) && !answered(b)) || b.payment_unknown === true));

/** Finished work that is charged by itself when its household's time is over: its hold stands until then, or was never needed. */
const chargesItself = (b) => b.status === 'done' && !asks(b) && (neverHeld(b) || Date.parse(endsAt(b)) > Date.parse(b.charge_due_at || new Date().toISOString()));

/** What its household reads of finished work that isn't: nothing is taken before it says yes. */
const LOOK = 'Look at the work, then approve your payment. If something\'s wrong, tell us.';

/** What is written with a new price, or with a yes, when the card has to be asked anew for it. Null when the hold that stands is taken. A lower price says which paid extra work it gives back, whoever lowers it: made anew each time, of what is still paid. */
function mark(b, total, { by, said = null }) {
  const why = asks(b, total);
  const lower = total < b.price_cents ? { gives_back: paidExtras(b).map((hold) => hold.invoice_id).filter((bill) => !(payOf(b)?.stays || []).includes(bill)), tries: b.charge_attempts || 0, unasked: true, over_told: null } : {};
  return why && { why, by, held_cents: heldCents(b), approved: yesFrom(b, said, total), ...lower };
}

/** Why an answer that needs a card, or a new sum, waits: a payment of this visit was pressed and its bank hasn't said what it did with it. */
const SILENT = 'We\'re still finding out what your bank did with the last payment.';
/** "It's right now" meanwhile, where it would charge. */
const RIGHT_WAITS = `${SILENT} Please say in a few minutes that it's right now.`;
/** A yes to a lower price meanwhile: refused, and the offer waits. */
const OFFER_WAITS = `${SILENT} You can accept this offer once we know. It stays open until then.`;

/** Extra work that was charged from its own hold before the rest had to wait, in cents. */
const apart = (b) => b.price_cents - rules.dueCents(b);
/** Where the card stands, on the home's own page, while its bank is still being asked about an earlier hold: not "not charged", nobody knows. */
const CARD_ASKED = 'Being checked';
const nothing = (b) => (tookEarly(b) ? tookText(b) : asksBank(b) ? `${lookedInto(b) ? 'Pantopus is looking into' : 'We\'re still asking your bank about'} the ${rules.unknownCard(b) ? 'new' : 'earlier'} hold on your card.` : apart(b) ? `${m(apart(b))} was charged for extra work${rules.ENDED.includes(b.status) ? ', and it goes back to you.' : gaveBack(b) ? '.' : ', and nothing else.'}${gaveBack(b) ? ` ${extrasBack(b) ? `${m(extrasBack(b))} went back to you already.` : BACK}` : ''}` : gaveBack(b) ? backText(b) : 'Nothing was charged.');

/** What its card is asked for at this price, once all that goes back is back. */
const dueFor = (b, total) => total - staysPaid(b, total);

/** The card that pays for extra work once its own hold is gone: after a refused payment the visit's, before that the one the home approved it with, if it was another one. Null: the visit's. */
const askedAnew = (b, hold) => (b.status === 'payment_failed' ? null : hold.card || null);
/** Whether its hold may stand: its time isn't over, and its bank hasn't said that it ended (`extras_gone`: what this page just heard, ./money.js, openPayment). */
const mayHold = (b, hold) => Date.parse(hold.expires_at) > Date.now() && !(b.extras_gone || []).includes(hold.invoice_id);
/** The card its hold stands on, for as long as it may; then the one that is asked anew. */
const extraOn = (b, hold) => (mayHold(b, hold) ? hold.on || hold.card || null : askedAnew(b, hold));
/** " with Visa ending 4242: $217.60 for the visit and $54.40 for the extra work.", or each part with its own card. Only the bank knows whether a hold still stands, so it also says what pays if it doesn't. */
function onCards(b, due) {
  const open = rules.extraHolds(b).filter((hold) => !hold.paid);
  const cents = open.reduce((sum, hold) => sum + hold.amount_cents, 0);
  if (!open.length || cents >= due) return ` with ${cards.label(b)}.`;
  const idOf = (card) => card?.payment_method_id || b.payment_method_id;
  const parts = new Map();
  for (const hold of open) {
    const card = extraOn(b, hold) || b;
    parts.set(idOf(card), { card, cents: (parts.get(idOf(card))?.cents || 0) + hold.amount_cents, moves: parts.get(idOf(card))?.moves || idOf(card) !== idOf(askedAnew(b, hold)) });
  }
  const visit = `${m(due - cents)} for the visit`;
  if (parts.size === 1 && parts.has(b.payment_method_id)) return ` with ${cards.label(b)}: ${visit} and ${m(cents)} for the extra work.`;
  const all = [`${visit} with ${cards.label(b)}`, ...[...parts.values()].map((one) => `${m(one.cents)} for the extra work with ${cards.label(one.card)}`)];
  const moves = [...parts.values()].filter((one) => one.moves).map((one) => ` If the hold on ${cards.label(one.card)} has ended, that part goes on ${cards.label(b)} too.`);
  return `: ${all.slice(0, -1).join(', ')}, and ${all[all.length - 1]}.${moves.join('')}`;
}

/**
 * What stands beside a tap that pays: { total_cents, card_last4, card_text, button, text }, or null when that tap needs none.
 * An app that shows `text` sends back `charge_ok` with the sum and the card; one that doesn't, sends nothing, and is asked after.
 */
function words(b, total = b.price_cents, { accepting = false } = {}) {
  const why = asks(b, total);
  if (!why || !b.payment_method_id || checking(b)) return null;
  const due = dueFor(b, total);
  // What stays paid is all of it: there is nothing to say yes to.
  if (due < LEAST && staysPaid(b, total)) return null;
  const button = `${accepting ? 'Accept and pay' : 'Pay'} ${m(due)}`;
  const was = heldCents(b);
  // What a payment that waits says of its hold stands above the button already.
  const then = why === WHY.ended ? ` The earlier hold has ended, so ${apart(b) ? 'the rest wasn\'t' : 'nothing was'} charged.` : why === WHY.changed ? ' The total changed after you reserved.'
    : why === BANK ? ' Your bank will ask you to approve it.' : was && !waits(b) && b.status !== 'payment_failed' ? ` The earlier hold of ${m(was)} is let go.` : '';
  return { total_cents: due, card_last4: b.card_last4, card_text: cards.label(b), button, text: `${button}${total === b.price_cents ? onCards(b, due) : ` with ${cards.label(b)}.`}${then}` };
}

/**
 * The yes that came with a tap, checked against what is true now: what to keep as `approved`, or null when this app showed no
 * words. Refuses one that was given for another sum or another card.
 */
function yesFrom(b, said, total = b.price_cents) {
  const shown = words(b, total);
  if (!shown || said == null) return null;
  if (said.total_cents !== shown.total_cents || String(said.card_last4 ?? '') !== String(shown.card_last4 ?? '')) {
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount or the card changed. Check both and try again.');
  }
  return yesTo(b, b.payment_method_id, total);
}
/** A yes to what the page of this visit, as it is here, asks for on this card. A lower price gives back what was paid for extra work and asks for all of it in one. */
const yesTo = (b, card, total = b.price_cents) => ({ total_cents: dueFor(b, total), payment_method_id: card, at: new Date().toISOString(), tries: b.charge_attempts || 0, apart_cents: staysPaid(b, total) });

/** What a visit that waits, or whose new card was refused, says to its household. `gone`: the payment company let the earlier hold go. */
function household(b, crewName, gone) {
  const pay = payOf(b);
  const due = m(dueFor(b, b.price_cents));
  const now = dueNow(b);
  const hold = !pay?.held_cents ? '' : gone ? ` The earlier hold of ${m(pay.held_cents)} is gone.` : ` The earlier hold of ${m(pay.held_cents)} is being let go.`;
  if (checking(b) && asksBank(b)) return { title: lookedInto(b) ? 'We\'re looking into your payment' : 'We\'re checking your payment', body: `${nothing(b)} Your card isn't asked meanwhile, so please don't pay in another way. This page says how it goes on.` };
  if (checking(b) && now.state === 'back') return { title: 'Your money for extra work goes back first', body: `The price is lower now, so the ${m(now.back_cents)} you paid for extra work goes back to you.${dueFor(b, b.price_cents) < LEAST ? '' : approved(b) ? ` Then we charge ${due} to ${cards.label(b)}, as you agreed.` : ` Then we ask you to approve ${due}.`} Please don't pay in another way.` };
  if (checking(b) && now.state === 'nothing') return { title: 'Nothing more is charged', body: `You already paid ${m(now.paid_cents)} for extra work, and ${m(b.price_cents)} is the price now.${now.over_cents ? ' Our team looks at what goes back to you.' : ''} You don't have to do anything.` };
  if (checking(b)) return { title: 'We\'re still checking with your bank', body: `We find out what happened before any card is asked again, so please don't pay a second time. We'll tell you how it went. Questions? Write to ${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}.` };
  // Its title, button and terms stay as they were before the bank's page: an app compares them before it sends its check. That the bank said yes is said here.
  if (bankAsks(b) && b.payment_approved) return { title: 'Your bank wants your approval', body: `${rules.extraHolds(b).some((hold) => !hold.paid) ? `Your bank approved what it asked you about. Your payment of ${due} to ${crewName} isn't taken yet.` : `Your bank approved this payment of ${due} to ${crewName}. It isn't taken yet.`} Pay with ${cards.label(b)} to finish it now. If you don't, it's taken by itself, usually within ten minutes.` };
  if (bankAsks(b)) return { title: 'Your bank wants your approval', body: `${due} is due to ${crewName}. Your bank only lets this payment through once you approve it with them. ${nothing(b)} Pay with ${cards.label(b)}, or use another card.` };
  if (!waits(b)) return { title: 'Your card didn\'t go through', body: `${cards.label(b).replace(/^y/, 'Y')} was refused. ${nothing(b)}${hold} ${due} is still due to ${crewName}. Use another card to pay.` };
  const how = b.card_last4 ? `Pay with ${cards.label(b)}, or use another card.` : 'Add a card to pay.';
  if (b.charge_failure === WHY.ended) return { title: 'Approve your payment again', body: `The work is done and ${due} is due to ${crewName}. The hold on your card has ended${apart(b) ? `. ${nothing(b)}` : ', so nothing was charged.'} ${how}` };
  if (b.charge_failure === WHY.changed) return { title: 'Approve your payment', body: `The work is done and ${due} is due to ${crewName}. The total changed after you reserved${apart(b) ? `. ${nothing(b)}` : ', so nothing was charged yet.'} ${how}` };
  return { title: 'Approve your payment again', body: `${pay?.by === 'household' ? `You accepted ${due}` : `Pantopus support lowered the price to ${due}`}. ${nothing(b)}${hold} ${how}` };
}

/** Where the money of a payment that waits stands, in one line. The crew reads no reason. */
function line(b, side) {
  if (side === 'crew') return `${CREW.title}.`;
  const due = `${m(dueFor(b, b.price_cents))} is due.`;
  const now = dueNow(b);
  return checking(b) && now.state === 'back' ? `${m(now.back_cents)} paid for extra work goes back first.` : checking(b) && now.state === 'nothing' ? 'Nothing more is charged.' : checking(b) ? 'We\'re checking the payment.' : waits(b) ? `${due} It waits for approval.` : bankAsks(b) ? `${due} The bank wants it approved.` : `${due} The card was refused.`;
}

const CREW = { title: 'Payment waits', body: 'We asked the household. You don\'t have to do anything.' };

module.exports = { LEAST, LOOK, dueNow, dueFor, goesBack, backFirst, owesBack, yesTo, OFFER_WAITS, RIGHT_WAITS, answered, silent, SILENT_CASE, SILENT, untouched, truly, theirs, gaveBack, bankTook, tookEarly, offItsDay, tookText, owes, triesSince, unfinished, firstOpen, firstPaid, unanswered, firstView, LOST, TOTAL, ROOM, CONFIRM, lookedInto, WHY, takesLess, payOf, withPay, waits, neverHeld, asReserved, stands, held, endsAt, heldCents, bankAsks, checking, asksBank, asking, CARD_ASKED, chargesItself, apart, nothing, line, asks, mark, approved, words, yesFrom, household, CREW };
