'use client';

// ============================================================
// "What's it for?" (/cards), the page every card starts from: the founder's sheet with "Real cards first", both picked on
// December 23, 2026 (docs/product/card-sheet-2026-12-23). A box that understands what is typed, then real cards: up to three
// days that are near, Birthday, and one's own picture. Every other occasion is a stamp under them. A tap opens that card's own
// page, and the card or the stamp goes along to its place there.
// The occasions, their days and the words people type for them are the server's (lib/publicShare `sheet`); what someone
// types stays on their device and never goes into an address.
// ============================================================

import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, Image as Picture, Search, X } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type { CardSheetList, SheetKind } from '@/lib/publicShare';
import { cardPicture } from './cardArt';
import { goToCard, type Going } from './cardGoing';
import { onPicture, withRef, YOURS } from './cardLinks';
import { dayFromHere, QUIET_CARD } from './cardOccasions';
import { backWords, comingUp, dayLabel, findCards, whenWords } from './cardSearch';
import Stamp from './Stamp';
import styles from './CardSheet.module.css';

const ANY = 'any_occasion';
/** Fewer than this and the stamps need no groups. */
const MANY = 20;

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
  // Somebody signed in came from the app, which this page leaves: a way back to where they were.
  const [canGoBack, setCanGoBack] = useState(false);
  useEffect(() => setCanGoBack(!!getAuthToken() && window.history.length > 1), []);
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
  // What people look for and there is no card of its own for, once they have stopped typing: which of our own occasions, or
  // 'other'. Never the words, and without saying who.
  const missing = found?.ownFirst && found.own?.name ? found.own.kind ?? 'other' : null;
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!missing || told.current.has(missing)) return undefined;
    const timer = window.setTimeout(() => { told.current.add(missing); api.recordCardWanted(missing); }, 1500);
    return () => window.clearTimeout(timer);
  }, [missing]);
  const soon = useMemo(() => comingUp(sheet.kinds, today), [sheet, today]);
  const own = sheet.kinds.find((kind) => kind.kind === ANY && kind.open) ?? null;
  // Birthday is a real card in every season (more than half of all cards sold are birthday cards), and so is one's own picture.
  const birthday = sheet.kinds.find((kind) => kind.kind === 'birthday' && kind.open) ?? null;
  const yours = sheet.own_picture ? sheet.kinds.find((kind) => kind.kind === sheet.own_picture?.kind && kind.open) ?? null : null;
  // The stamps: while there are few, the ones that aren't real cards above; then every one, in its group. A day's cards come
  // down once they can't be sent any more (founder, December 23, 2026); the box still finds them, and their page says when they're back.
  const up = sheet.kinds.filter((kind) => kind.open);
  const few = up.length < MANY;
  const others = up.filter((kind) => kind !== birthday && !(few && soon.includes(kind)));
  const anyDay = few ? [] : others.filter((kind) => kind.group === 'any');
  // While there are few, a hard day's card stands apart from the glad ones; "With care" is its group once there are many.
  const calm = few ? others.filter((kind) => kind.quiet) : [];
  const groups = (few ? [{ id: 'more', name: 'More cards', kinds: others.filter((kind) => !kind.quiet) }] : sheet.groups.filter((group) => group.id !== 'any').map((group) => ({ ...group, kinds: others.filter((kind) => kind.group === group.id) })))
    .filter((group) => group.kinds.length);

  /** `picture`: which of its page's pictures it opens on, or `YOURS`. */
  const link = (kind: SheetKind, going: Going = {}, picture = '') => ({ href: onPicture(withRef(`/cards/${kind.slug}`, inviteCode), picture), prefetch: false,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => goToCard(kind, going, event.currentTarget) });
  const real = (kind: SheetKind, line: string | undefined, id: string) => (
    <li key={kind.kind}>
      <Link {...link(kind, {}, kind.kind === 'christmas' ? '' : kind.picture?.design)} className={styles.card} data-testid={id}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {kind.picture ? <img src={cardPicture(kind.picture.design, 'thumb')} alt="" width={360} height={384} className={styles.picture} data-card /> : <Stamp className={styles.stamp} file={kind.stamp} />}
        <span><b>{kind.name}</b>{line ? <span>{line}</span> : null}{kind.picture?.note ? <small>{kind.picture.note}</small> : null}</span>
      </Link>
    </li>
  );
  const tile = (kind: SheetKind, when: string, going: Going = {}) => (
    <li key={kind.kind}>
      <Link {...link(kind, going)} className={styles.tile} data-testid={`sheet.${kind.slug}`}>
        <Stamp className={styles.stamp} file={kind.stamp} words={kind.kind === ANY ? 'Your words' : undefined} />
        <b>{kind.name}</b>
        {when ? <span>{when}</span> : null}
      </Link>
    </li>
  );

  const forWho = found?.person ? `For ${found.person.said}` : '';
  const to = found?.person?.name ?? null;
  const [best, ...close] = found?.kinds ?? [];
  const lead = found && !found.ownFirst ? best : undefined;
  const more = found ? (lead ? close : found.kinds).slice(0, lead ? 7 : 8) : [];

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
          : <Stamp className={styles.stamp} file={own.stamp} words={name || 'Your words'} />}
        <span>
          <b>{big ? title : `Or a card that says “${says}”`}</b>
          {big ? <span>{[forWho, line].filter(Boolean).join('. ')}</span> : null}
          {big ? <em>Write this card</em> : null}
        </span>
      </Link>
    );
  };

  return (
    <div className={styles.sheet} data-few={few || undefined} data-testid="cardSheet">
      <form className={styles.ask} role="search" onSubmit={(event) => { event.preventDefault(); answers.current?.querySelector<HTMLAnchorElement>('a')?.click(); }}>
        {canGoBack ? <button type="button" className={styles.back} onClick={() => window.history.back()} data-testid="sheetBack"><ChevronLeft aria-hidden="true" />Back</button> : null}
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
              <Stamp className={styles.stamp} file={lead.stamp} />
              <span>
                <b>{lead.name}</b>
                <span>{[forWho, lead.open ? whenWords(lead, today) : backWords(lead, today)].filter(Boolean).join(' · ') || lead.line}</span>
                <em>{lead.open ? 'Write this card' : 'Have a look'}</em>
              </span>
            </Link>
          ) : ownAnswer(true)}
          {more.length ? (
            <section>
              <h2>{found.person ? `Also for ${found.person.said}` : 'Or one of these'}</h2>
              <ul className={styles.grid}>{more.map((kind) => tile(kind, kind.open ? whenWords(kind, today) : backWords(kind, today), { to }))}</ul>
            </section>
          ) : null}
          {lead ? ownAnswer(false) : null}
        </div>
      ) : (
        <nav aria-labelledby="card-sheet" className={styles.places}>
          <div className={styles.top}>
            {soon.length ? (
              <section className={styles.soon} data-testid="sheetSoon">
                <h2>Coming up</h2>
                <ul className={styles.cards} data-count={soon.length}>{soon.map((kind) => real(kind, whenWords(kind, today) || 'This season', `sheetSoon.${kind.slug}`))}</ul>
              </section>
            ) : null}
            {birthday || yours ? (
              <section data-testid="sheetGroup.any">
                <h2>Any day</h2>
                <div className={styles.anyDay}>
                  <ul className={styles.cards} data-count={birthday && yours ? 2 : 1}>
                    {birthday ? real(birthday, birthday.line, `sheet.${birthday.slug}`) : null}
                    {yours && sheet.own_picture ? (
                      <li>
                        <Link {...link(yours, {}, YOURS)} className={styles.card} data-testid="sheet.yours">
                          <span className={`${styles.picture} ${styles.frame}`} aria-hidden="true" data-card><span><Picture />Your photo here</span></span>
                          <span><b>{sheet.own_picture.name}</b><span>{sheet.own_picture.line}</span></span>
                        </Link>
                      </li>
                    ) : null}
                  </ul>
                  {anyDay.length ? <ul className={styles.grid}>{anyDay.map((kind) => tile(kind, dayLabel(kind, today)))}</ul> : null}
                </div>
              </section>
            ) : null}
          </div>
          {groups.map((group) => (
            <section key={group.id} className={styles[group.id]} data-testid={`sheetGroup.${group.id}`}>
              <h2>{group.name}</h2>
              <ul className={styles.grid}>{group.kinds.map((kind) => tile(kind, dayLabel(kind, today)))}</ul>
            </section>
          ))}
          {calm.map((kind) => (
            <Link key={kind.kind} {...link(kind)} className={`${styles.also} ${styles.calm}`} data-testid={`sheet.${kind.slug}`}>
              <Stamp className={styles.stamp} file={kind.stamp} />
              <span><b>{kind.name}</b>{kind.line ? <span>{kind.line}</span> : null}</span>
            </Link>
          ))}
          {own && !few ? (
            <Link {...link(own)} className={styles.also} data-testid="sheetNotHere">
              <Stamp className={styles.stamp} file={own.stamp} words="Your words" />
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
