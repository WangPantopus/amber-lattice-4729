'use client';

// ============================================================
// "What's it for?" (/cards), the page every card starts from: the sheet the founder picked on December 23, 2026
// (docs/product/card-sheet-2026-12-23). A box that understands what is typed, up to three days that are near, then every
// occasion in a place that never changes. A tap opens that card's own page, and its stamp goes along to the corner there.
// The occasions, their days and the words people type for them are the server's (lib/publicShare `sheet`); what someone
// types stays on their device and never goes into an address.
// ============================================================

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CardSheetList, SheetKind } from '@/lib/publicShare';
import { cardPicture, TABLE_ART } from './cardArt';
import { withRef } from './cardLinks';
import { dayFromHere, QUIET_CARD } from './cardOccasions';
import { comingUp, dayLabel, findCards, whenWords } from './cardSearch';
import { rememberCardTo, rememberCardWords } from './guestCards';
import { sendStamp } from './stampTravel';
import styles from './CardSheet.module.css';

const ANY = 'any_occasion';

/** A stamp. The pencil's foot takes a few words: what they typed, or whose words go on it. */
function Stamp({ file, words }: { file: string; words?: string }) {
  return (
    <span className={styles.stamp}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${TABLE_ART}${file}`} alt="" width={242} height={300} />
      {words ? <i aria-hidden="true" style={{ '--letters': Math.max(9, Math.min(24, [...words].length)) } as CSSProperties}>{words}</i> : null}
    </span>
  );
}

type Going = { words?: string; quiet?: boolean; to?: string | null };
/** The last name this page put on an envelope: a card chosen afterwards for somebody else doesn't keep it. */
let named = '';

export default function CardSheet({ sheet, inviteCode, today: server, children }: {
  sheet: CardSheetList; inviteCode: string | null;
  /** The day the server drew the page for (Pacific); this browser's own once it's up. */
  today: string;
  /** What follows it on the page. */
  children?: ReactNode;
}) {
  const [today, setToday] = useState(server);
  const [typed, setTyped] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const answers = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The Christmas collections were on this page until December 23, 2026: an old link to one still finds it.
    if (window.location.hash.startsWith('#shelf-')) { window.location.replace(`/cards/christmas${window.location.search}${window.location.hash}`); return; }
    setToday(dayFromHere(0));
    api.recordFunnelEvent('card_door_viewed', { page: 'all' });
    // Back from a card they looked at: what they had typed is still there. It is kept with this page in the browser's own history.
    const kept = (window.history.state as { cardSearch?: unknown } | null)?.cardSearch;
    if (typeof kept === 'string') setTyped(kept);
  }, []);
  const type = (text: string) => {
    setTyped(text);
    window.history.replaceState({ ...window.history.state, cardSearch: text }, '');
  };

  const found = useMemo(() => findCards(sheet, typed, today), [sheet, typed, today]);
  const soon = useMemo(() => comingUp(sheet.kinds, today), [sheet, today]);
  const own = sheet.kinds.find((kind) => kind.kind === ANY && kind.open) ?? null;
  const groups = sheet.groups.map((group) => ({ ...group, kinds: sheet.kinds.filter((kind) => kind.group === group.id) })).filter((group) => group.kinds.length);
  const few = sheet.kinds.length < 20;

  /** On the way to a card: who it's for and what it says go along on this device, and its stamp travels. */
  const going = (kind: SheetKind, { words = '', quiet = false, to = null }: Going = {}) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (to || named) rememberCardTo(to ?? '');
    named = to ?? '';
    if (kind.kind === ANY) rememberCardWords(words, quiet);
    sendStamp(kind.slug, event.currentTarget.querySelector('img'));
  };
  const link = (kind: SheetKind, with_: Going = {}) => ({ href: withRef(`/cards/${kind.slug}`, inviteCode), prefetch: false, onClick: going(kind, with_) });
  const tile = (kind: SheetKind, when: string, with_: Going = {}) => (
    <li key={kind.kind}>
      <Link {...link(kind, with_)} className={styles.tile} data-testid={`sheet.${kind.slug}`}>
        <Stamp file={kind.stamp} words={kind.kind === ANY ? 'Your words' : undefined} />
        <b>{kind.name}</b>
        {when ? <span>{when}</span> : null}
      </Link>
    </li>
  );
  const wide = (kind: SheetKind, words?: string) => (
    <li key={kind.kind} className={styles.wideCell}>
      <Link {...link(kind)} className={styles.wide} data-testid={`sheet.${kind.slug}`}>
        <Stamp file={kind.stamp} words={words} />
        <span><b>{kind.name}</b><span>{kind.line}</span></span>
      </Link>
    </li>
  );

  const forWho = found?.person ? `For ${found.person.said}` : '';
  const to = found?.person?.name ?? null;
  const [best, ...others] = found?.kinds ?? [];
  const lead = found && !found.ownFirst ? best : undefined;
  const more = found ? (lead ? others : found.kinds).slice(0, lead ? 7 : 8) : [];

  /** The card for any occasion, as the answer or under it. */
  const ownAnswer = (big: boolean) => {
    if (!found?.own || !own) return null;
    const { name, says, quiet } = found.own;
    const hard = quiet && !says;
    const title = !name ? own.name : hard || name !== says ? name : `“${says}”`;
    const line = hard ? 'A quiet picture, and room for your own words.'
      : !name ? own.line : name !== says ? `It says “${says}” under the picture. You can change that.` : 'Your words go under the picture.';
    return (
      <Link {...link(own, { words: says, quiet, to })} className={big ? styles.best : styles.also} data-testid="sheetOwn">
        {hard
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={cardPicture(QUIET_CARD.design, 'thumb')} alt="" width={360} height={384} className={styles.quiet} />
          : <Stamp file={own.stamp} words={name || 'Your words'} />}
        <span>
          <b>{big ? title : `Or a card that says “${says}”`}</b>
          {big ? <span>{[forWho, line].filter(Boolean).join('. ')}</span> : null}
          {big ? <em>Write this card</em> : null}
        </span>
      </Link>
    );
  };

  return (
    <div className={styles.sheet} data-few={few || undefined} data-soon={soon.length} data-testid="cardSheet">
      <form className={styles.ask} role="search" onSubmit={(event) => { event.preventDefault(); answers.current?.querySelector<HTMLAnchorElement>('a')?.click(); }}>
        <h1 id="card-sheet">What’s it for?</h1>
        <div className={styles.find}>
          <Search aria-hidden="true" />
          <input ref={box} type="search" value={typed} onChange={(event) => type(event.target.value)} placeholder="Birthday, Mom, get well…" aria-labelledby="card-sheet"
            autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" maxLength={80} data-testid="sheetFind" />
          {typed ? <button type="button" onClick={() => { type(''); box.current?.focus(); }} aria-label="Clear" data-testid="sheetClear"><X aria-hidden="true" /></button> : null}
        </div>
      </form>
      <p className="sr-only" role="status">{found ? (lead ? `${lead.name}${more.length ? `, and ${more.length} more` : ''}` : found.own?.name || own?.name || '') : ''}</p>

      {found ? (
        <div ref={answers} className={styles.found} data-testid="sheetFound">
          {lead ? (
            <Link {...link(lead, { to })} className={styles.best} data-testid={`sheetBest.${lead.slug}`}>
              <Stamp file={lead.stamp} />
              <span>
                <b>{lead.name}</b>
                <span>{[forWho, lead.open ? whenWords(lead, today) : `Back in ${dayLabel(lead, today)}`].filter(Boolean).join(' · ') || lead.line}</span>
                <em>{lead.open ? 'Write this card' : 'Have a look'}</em>
              </span>
            </Link>
          ) : ownAnswer(true)}
          {more.length ? (
            <section>
              <h2>{found.person ? `Also for ${found.person.said}` : 'Or one of these'}</h2>
              <ul className={styles.grid}>{more.map((kind) => tile(kind, whenWords(kind, today), { to }))}</ul>
            </section>
          ) : null}
          {lead ? ownAnswer(false) : null}
        </div>
      ) : (
        <nav aria-labelledby="card-sheet" className={styles.places}>
          {soon.length ? (
            <section className={styles.soon} data-testid="sheetSoon">
              <h2>Coming up</h2>
              <ul>
                {soon.map((kind) => (
                  <li key={kind.kind}>
                    <Link {...link(kind)} data-testid={`sheetSoon.${kind.slug}`}>
                      <Stamp file={kind.stamp} />
                      <span><b>{kind.name}</b><span>{whenWords(kind, today) || 'This season'}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {groups.map((group) => (
            <section key={group.id} className={styles[group.id]} data-testid={`sheetGroup.${group.id}`}>
              <h2>{group.name}</h2>
              <ul className={styles.grid}>
                {group.kinds.map((kind) => (kind.kind === 'birthday' || (few && kind.kind === ANY) ? wide(kind, kind.kind === ANY ? 'Your words' : undefined) : tile(kind, dayLabel(kind, today))))}
              </ul>
            </section>
          ))}
          {own && !few ? (
            <Link {...link(own)} className={styles.also} data-testid="sheetNotHere">
              <Stamp file={own.stamp} words="Your words" />
              <span><b>Not here?</b><span>Put your own words on a card.</span></span>
            </Link>
          ) : null}
        </nav>
      )}
      <p className={styles.credit}>The stamps are drawn with AI.</p>
      <div className={styles.after}>{children}</div>
    </div>
  );
}
