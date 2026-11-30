// ============================================================
// Sent's words (Mail drawings M2–M5, contract "Sent"): where a card you sent
// is now, how it reached them and its trail, said the same way in the list
// and on the card's own page. Never whether it was opened.
// ============================================================

import type { SentPiece, SentTrailStep } from '@pantopus/api';
import type { MailItemV2 } from '@/types/mailbox';
import { calendarDay } from '../MailRow';
import { emailGoesAt, shortDay } from '../cards/cardArt';
import { cardKindTitle, isThankYouCard } from '../cards/cardKind';

/** The first word of their name ("Maya" of "Maya O."). */
export function firstName(name: string | null | undefined): string {
  const text = (name || '').trim();
  return text.split(/\s+/)[0] || text;
}

/** Who it went to, as "Maya’s" phrases name them: their first name, or a household whole ("their household"). */
export function sentFirst(piece: SentPiece): string {
  return (piece.to_household ? piece.to_name : firstName(piece.to_name)) || 'them';
}

/** Someone has opened its link: only then does a card by link have a person's name. */
export function linkOpened(piece: SentPiece): boolean {
  return piece.status === 'claimed';
}

/**
 * "To Maya O. · Christmas card" (a thank-you card: "· Thank-you card", Wave 5), by email "To d***@example.com · by email",
 * by link "To whoever opens your link".
 */
export function sentToLine(piece: SentPiece): string {
  if (piece.by_link) return linkOpened(piece) ? `To ${piece.to_name || 'them'} · by link` : 'To whoever opens your link';
  return `To ${piece.to_name || 'them'} · ${piece.kind === 'letter' ? 'Letter' : (piece.by_email ? 'by email' : cardKindTitle(piece.card))}`;
}

/** Where it is now, in a line. Their 7 a.m. mail comes by their clock, so only their day is said. */
export function sentStatusLine(piece: SentPiece): string {
  // A card by email whose email hasn't gone out (the server keeps trying for about an hour, then gives up).
  if (piece.email_status === 'retrying') return 'The email didn’t go out yet. Trying again';
  if (piece.email_status === 'failed') return 'The email didn’t go out';
  // Set for your 7 a.m. or Christmas morning: nothing is emailed before then.
  if (piece.email_send_at) return `Email goes ${emailGoesAt(piece.email_send_at)}`;
  if (piece.by_link) {
    if (piece.status === 'claimed') return `${sentFirst(piece)} opened your link and has your card`;
    if (piece.status === 'expired') return 'Nobody opened your link in 90 days';
    return 'Waiting for someone to open your link';
  }
  const day = shortDay(piece.arrives_on ?? piece.arrives_at);
  switch (piece.status) {
    case 'waiting':
      if (piece.arrival === 'christmas_morning') return 'Arrives on Christmas morning';
      return `Arrives with their 7 a.m. mail on ${day}${piece.sealed ? ', sealed until Christmas' : ''}`;
    case 'picked_up':
      return 'Arrives on Christmas morning';
    case 'delivered':
      return piece.sealed ? 'In their mailbox, sealed until Christmas' : `In their mailbox since ${day}`;
    case 'email_waiting':
      return piece.kind === 'letter' ? 'Waiting for them to claim it' : 'Waiting for them to open the email';
    case 'claimed':
      return piece.kind === 'letter' ? 'They claimed your letter' : 'They joined Pantopus and have it';
    case 'expired':
      return piece.kind === 'letter' ? 'The claim link expired' : 'They didn’t open the email in 90 days';
    case 'not_delivered':
      // Never why, nor when (memories contract section 8).
      return 'Couldn’t be delivered';
    default:
      return '';
  }
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
}

/** The day heading a card sits under, by when it was sent on your own clock: Today, Yesterday, Monday, Wednesday, December 2. */
export function sentDayLabel(sentAt: string, timeZone?: string, now = new Date()): string {
  const at = new Date(sentAt);
  if (Number.isNaN(at.getTime())) return 'Earlier';
  const days = daysBetween(calendarDay(now, timeZone), calendarDay(at, timeZone));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const options: Intl.DateTimeFormatOptions = days < 7 ? { weekday: 'long' } : { weekday: 'long', month: 'long', day: 'numeric' };
  try {
    return at.toLocaleDateString('en-US', { ...options, timeZone });
  } catch {
    return at.toLocaleDateString('en-US', options);
  }
}

/**
 * The name on the envelope. A card by link has none until someone opens it, unless its sender wrote one on the envelope
 * (Wave 3.2): the server then answers that name as `to_name`, and "them" for a link with no name.
 */
export function sentEnvelopeName(piece: SentPiece): string {
  if (piece.by_link && !linkOpened(piece)) return piece.to_name && piece.to_name !== 'them' ? piece.to_name : 'Their name';
  return piece.to_name || '';
}

