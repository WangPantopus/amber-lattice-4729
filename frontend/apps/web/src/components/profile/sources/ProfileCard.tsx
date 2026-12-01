'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, Printer } from 'lucide-react';
import type { ProfileBlock, ProfileInk, ProfileKnownForBlock, ProfileKnownForLine, ProfileLine, ProfileLinesBlock, ProfilePage, ProfileSaysBlock } from '@pantopus/api';
import QRCode from '@/components/ui/QRCode';
import { HowLine, InkGlyph, LineText, howText, inkOf } from './ink';
import { WhoRow } from './KnownFor';
import { RingMark } from './RingArt';
import { SKIES, SummaryWell, dayText } from './SourcesProfile';
import { overline } from './blocks';
import { printOnly } from './print';

// The card (board 17): a person's record on two faces, made to hand over, send or print. It is drawn from the page this
// viewer gets and nothing else, so a part that doesn't reach them isn't on it, and nothing says it was left out.

/** Groups of lines that never go on the card: the person's own links and job reviews are not "the record". */
const NOT_ON_CARD = new Set(['links', 'reviews']);
const RANK: Record<ProfileInk, number> = { seen: 0, signed: 1, said: 2 };
/** As drawn: three Seen, two Signed and one Said when there are that many; any free place goes to the strongest. */
const QUOTA: Record<ProfileInk, number> = { seen: 3, signed: 2, said: 1 };
const MAX_LINES = 6;

function allBlocks(page: ProfilePage): ProfileBlock[] {
  return (Array.isArray(page.tabs) ? page.tabs : []).flatMap((tab) => (Array.isArray(tab?.blocks) ? tab.blocks : [])).filter(Boolean);
}

