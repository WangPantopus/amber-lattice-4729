'use client';

// ============================================================
// The page to make another day's card on (/cards/new-year, December 22, 2026): its pictures to choose from, the card
// on the table, and the maker every card without an account is made with (GuestCardMaker), signed in or not. The card
// is handed on by its link and stays sealed until its day begins where its reader is. The pictures, days and strip are
// the server's (lib/publicShare `occasions`); the words are cardOccasions'.
// ============================================================

import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import type { CardKind } from '@pantopus/api';
import type { PublicOccasion } from '@/lib/publicShare';
import { cardPicture } from './cardArt';
import { cardHand } from './cardFont';
import { dayBeginsHere, occasionAnswers, occasionWords } from './cardOccasions';
import CardTable, { type TableCard } from './CardTable';
import GuestCardMaker from './GuestCardMaker';
import { Foot, TablePage, withRef } from './PublicCards';
import styles from './PublicCards.module.css';

type OccasionDesign = PublicOccasion['designs'][number];

const tableCardOf = (occasion: PublicOccasion, design: OccasionDesign): TableCard => ({
  design: design.id, number: design.number, caption: design.caption, paper: design.paper, table: design.table, mood: design.mood ?? null,
  year: occasion.year, sealed: false, credit: design.credit ?? null,
  kind: occasion.kind as CardKind, name: occasion.name, strip: occasion.strip, envelope: occasion.envelope,
});

/** Whether the day hasn't begun by this browser's clock; what the server took it to be until the page is up. */
function useBeforeDay(day: string | null, server: boolean): boolean {
  const [before, setBefore] = useState(server);
  useEffect(() => { setBefore(day !== null && Date.now() < dayBeginsHere(day)); }, [day]);
  return before;
}

export function OccasionCardPage({ occasion, inviteCode, before: server }: {
  occasion: PublicOccasion;
  inviteCode: string | null;
  /** The day hasn't begun, by the server's clock (beforeDayPacific). */
  before: boolean;
}) {
  const words = occasionWords(occasion.kind);
  const before = useBeforeDay(occasion.sealed_day, server);
  const [picked, setPicked] = useState(occasion.designs[0].id);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [begin, setBegin] = useState(0);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'occasion', occasion: occasion.kind }); }, [occasion.kind]);
  if (!words) return null;
  const design = occasion.designs.find((one) => one.id === picked) ?? occasion.designs[0];
  const table = tableCardOf(occasion, design);
  const day = before ? words.before : words.after;
  return (
    <TablePage table={design.table}>
      <div className={`${styles.one} ${styles.occasion}`} data-testid={`occasionCards.${occasion.slug}`}>
        <header className={styles.occasionHead}>
          <h1>{day.heading}</h1>
          <p>{day.lead}</p>
          <fieldset className={styles.picker}>
            <legend className="sr-only">Pick a picture</legend>
            {occasion.designs.map((one) => (
              <label key={one.id}>
                <input type="radio" name="occasion-picture" value={one.id} checked={one.id === design.id} onChange={() => setPicked(one.id)} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cardPicture(one.id, 'thumb')} alt={one.caption} width={360} height={384} />
              </label>
            ))}
          </fieldset>
        </header>
        <GuestCardMaker
          occasion={occasion}
          beforeDay={before}
          design={{ ...design, number: design.number ?? 0, slug: occasion.slug }}
          table={table}
          year={occasion.year}
          mailedOn={words.postmark}
          words={(
            <div className={styles.words}>
              <h2 className={`${styles.caption} ${cardHand.className}`}>{design.caption}</h2>
              {design.credit ? <p className={styles.credit} data-testid="publicCardCredit">{design.credit}</p> : null}
            </div>
          )}
          onPreview={() => setSampleOpen(true)}
          begin={begin}
          after={<Link href={withRef('/cards', inviteCode)} className={styles.link} data-testid="publicCardsAll">See all the cards</Link>}
        />
      </div>
      <section className={styles.questions} aria-labelledby="occasion-questions">
        <h2 id="occasion-questions">Questions people ask</h2>
        <dl>
          {occasionAnswers(words, before).map(({ q, a }) => (
            <div key={q}><dt>{q}</dt><dd>{a}</dd></div>
          ))}
        </dl>
        <Foot guide={false} />
      </section>
      {sampleOpen ? (
        <CardTable
          card={table}
          note={words.sample.note}
          fromName={words.sample.from}
          toName="You"
          mailedOn={words.postmark}
          closeLabel="Back to the card"
          improved
          sendBack={{ label: 'Write on this card', short: 'Write on it', onSelect: () => { setSampleOpen(false); setBegin((n) => n + 1); } }}
          onClose={() => setSampleOpen(false)}
        />
      ) : null}
    </TablePage>
  );
}

/** At the top of /cards: the next day's cards, and the way to them. */
export function OccasionBand({ occasion, inviteCode, before: server }: { occasion: PublicOccasion; inviteCode: string | null; before: boolean }) {
  const words = occasionWords(occasion.kind);
  const before = useBeforeDay(occasion.sealed_day, server);
  if (!words) return null;
  const { band } = before ? words.before : words.after;
  return (
    <Link href={withRef(`/cards/${occasion.slug}`, inviteCode)} className={styles.band} data-testid={`occasionBand.${occasion.slug}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cardPicture(words.bandPicture, 'thumb')} alt="" width={360} height={384} />
      <span><b>{band.title}</b><span>{band.line}</span></span>
    </Link>
  );
}