/**
 * The envelope as it reached them, for the Mailbox's own drawing: the name on its card, the stamp it got (picked by
 * the card's id, as theirs), and a postmark only once the carrier has it. Never torn or opened.
 */
export function sentEnvelope(piece: SentPiece): MailItemV2 {
  return {
    id: piece.id,
    kind: 'letter',
    mail_object_type: 'envelope',
    sender_display: piece.envelope.from,
    sender_trust: 'pantopus_user',
    sender_business_name: null,
    postmark: piece.envelope.postmarked_on ? { town: null, date: piece.envelope.postmarked_on } : null,
    // A reply they wrote (Part 3): drawn on its card's picture, as the other person's Mailbox shows it.
    card_reply: piece.card_reply ? { ...piece.card_reply, signature: null } : null,
    card: piece.kind === 'letter' ? null : {
      design: piece.card.design ?? '',
      number: piece.card.number,
      caption: piece.card.caption,
      paper: piece.card.paper ?? '#f7eee0',
      holiday: 'christmas',
      year: piece.card.year ?? new Date(piece.sent_at).getFullYear(),
      arrival: piece.arrival,
      sealed_until: null,
      sealed: piece.sealed,
      // A thank-you card (Wave 5): its name and cream envelope, as the other person's Mailbox draws it.
      ...(isThankYouCard(piece.card) ? { kind: piece.card.kind, name: piece.card.name, strip: piece.card.strip, envelope: piece.card.envelope } : {}),
      // A photo card's own photo (the card round): the sender's, never covered.
      ...(piece.card.front_thumb ? { front_thumb: piece.card.front_thumb } : {}),
    },
  } as unknown as MailItemV2;
}

/** A step of its trail in words; one not reached yet adds "· not yet". */
export function trailLabel(step: SentTrailStep, piece: SentPiece): string {
  const first = sentFirst(piece);
  if (step.by_link) {
    const linkWords: Partial<Record<SentTrailStep['step'], string>> = {
      sealed: 'Sealed by you',
      emailed: 'Your link was ready',
      joined: step.done ? `${first} opened your link and has your card` : 'Someone opens your link',
      returned: 'Nobody opened your link in 90 days',
    };
    return step.done ? (linkWords[step.step] ?? '') : `${linkWords[step.step] ?? ''} · not yet`;
  }
  let label: string;
  switch (step.step) {
    case 'sealed': label = 'Sealed by you'; break;
    case 'not_delivered': return 'Couldn’t be delivered';
    case 'emailed':
      if (!step.done && piece.email_status === 'failed') return 'The email didn’t go out';
      if (!step.done && piece.email_status === 'retrying') return 'Emailing them · trying again';
      if (!step.done && piece.email_send_at) return `Email goes ${emailGoesAt(piece.email_send_at)}`;
      label = `${piece.kind === 'letter' ? 'Sent' : 'Emailed'} to ${piece.status === 'claimed' ? 'them' : piece.to_name || 'them'}`;
      break;
    case 'picked_up': label = 'Picked up by the carrier'; break;
    case 'delivered':
      // Right away (Wave 3.3, only while the card round is on) didn't wait for any mail.
      label = piece.arrival === 'now'
        ? 'Delivered right away'
        : piece.arrival === 'christmas_morning' ? `Delivered with ${first}’s Christmas morning mail` : `Delivered with ${first}’s 7 a.m. mail`;
      break;
    case 'opens': label = 'Opens on Christmas morning'; break;
    case 'joined': label = piece.kind === 'letter' ? (step.done ? 'They claimed your letter' : 'They claim your letter') : (step.done ? 'They joined Pantopus and have it' : 'They join Pantopus and have it'); break;
    case 'returned': label = piece.kind === 'letter' ? 'The claim link expired' : 'They didn’t open the email in 90 days'; break;
    default: label = '';
  }
  return step.done ? label : `${label} · not yet`;
}

/** "WED DEC 9 · 6:12 PM" for a moment (your clock), "THU DEC 10" for a day (theirs). */
export function trailWhen(step: SentTrailStep): string | null {
  if (step.at) {
    const at = new Date(step.at);
    if (Number.isNaN(at.getTime())) return null;
    const day = at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
    return `${day} · ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`.toUpperCase();
  }
  if (step.on) return shortDay(step.on).replace(',', '').toUpperCase();
  return null;
}

/**
 * A card that travels (travelling card Part 6): "5 towns · 2,692 miles. Now in Tampa, FL.", counted from this card on,
 * once it has reached someone; null before that or for a card that doesn't travel.
 */
export function sentTravelLine(piece: Pick<SentPiece, 'travel'>): string | null {
  const travel = piece.travel;
  if (!travel?.now_in) return null;
  return `${travel.towns} ${travel.towns === 1 ? 'town' : 'towns'} · ${travel.miles.toLocaleString('en-US')} miles. Now in ${travel.now_in}.`;
}
