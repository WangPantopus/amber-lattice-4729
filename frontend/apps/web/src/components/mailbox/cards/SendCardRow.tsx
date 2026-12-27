'use client';

// ============================================================
// The way in to Christmas cards, at the top of your own mail (Me): "Send a
// Christmas card", or today's card once it's sent (one a day), with when it
// arrives. Nothing shows while cards are off, closed or still loading; every
// other way in to a card follows this row's rule (cardDoors useOpenCards). On
// a day with no mail the top card invites you instead, and this row steps
// aside (TABCARD 2b). Under it, four stamps for the other days' cards, which
// stay all year: the days that are near, then what people send most.
// ============================================================

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { CardSheetList, HolidayCards } from '@pantopus/api';
import { CARD_PAPER, CARD_PAPER_HOVER, CARD_PAPER_QUIET, CARD_PAPER_TEXT, cardPicture, shortDay, WAX } from './cardArt';
import { cardEntry, useCardSheet, useEmptyDayCard, useOpenCards } from './cardDoors';
import { goToCard } from './cardGoing';
import { dayFromHere } from './cardOccasions';
import { comingUp, whenWords } from './cardSearch';
import Stamp from './Stamp';

const FAN = ['christmas-2026-01', 'christmas-2026-08', 'christmas-2026-15'];

/** The row's fan: three Christmas pictures, or once only thank-you cards are open (Wave 5) the thank-you collections' own. */
function fanOf(data: HolidayCards): string[] {
  const thanks = data.improved && data.thank_you?.only ? data.thank_you : null;
  // The year-round photo card alone to send: its stock picture.
  if (!thanks) return data.improved && !data.open && data.photo_card_everyday ? [data.photo_card_everyday.design] : FAN;
  const picks = thanks.collections.map((c) => c.pick).filter((id): id is string => Boolean(id));
  return [...picks, ...thanks.designs.map((d) => d.id)].filter((id, i, all) => all.indexOf(id) === i).slice(0, 3);
}

/** With digital stamps on: what's left to send with, or with none, what still goes (a card by link, `link_free`). */
function stampsLine(stamps: HolidayCards['stamps'], linkFree = false): string {
  if (!stamps) return 'Pick a picture and write a note.';
  if (stamps.available === 0) return linkFree ? 'You’re out of stamps. A card by link is still free.' : 'You’re out of stamps. Get a stamp book to send more.';
  if (stamps.free_remaining > 0 && stamps.paid_remaining <= 0) {
    return `Pick a picture and write a note. ${stamps.free_remaining} free ${stamps.free_remaining === 1 ? 'card' : 'cards'} left.`;
  }
  return `Pick a picture and write a note. ${stamps.available} ${stamps.available === 1 ? 'stamp' : 'stamps'} left.`;
}

const ROW = `mx-3 mt-3 flex items-center gap-3 rounded-xl px-3.5 py-3 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d] ${CARD_PAPER} ${CARD_PAPER_HOVER}`;

export default function SendCardRow() {
  const data = useOpenCards();
  const emptyDay = useEmptyDayCard();
  const sheet = useCardSheet();
  return (
    <>
      {data && !emptyDay ? <CardRow data={data} /> : null}
      {sheet ? <StampsRow sheet={sheet} /> : null}
    </>
  );
}

/** After the days that are near: what people send most, all year. */
const OFTEN = ['birthday', 'thanks', 'moved'];
/** The other days' cards: four stamps, each straight to its own page, and the way to all of them (the sheet, /cards). */
function StampsRow({ sheet }: { sheet: CardSheetList }) {
  const today = dayFromHere(0);
  // Christmas has the row above.
  const near = comingUp(sheet.kinds, today).filter((kind) => kind.kind !== 'christmas').slice(0, 2);
  const often = OFTEN.flatMap((id) => sheet.kinds.find((kind) => kind.kind === id && !near.includes(kind)) ?? []);
  const own = sheet.kinds.filter((kind) => kind.kind === 'any_occasion');
  const stamps = [...[...near, ...often].slice(0, 4 - own.length), ...own].filter((kind) => kind.open);
  if (!stamps.length) return null;
  const when = near.length ? whenWords(near[0], today) : '';
  return (
    <section className={`mx-3 mt-3 rounded-xl px-3.5 pb-3 pt-2.5 ${CARD_PAPER}`} aria-labelledby="mail-cards" data-testid="mailStamps">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="mail-cards" className="truncate text-[15px] font-semibold leading-5" style={{ color: WAX }}>Cards for any day</h2>
        <Link href="/cards" className="-my-2 flex-shrink-0 rounded-md py-2 text-[13px] font-semibold leading-5 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d]" style={{ color: WAX }} data-testid="mailStamps.all">All the cards</Link>
      </div>
      <p className={`text-[13px] leading-[18px] ${CARD_PAPER_TEXT}`}>{near.length ? `${near[0].name} is ${/^(Today|Tomorrow)$/.test(when) ? when.toLowerCase() : when}. ` : ''}Free, by link.</p>
      <ul className="mt-2 grid grid-cols-4 gap-1.5">
        {stamps.map((kind) => (
          <li key={kind.kind}>
            <Link href={`/cards/${kind.slug}`} prefetch={false} onClick={(event) => goToCard(kind, {}, event.currentTarget)} data-testid={`mailStamps.${kind.slug}`}
              className="flex flex-col items-center rounded-lg px-0.5 py-1 text-center transition hover:bg-[#f5efe3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d]">
              <Stamp file={kind.stamp} words={kind.kind === 'any_occasion' ? 'Your words' : undefined} className="w-[52px]" />
              <span className="mt-0.5 text-[12px] font-semibold leading-[15px]">{kind.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CardRow({ data }: { data: HolidayCards }) {
  const today = data.today && data.today.status !== 'withdrawn' ? data.today : null;

  let line = data.postage_enabled ? stampsLine(data.stamps, data.link_free) : 'Pick a picture and write a note. One card a day.';
  if (today) {
    if (today.by_email) line = today.status === 'claimed' ? 'They joined Pantopus and have it.' : 'Waiting for them to save it to a mailbox.';
    else if (today.status === 'delivered') line = 'In their mailbox now.';
    else if (today.arrival === 'christmas_morning') line = 'Arrives on Christmas morning.';
    else line = `Arrives with their 7 a.m. mail on ${shortDay(today.arrives_on ?? today.arrives_at)}${today.opens_at ? ', sealed until Christmas' : ''}.`;
  }

  return (
    <Link
      href="/app/mailbox/cards"
      className={ROW}
    >
      <span aria-hidden className="relative h-[54px] w-[62px] flex-shrink-0">
        {(today ? [today.design] : fanOf(data)).map((design, index, all) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={design}
            src={cardPicture(design, 'thumb')}
            alt=""
            className="absolute top-0 w-[40px] rounded-[2px] shadow-[0_3px_8px_rgba(60,40,10,0.28)]"
            style={{ left: all.length === 1 ? 11 : index * 11, transform: `rotate(${all.length === 1 ? -3 : (index - 1) * 7}deg)` }}
          />
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-5" style={{ color: today ? undefined : WAX }}>
          {today ? `Today’s card · to ${today.to_name || 'them'}` : cardEntry(data)}
        </span>
        <span className={`block text-[13px] leading-[18px] ${CARD_PAPER_TEXT}`}>{line}</span>
      </span>
      <ChevronRight className={`h-5 w-5 flex-shrink-0 ${CARD_PAPER_QUIET}`} aria-hidden />
    </Link>
  );
}
