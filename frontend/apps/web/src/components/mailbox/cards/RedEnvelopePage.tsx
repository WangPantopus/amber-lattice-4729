'use client';

// ============================================================
// The page a red envelope is made on (/cards/lunar-new-year; December 23, 2026): an envelope by whose New Year it is, a blessing
// to stand at the head of the slip, then the maker every card without an account is made with (GuestCardMaker, `redLook`).
// "See how it opens" plays the reader's own page from the first evening to the morning. The envelopes, days and strip are the
// server's (lib/publicShare `occasions`), the words cardOccasions' and the blessings redEnvelopes'.
// ============================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import type { CardKind, EscrowedMailView } from '@pantopus/api';
import type { PublicOccasion } from '@/lib/publicShare';
import { dayWords, occasionAnswers, occasionWords } from './cardOccasions';
import type { TableCard } from './CardTable';
import { useBeforeDay } from './dayClock';
import GuestCardMaker from './GuestCardMaker';
import { CardTop, Foot, TablePage } from './PublicCards';
import { RedMeaning, redLook } from './RedEnvelope';
import RedEnvelopeDay from './RedEnvelopeDay';
import { blessingOf, blessingsFor, faceOf, redArt, sayingArt, type NewYear, type Script } from './redEnvelopes';
import { landHere } from './stampTravel';
import page from './PublicCards.module.css';
import styles from './RedEnvelope.module.css';

// Which envelope and blessing, for as long as this tab is open: coming back finds them as they were.
const KEPT = 'pantopus.redEnvelope';
type Choice = { design: string; script: Script; said: Partial<Record<NewYear, string>> };
const kept = (): Choice | null => { try { return JSON.parse(window.sessionStorage.getItem(KEPT) ?? 'null') as Choice | null; } catch { return null; } };
const keep = (choice: Choice) => { try { window.sessionStorage.setItem(KEPT, JSON.stringify(choice)); } catch { /* Private windows may refuse it. */ } };
/** The envelope someone reading in Vietnamese or Korean would look for first; null: the first of them. */
const byLanguage = (language: string): string | null => (/^vi\b/i.test(language) ? 'lunar-mai' : /^ko\b/i.test(language) ? 'lunar-seollal' : null);

