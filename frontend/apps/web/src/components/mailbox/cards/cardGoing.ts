/**
 * On the way to a card from a stamp, wherever the stamp is (the sheet, Mail, search): who it's for and what it says go along
 * on this device, never in the address, and the stamp travels to the corner of its page (stampTravel).
 */
import type { SheetKind } from '@pantopus/api';
import { rememberCardTo, rememberCardWords } from './guestCards';
import { sendStamp } from './stampTravel';

export type Going = {
  /** For the card for any occasion: what to write under its picture, and whether it's for a hard day. */
  words?: string; quiet?: boolean;
  /** The name for the envelope ("Mom"). */
  to?: string | null;
};
/** The last name put on an envelope from a stamp: a card chosen afterwards for somebody else doesn't keep it. */
let named = '';

export function goToCard(kind: Pick<SheetKind, 'kind' | 'slug'>, { words = '', quiet = false, to = null }: Going, from: HTMLElement): void {
  if (to || named) rememberCardTo(to ?? '');
  named = to ?? '';
  if (kind.kind === 'any_occasion') rememberCardWords(words, quiet);
  sendStamp(kind.slug, from.querySelector('img'));
}