/** The lines on the back: the key lines first, then the Record's in its order, each once, the strongest inks first. */
export function cardLines(page: ProfilePage): ProfileLine[] {
  const groups = allBlocks(page)
    .filter((block): block is ProfileLinesBlock => block.kind === 'lines' && !NOT_ON_CARD.has(String(block.id)))
    .map((block, i) => ({ block, i, at: block.id === 'key_lines' ? 0 : String(block.id).startsWith('record_') ? 1 : 2 }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const said = new Set<string>();
  const lines: ProfileLine[] = [];
  for (const { block } of groups) {
    for (const line of Array.isArray(block.lines) ? block.lines : []) {
      const text = typeof line?.text === 'string' ? line.text.trim() : '';
      if (!text || said.has(text.toLowerCase())) continue;
      said.add(text.toLowerCase());
      lines.push({ ...line, ink: inkOf(line.ink) });
    }
  }
  const picked = new Set<ProfileLine>();
  for (const ink of ['seen', 'signed', 'said'] as const) {
    lines.filter((line) => line.ink === ink).slice(0, QUOTA[ink]).forEach((line) => picked.add(line));
  }
  for (const line of [...lines].sort((a, b) => RANK[a.ink] - RANK[b.ink])) {
    if (picked.size >= MAX_LINES) break;
    picked.add(line);
  }
  return lines.filter((line) => picked.has(line)).sort((a, b) => RANK[a.ink] - RANK[b.ink]);
}

/** Says, as the page sends it (only while that part reaches this viewer). */
function cardSays(page: ProfilePage): string | null {
  const block = allBlocks(page).find((b) => b.kind === 'says') as ProfileSaysBlock | undefined;
  const text = block?.line?.text?.trim();
  return text || null;
}

/** The first Known-for line others can read: never the viewer's own line, which may be shown to nobody else. */
function cardKnown(page: ProfilePage): { title: string; line: ProfileKnownForLine } | null {
  const block = allBlocks(page).find((b) => b.kind === 'known_for') as ProfileKnownForBlock | undefined;
  const line = (block?.lines || []).find((l) => l?.text?.trim() && !l.mine);
  return block && line ? { title: block.title || 'Known for', line } : null;
}

// Card-sized side by side and on paper; on a phone the faces close up around what they hold.
const face = 'card-face w-full max-w-[23.125rem] md:min-h-[37.875rem] rounded-3xl border border-app bg-surface overflow-hidden flex flex-col shadow-[0_12px_32px_rgba(17,24,39,0.14)]';

function Front({ page, codeUrl }: { page: ProfilePage; codeUrl: string }) {
  const header = page.header;
  const name = header.name?.trim() || 'Pantopus member';
  const firstName = header.first_name?.trim() || name.split(/\s+/)[0];
  const place = header.place?.label ? header.place : null;
  const sky = place ? SKIES[String(place.sky || '').split('_')[0]] ?? null : null;
  const sub = [header.headline?.trim() || null, place?.label ?? null].filter(Boolean).join(' · ');
  const says = cardSays(page);
  const known = cardKnown(page);
  return (
    <article aria-label={`${name}'s card, front`} className={face}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {sky ? <div className="h-[7.75rem] shrink-0"><img src={sky} alt="" aria-hidden="true" className="w-full h-full object-cover" /></div> : null}
      <div className={`self-center shrink-0 ${sky ? '-mt-[88px]' : 'mt-7'}`}>
        <RingMark rings={header.rings} name={name} hasName={Boolean(header.name?.trim())} photoUrl={header.portrait_url} seed={String(header.user_id || name)} />
      </div>
      <div className="px-6 pt-1.5 flex flex-col items-center gap-0.5 text-center">
        <h2 className="text-[1.75rem] leading-[2.125rem] font-bold tracking-[-0.02em] text-app [overflow-wrap:anywhere]">{name}</h2>
        {sub ? <p className="text-sm leading-5 text-app-secondary [overflow-wrap:anywhere]">{sub}</p> : null}
      </div>
      {says || known ? (
        <div className="px-7 pt-[1.125rem] flex flex-col gap-3.5">
          {says ? <p className="font-serif italic text-[1.1875rem] leading-[1.625rem] text-center text-app line-clamp-4 [overflow-wrap:anywhere]">{says}</p> : null}
          {says && known ? <div aria-hidden="true" className="h-px bg-[rgb(var(--app-border))]" /> : null}
          {known ? (
            <section aria-label={known.title} className="flex flex-col gap-1.5">
              <h3 className={overline}>{known.title}</h3>
              <p className="text-[0.9375rem] leading-[1.3125rem] text-app line-clamp-3 [overflow-wrap:anywhere]">{known.line.text}</p>
              <WhoRow line={known.line} size={20} />
            </section>
          ) : null}
        </div>
      ) : null}
      <div className="mt-auto px-6 pt-5 pb-[1.375rem] flex items-center gap-3.5">
        <span className="shrink-0 rounded-md border border-gray-200 bg-white p-0.5">
          <QRCode value={codeUrl} size={60} label={`A code that opens ${firstName}'s profile`} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-5 font-semibold text-app">Open {firstName}&apos;s profile</p>
          <p className="text-xs leading-4 text-app-muted">Point a camera at the code</p>
        </div>
        <span className="shrink-0 text-sm font-bold tracking-[-0.02em] text-app">Pantopus</span>
      </div>
    </article>
  );
}

function Back({ page }: { page: ProfilePage }) {
  const header = page.header;
  const name = header.name?.trim() || 'Pantopus member';
  const firstName = header.first_name?.trim() || name.split(/\s+/)[0];
  const asOf = dayText(page.footer?.as_of || header.rings?.now);
  const lines = cardLines(page);
  // Every shared page ends with the same sentence (rule 4.3), whichever parts are on; a link's page sends it.
  const chose = page.footer?.text?.trim() || `${firstName} chose what this page shows.`;
  return (
    <article aria-label={`${name}'s card, back`} className={`${face} px-6 pt-6 pb-[1.375rem] gap-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 className="text-[1.0625rem] leading-[1.4375rem] font-semibold text-app">The record</h2>
        {asOf ? <p className="text-xs leading-4 text-app-muted">As of {asOf}</p> : null}
      </div>
      {page.summary ? <SummaryWell summary={page.summary} onOpenRecord={null} className="" /> : null}
      {lines.length > 0 ? (
        <ul className="flex flex-col gap-[0.6875rem]">
          {lines.map((line, i) => (
            <li key={`${line.text}-${i}`} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 items-start">
              <InkGlyph ink={line.ink} />
              <div className="min-w-0">
                <LineText ink={line.ink} className="line-clamp-2">{line.text}</LineText>
                <HowLine className="line-clamp-2">{howText(line.ink, line.how)}</HowLine>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto pt-3 border-t border-[rgb(var(--app-border-subtle))] flex flex-col gap-1">
        <p className="text-xs leading-4 text-app-muted">
          Seen: Pantopus&apos;s own records. Signed: confirmed by the one named. Said: {firstName}&apos;s words.
        </p>
        <p className="text-xs leading-4 font-semibold text-app">{chose}</p>
      </div>
    </article>
  );
}

// "Save as PDF": the two faces side by side on one sheet, card-sized, in the light theme, nothing else of the page.
const CARD_PRINT_CSS = `
@media print {
  @page { margin: 12mm; }
  ${printOnly('profile-card')}
  .profile-card .card-faces { display: flex !important; flex-wrap: nowrap !important; justify-content: center !important; gap: 24px !important; zoom: 0.9; }
  .profile-card .card-face { width: 23.125rem !important; min-height: 37.875rem !important; flex: none !important; box-shadow: none !important; border-color: rgb(209 213 219) !important; break-inside: avoid; }
}
`;

export interface ProfileCardPageProps {
  /** The page this viewer gets (the owner's card: what anyone with the link gets). */
  page: ProfilePage;
  /** What the code opens: the main link, or the link for one purpose the card was opened from. */
  codeUrl: string;
  /** Back to the page the card came from. */
  back: { href: string; label: string };
  /** "Your card" or "Maria's card". */
  title: string;
  /** Under the title, on screen only (the owner's words about what the card shows). */
  note?: ReactNode;
}

/** The card on a page of its own (`?card=1`): the two faces, and over them a way back and "Save as PDF". */
export default function ProfileCardPage({ page, codeUrl, back, title, note }: ProfileCardPageProps) {
  return (
    <div className="profile-card">
      <style>{CARD_PRINT_CSS}</style>
      <div className="print:hidden mx-auto w-full max-w-[48.5rem] flex flex-col gap-2 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <Link
            href={back.href}
            className="-ml-2 inline-flex items-center gap-1 min-h-[2.75rem] pr-2 rounded-lg text-[0.9375rem] font-semibold text-app-link hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)]"
          >
            <ChevronLeft aria-hidden="true" className="w-5 h-5" strokeWidth={2.25} />{back.label}
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[2.75rem] px-4 rounded-xl bg-primary-600 text-white text-[0.9375rem] font-semibold hover:bg-primary-700 inline-flex items-center justify-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]"
          >
            <Printer aria-hidden="true" className="w-4 h-4" />Save as PDF
          </button>
        </div>
        <h1 className="text-[1.375rem] leading-7 font-bold tracking-[-0.01em] text-app">{title}</h1>
        {note ? <div className="text-[0.8125rem] leading-[1.125rem] text-app-secondary">{note}</div> : null}
      </div>
      <div className="card-faces flex flex-wrap justify-center gap-6">
        <Front page={page} codeUrl={codeUrl} />
        <Back page={page} />
      </div>
    </div>
  );
}