export default function RedEnvelopePage({ occasion, inviteCode, picture: tapped = null, before: server, today }: {
  occasion: PublicOccasion;
  inviteCode: string | null;
  /** The envelope it opens on, by the address. */
  picture?: string | null;
  /** New Year's morning hasn't come, by the server's clock. */
  before: boolean;
  today: string;
}) {
  const words = occasionWords(occasion.kind);
  const [choice, setChoice] = useState<Choice>({ design: tapped ?? occasion.designs[0].id, script: 'hant', said: {} });
  useEffect(() => {
    const was = kept();
    const own = byLanguage(navigator.language);
    const script: Script = was?.script ?? (/^zh\b(?!.*(hant|tw|hk|mo))/i.test(navigator.language) ? 'hans' : 'hant');
    const design = tapped ?? was?.design ?? own;
    setChoice((now) => ({ said: was?.said ?? now.said, script, design: occasion.designs.some((one) => one.id === design) ? design! : now.design }));
  }, [tapped, occasion.designs]);
  const choose = (next: Partial<Choice>) => setChoice((now) => { const made = { ...now, ...next }; keep(made); return made; });

  const design = occasion.designs.find((one) => one.id === choice.design) ?? occasion.designs[0];
  const { newYear, paper } = faceOf(design.id);
  const blessings = blessingsFor(newYear, choice.script);
  // The same wish in the other letters, when those change.
  const wished = choice.said[newYear]?.replace(/^han[ts]-/, `${choice.script}-`);
  const blessing = blessings.find((one) => one.id === wished) ?? blessings[0];
  const day = design.sealed_day ?? occasion.sealed_day;
  const before = useBeforeDay(day, occasion.sealed_hour ?? 0, server);

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { landHere('card', occasion.slug, root.current?.querySelector<HTMLElement>('[data-lands]') ?? null); }, [occasion.slug]);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'occasion', occasion: occasion.kind }); }, [occasion.kind]);
  const [sample, setSample] = useState(false);
  const [begin, setBegin] = useState(0);
  const look = useMemo(() => redLook({ design: design.id, paper: design.paper, year: occasion.year, table: design.table, blessing: blessingOf(blessing.id) }), [design.id, design.paper, design.table, occasion.year, blessing.id]);
  if (!words) return null;
  const said = dayWords(words, before);
  const table: TableCard = {
    design: design.id, number: null, caption: design.caption, paper: design.paper, table: design.table, mood: design.mood ?? null, year: occasion.year, sealed: false, credit: design.credit ?? null,
    kind: occasion.kind as CardKind, name: occasion.name, strip: occasion.strip, blessing: blessing.id,
  };
  return (
    <TablePage table={design.table}>
      <div ref={root} className={`${page.one} ${page.occasion}`} data-testid={`occasionCards.${occasion.slug}`}>
        <CardTop slug={occasion.slug} stamp={words.art.stamp} inviteCode={inviteCode} />
        <header className={page.occasionHead}>
          <h1>{said.heading}</h1>
          <p>{said.lead}</p>
          <fieldset className={styles.faces}>
            <legend className="sr-only">Pick an envelope</legend>
            {occasion.designs.map((one, i) => (
              <label key={one.id}>
                <input type="radio" name="red-envelope" value={one.id} checked={one.id === design.id} onChange={() => choose({ design: one.id })} aria-label={`${one.caption}, envelope ${i + 1}`} data-testid={`redFace.${one.id}`} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={redArt(one.id)} alt="" width={260} height={484} />
                <span aria-hidden="true">{one.caption}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className={styles.sayings}>
            <legend className="sr-only">Pick a blessing</legend>
            <div className={styles.sayingsTop} aria-hidden={newYear !== 'chinese' || undefined}>
              <span>What it wishes them</span>
              {newYear === 'chinese' ? (
                <span className={styles.scripts} role="group" aria-label="Characters">
                  <button type="button" aria-pressed={choice.script === 'hant'} aria-label="Traditional characters" onClick={() => choose({ script: 'hant' })} data-testid="redScript.hant"><span lang="zh-Hant">繁體</span></button>
                  <button type="button" aria-pressed={choice.script === 'hans'} aria-label="Simplified characters" onClick={() => choose({ script: 'hans' })} data-testid="redScript.hans"><span lang="zh-Hans">简体</span></button>
                </span>
              ) : null}
            </div>
            <div className={styles.row}>
              {blessings.map((one) => (
                <label key={one.id}>
                  <input type="radio" name="red-blessing" value={one.id} checked={one.id === blessing.id} onChange={(event) => { choose({ said: { ...choice.said, [newYear]: one.id } }); event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }} aria-label={one.means ? `${one.words}: ${one.means}` : one.words} data-testid={`redSaying.${one.id}`} />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <i style={{ backgroundImage: `url(${redArt(`${paper}-slip`)})` }}><img src={sayingArt(one.id)} alt="" loading="lazy" /></i>
                  {one.means ? <span aria-hidden="true">{one.means}</span> : null}
                </label>
              ))}
            </div>
          </fieldset>
        </header>
        <GuestCardMaker
          occasion={occasion}
          beforeDay={before}
          sealedDay={design.sealed_day}
          design={{ ...design, number: design.number ?? 0, slug: occasion.slug }}
          table={table}
          year={occasion.year}
          mailedOn={today}
          look={look}
          blessing={blessing.id}
          words={<RedMeaning blessing={blessing} />}
          onPreview={() => setSample(true)}
          begin={begin}
          after={null}
        />
      </div>
      <section className={page.questions} aria-labelledby="occasion-questions">
        <h2 id="occasion-questions">Questions people ask</h2>
        <dl>
          {occasionAnswers(words, before).map(({ q, a }) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}
        </dl>
        <Foot guide={false} />
      </section>
      {sample ? (
        <RedEnvelopeDay
          sample={{ note: words.sample.note, blessing: blessing.id, day: day ?? today, paper: design.paper, year: occasion.year, strip: occasion.strip }}
          letter={{ senderName: words.sample.from, createdAt: today, card: { kind: occasion.kind, name: occasion.name, sealed: false, face: design.id } } as unknown as EscrowedMailView['mail']}
          onWrite={() => { setSample(false); setBegin((n) => n + 1); }}
          onClose={() => setSample(false)}
        />
      ) : null}
    </TablePage>
  );
}
