'use client';

// ============================================================
// Search across Pantopus, asked for a card ("birthday card", "a card for mom"): that card, one tap away, over whatever else
// the words found. What counts as asking is cardAsked's; the words are matched here, on this device.
// ============================================================

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { SheetKind } from '@pantopus/api';
import { CARD_PAPER, CARD_PAPER_HOVER, CARD_PAPER_QUIET, CARD_PAPER_TEXT, cardPicture, WAX } from './cardArt';
import { useCardSheet } from './cardDoors';
import { goToCard, type Going } from './cardGoing';
import { dayFromHere, QUIET_CARD } from './cardOccasions';
import { cardAsked, whenWords } from './cardSearch';
import Stamp from './Stamp';

// Search asks for the list of cards rarely: it changes with the day, not by the minute.
const STALE_MS = 10 * 60_000;

/** `to`: the card's own row on the sheet, or null for all of them. `foot`: words for the pencil's foot. */
type Answer = { to: SheetKind | null; stamp: string; foot?: string; title: string; line: string; going: Going };

/** The card these words ask for; null when they ask for none (or the cards can't be read). */
export function useCardAnswer(words: string): Answer | null {
  const sheet = useCardSheet({ enabled: words.trim().length > 2, staleTime: STALE_MS });
  const today = dayFromHere(0);
  const asked = sheet ? cardAsked(sheet, words, today) : null;
  if (!sheet || !asked) return null;
  const { found } = asked;
  const own = sheet.kinds.find((kind) => kind.kind === 'any_occasion' && kind.open);
  const who = found?.person ? `For ${found.person.said}` : '';
  const to = found?.person?.name ?? null;
  const kind = found && !found.ownFirst ? found.kinds[0] : null;
  if (kind) return { to: kind, stamp: kind.stamp, title: `${kind.name} card`, line: who || (kind.open ? whenWords(kind, today) || kind.line || '' : 'Have a look'), going: { to } };
  if (found?.own && own) {
    const { name, says, quiet } = found.own;
    if (!says) return { to: own, stamp: own.stamp, title: 'A card in your own words', line: quiet ? 'With a quiet picture' : '', going: { quiet } };
    return { to: own, stamp: own.stamp, foot: name, title: name === says ? `A card that says “${says}”` : `${name} card`, line: who || 'In your own words', going: { to, words: says, quiet } };
  }
  return { to: null, stamp: sheet.kinds[0].stamp, title: 'Send a card', line: 'Birthday, thank you, or your own words', going: {} };
}

export default function CardAnswer({ answer, className = '' }: { answer: Answer; className?: string }) {
  const { to, stamp, foot, title, line, going } = answer;
  return (
    <div className={className} data-testid="searchCard">
      <Link href={to ? `/cards/${to.slug}` : '/cards'} prefetch={false} onClick={(event) => { if (to) goToCard(to, going, event.currentTarget); }}
        className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d] ${CARD_PAPER} ${CARD_PAPER_HOVER}`} data-testid={`searchCard.${to?.slug ?? 'all'}`}>
        {going.quiet && !going.words
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={cardPicture(QUIET_CARD.design, 'thumb')} alt="" className="w-[46px] flex-shrink-0 rounded-[2px] shadow-[0_2px_6px_rgba(60,40,10,0.28)]" />
          : <Stamp file={stamp} words={to?.kind === 'any_occasion' ? foot || 'Your words' : undefined} className="w-[46px]" />}
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-5" style={{ color: WAX }}>{title}</span>
          <span className={`block text-[13px] leading-[18px] ${CARD_PAPER_TEXT}`}>{[line, 'Free, by link'].filter(Boolean).join(' · ')}</span>
        </span>
        <ChevronRight className={`h-5 w-5 flex-shrink-0 ${CARD_PAPER_QUIET}`} aria-hidden />
      </Link>
      {to ? <Link href="/cards" className="mt-1 inline-flex min-h-[36px] items-center text-[13px] font-semibold text-primary-600 hover:underline" data-testid="searchCard.others">All the cards</Link> : null}
    </div>
  );
}
