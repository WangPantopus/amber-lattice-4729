// The words of a trade, read from the person who is looking (docs/product/trades on the drawings).
import type { listings } from '@pantopus/api';
import { dollarsOf } from '@/components/deals/parts';

type Trade = listings.ListingTrade;
type Thing = listings.TradeThing;

export const nameOf = (trade: Trade) => trade.other_person?.displayName || 'The other person';
export const firstOf = (trade: Trade) => trade.other_person?.displayName?.split(' ')[0] || 'The other person';
export const cashOf = (dollars: number) => dollarsOf(Math.round(Number(dollars) * 100));
export const titleOf = (thing: Thing) => thing.title || 'An item that was deleted';
export const listed = (words: string[]) => (words.length < 2 ? words[0] ?? '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** What the proposer gives: the items in the order they were offered, then the money. */
export const offeredWords = (trade: Trade) => listed([...trade.offered_listings.map(titleOf), ...(trade.cash_supplement > 0 ? [cashOf(trade.cash_supplement)] : [])]);
export const mineOf = (trade: Trade): Thing[] => (trade.side === 'owner' ? [trade.target_listing] : trade.offered_listings);
export const theirsOf = (trade: Trade): Thing[] => (trade.side === 'owner' ? trade.offered_listings : [trade.target_listing]);
export const everythingIn = (trade: Trade) => [trade.target_listing, ...trade.offered_listings];
export const priceLine = (thing: Thing) => (!thing.title ? 'Not available any more' : thing.is_free ? 'Free' : thing.price ? `Asking ${cashOf(thing.price)}` : '');
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/** Everything in it as the reader has it, what they give first: the order a sentence names them in. */
export const fromMySide = (trade: Trade) => [...mineOf(trade), ...theirsOf(trade)];

/** An item in a sentence, where the drawings say "the lamp": its title, with "the" unless the title brings its own. */
export const theOf = (thing: Thing) => (/^(the|an?)\s/i.test(titleOf(thing)) ? titleOf(thing) : `the ${titleOf(thing)}`);
export const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
export const isAre = (things: unknown[]) => (things.length > 1 ? 'are' : 'is');

/** Finished because nobody answered the one who said "swapped" within 7 days: no reviews, and each can sell their own again. */
export const endedAlone = (trade: Trade) => trade.status === 'completed' && trade.finished === 'no_answer';
/** Who didn't answer, under "This counts as swapped", and why there are no reviews. */
export const aloneLine = (trade: Trade) => (trade.swap?.said_by_me ? `${firstOf(trade)} didn’t answer within 7 days` : `You didn’t answer ${firstOf(trade)} within 7 days`);
export const aloneWhy = (trade: Trade) => `There are no reviews, because only ${trade.swap?.said_by_me ? 'you' : firstOf(trade)} said that you swapped.`;
