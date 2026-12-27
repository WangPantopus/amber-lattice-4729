import { Dancing_Script, La_Belle_Aurore, Nothing_You_Could_Do } from 'next/font/google';

/** The caption's hand on a Christmas card: the one in the October 30 drawing the founder liked. */
export const cardHand = Nothing_You_Could_Do({ weight: '400', subsets: ['latin'], display: 'swap' });

const pen = La_Belle_Aurore({ weight: '400', subsets: ['latin'], display: 'swap', preload: false });
// The pen has no "ễ" or "ự" (Vietnamese), "ı" (Turkish) or "ț" (Romanian). Those letters come from a hand so like it that a
// line reads as one person's; only a note that has them loads it. Before, they came from the device's own type, upright in
// the middle of a written word.
const penLetters = Dancing_Script({ weight: '400', subsets: ['vietnamese'], display: 'swap', preload: false });
const [penName, ...penRest] = pen.style.fontFamily.split(',');

/** The note's pen on the card on the table (launch key card_table). Only that card loads it. */
export const cardPen = { ...pen, style: { ...pen.style, fontFamily: [penName, penLetters.style.fontFamily.split(',')[0], ...penRest].join(',') } };
