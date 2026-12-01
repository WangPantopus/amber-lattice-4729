'use client';

// ============================================================
// Look it over (holiday_cards): what the other person will get, before the
// card is sent, drawn with the parts their own Mailbox draws it with: the
// envelope in their Mailbox and the line under it, the sealed notice, the card
// sliding out of its envelope and its back. By email: the email, the page its
// link opens, and the card once they join with that address. By link: the
// page and the card once they join. It comes from the server's preview, which
// runs every check sending runs and keeps nothing.
// ============================================================

import { useState, type ReactNode } from 'react';
import type { HolidayCardPreview } from '@pantopus/api';
import { Mail } from 'lucide-react';
import type { MailItemV2 } from '@/types/mailbox';
import MailPiece, { pieceSentence } from '../MailPiece';
import { PieceLine, pieceLineBits } from '../MailRow';
import { CardLinkSignIn, CardLinkWords, LINK_PAGE_PANEL, LinkPageSignIn, LinkPageSummary, linkPageFront, type LinkPageLetter } from '../OpenLetterView';
import CardLinkScene from './CardLinkScene';
import CardFront from './CardFront';
import CardBack from './CardBack';
import { ON_CLOTH_BUTTON, ON_CLOTH_MUTED, ON_CLOTH_TEXT } from './AtTheTable';
import CardFlip from './CardFlip';
import { CardFromEnvelope, SealedNotice, useCardOpening } from './HolidayCardView';
import { cardMood, daysAway, emailGoesAt, longDay, SERIF } from './cardArt';
import CardPrint from './CardPrint';
import CardGreeting from './CardGreeting';
import { cardKindName, isThankYouCard } from './cardKind';
import CardTable from './CardTable';
import { useNoteLeaves } from './CardPaper';
import { launchFeatures } from '@/lib/featureFlags';
import wideStyles from './SendFlowWide.module.css';
import { useWindowMatches, WIDE_FLOW_SIDES } from './wideFlow';

// Their morning mail comes at 7 a.m. where they live: that's when it's in their Mailbox.
const MORNING = '7:00 a.m.';
// The email's small print, for a server that doesn't send it with the email's words.
const EMAIL_FOOTER = ['Pantopus — Your household, organized.', 'If you don’t know the sender, you can safely ignore this email.'];

const label = 'text-[11px] font-semibold uppercase leading-4 tracking-[0.06em] text-[#6b5a3e] [@media(prefers-color-scheme:dark)]:text-app-text-secondary';
const body = 'text-[15px] leading-[22px] text-[#374151] [@media(prefers-color-scheme:dark)]:text-app-text-strong';
const button = 'inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 text-[15px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d] focus-visible:ring-offset-2';
const shadow = 'rounded-[3px] shadow-[0_14px_30px_rgba(60,40,10,0.28)]';

/** Their Mailbox around the piece: the grey page and its day heading, as their Incoming shows it. */
function MailboxFrame({ day, children }: { day: string; children: ReactNode }) {
  return (
    <div className="mt-2 rounded-[20px] border border-[#e3d8c3] bg-app px-3.5 pb-4 pt-3.5 [@media(prefers-color-scheme:dark)]:border-app-border">
      <p className="px-1 text-[11px] font-semibold uppercase leading-4 tracking-[0.06em] text-app-text-secondary">{day}</p>
      <div className="mt-2.5">{children}</div>
    </div>
  );
}

/**
 * The back on its own, the size of the picture side (the flip lays it there), and their own photo as a print and voice
 * greeting as a cassette (a gift tag for Christmas with Jesus Christ) beside it, never covered, from their own uploads.
 */
function Back({ piece, forName }: { piece: MailItemV2; forName: string }) {
  const card = piece.card!;
  // A photo card's photo is its front (Wave 4.2): not laid beside it again.
  const photo = card.front ? null : card.photo ?? null;
  const voice = card.voice ?? null;
  const mood = cardMood(card.number, card.design, card.mood);
  return (
    <>
      <CardFlip
        showBack
        front={<CardFront design={card.design} caption={card.caption} paper={card.paper} year={card.year} mailedOn={piece.postmark?.date || piece.created_at} className={shadow} />}
        back={<CardBack number={card.number} paper={card.paper} fromName={piece.sender_display || 'Someone'} year={card.year} message={piece.content || ''} signature={card.signature ?? null} className={shadow} />}
      />
      {photo || voice ? (
        <div className={`-mt-4 flex items-start gap-[4%] px-[4%] ${photo ? 'justify-between' : 'justify-end'}`}>
          {photo ? (
            <div className="w-[48%] [container-type:inline-size]" data-testid="sendCardLookPhoto">
              <CardPrint
                source={{ own: photo.file_id }}
                width={photo.width}
                height={photo.height}
                alt={photo.alt}
                datedOn={mood === 'nostalgia' ? (piece.postmark?.date || piece.created_at) : null}
                className="w-full"
                opens
                live={photo.live ? { own: photo.live.file_id } : null}
              />
            </div>
          ) : null}
          {voice ? (
            <div className="mt-[7%] w-[44%]" data-testid="sendCardLookVoice">
              <CardGreeting
                source={{ own: voice.file_id }}
                durationMs={voice.duration_ms}
                forName={forName}
                fromName={piece.sender_display || 'you'}
                gift={mood === 'reverence'}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** The email's first line names the sender in bold, as the email does. */
function EmailLine({ line, sender }: { line: string; sender: string }) {
  if (!sender || !line.startsWith(sender)) return <>{line}</>;
  return <><strong>{sender}</strong>{line.slice(sender.length)}</>;
}

export default function LookItOver({
  preview,
  toName,
  toFirstName,
  byEmail,
  byLink = false,
  onCloth = false,
  improved = false,
  wide = false,
}: {
  /** The card improvements of November 28 are on (GET /cards `improved`): the link page as a guest opens it. */
  improved?: boolean;
  /**
   * In Look it over's wide layout (big-screens build, SendFlowWide.module.css): what they will see in their Mailbox at
   * the right, the card (or the email and the page its link opens) at the left, its back beside it from 1360 px.
   */
  wide?: boolean;
  preview: HolidayCardPreview;
  /** Their name as step 1 showed it, or the address typed for them. */
  toName: string;
  toFirstName: string;
  /** Not to a person: by email, or (`byLink`) as a link. */
  byEmail: boolean;
  byLink?: boolean;
  /** On the card's cloth (design plan Part 9): cream words and a glass button. */
  onCloth?: boolean;
}) {
  const { piece, email } = preview;
  const card = piece.card!;
  const sectionLabel = onCloth ? 'text-[11px] font-semibold uppercase leading-4 tracking-[0.06em] text-[#f6ecd9]/80' : label;
  const from = piece.sender_display || 'Someone';
  const first = toFirstName || toName;
  const sealed = card.sealed;
  // On the envelope: their own name, as their Mailbox addresses it; never an address line.
  const addressee = piece.recipient_name || toName;
  const { stage, plays, open } = useCardOpening(false);
  const [showBack, setShowBack] = useState(false);
  // A long note on two leaves, as the reader will see it (mail-cards-experience Part 9): Turn it over, Read on, Turn it back.
  const leaves = useNoteLeaves(piece.content || '', card.number, launchFeatures.cardTable);
  const [leafLifted, setLeafLifted] = useState(false);
  const readOn = showBack && Boolean(leaves) && !leafLifted;
  const [onTable, setOnTable] = useState(false);
  // Wide, from 1360 px: the front and the back lie open side by side, so there is nothing to turn.
  const sidesWindow = useWindowMatches(WIDE_FLOW_SIDES);
  const bothSides = wide && sidesWindow;
  // On Christmas morning the seal is off: the card leaves its envelope the way an unsealed one does.
  const unsealed: MailItemV2 = sealed ? { ...piece, card: { ...card, sealed: false } } : piece;
  // The real moment, full screen, as the other person would have it. Nothing is marked as read: nothing is sent yet.
  const theWayTheyWill = onTable ? (
    <CardTable
      card={{ ...card, sealed: false }}
      note={piece.content || ''}
      fromName={from}
      toName={addressee}
      mailedOn={piece.postmark?.date || piece.created_at}
      closeLabel="Back to Look it over"
      onClose={() => setOnTable(false)}
      mediaFrom={(fileId) => ({ own: fileId })}
    />
  ) : null;
  const openOnTable = launchFeatures.cardTable ? (
    <div className="mt-4 flex justify-center">
      <button
        type="button"
        data-testid="sendCardLookOnTable"
        onClick={() => setOnTable(true)}
        className={onCloth ? ON_CLOTH_BUTTON : `${button} border border-[#d6cbb6] bg-[#fffdf8] text-[#374151] hover:bg-[#f5efe3]`}
      >
        Open it the way they will
      </button>
    </div>
  ) : null;

  const guestOpen = improved && Boolean(preview.link_page?.guest_open);
  const intro = byLink
    ? guestOpen
      ? `Anyone with your link can open and read the card${sealed ? ' once Christmas morning arrives' : ' right away'} — no account needed. The first person to save it keeps it.`
      : `The first person to open your link keeps the card. The page it opens shows ${sealed ? 'the sealed envelope' : 'its picture'}, never your note; they open it in Pantopus once they join.`
    : byEmail
    ? guestOpen
      ? `They aren’t on Pantopus yet. The email never shows your note; ${sealed ? 'they get a reminder on Christmas morning when it opens.' : 'they can open and read the card right away without an account, and join free to keep it or write back.'}`
      : 'They aren’t on Pantopus yet. The email never shows your note; they read it in Pantopus once they join with this address.'
    : sealed
      ? 'It comes sealed and stays shut until Christmas morning. Use Back to change anything.'
      : card.arrival === 'christmas_morning'
        ? 'It comes on Christmas morning with the 7 a.m. mail. Use Back to change anything.'
        // Both sides already show side by side (founder's review, fix 3): no turning over to describe.
        : bothSides
          ? `Everything ${first} will receive. Preview how it opens, or go Back to change anything.`
          : `Open the envelope and turn the card over, the way ${first} will. Use Back to change anything.`;

  const linkPage: LinkPageLetter | null = preview.link_page ? {
    senderName: preview.link_page.sender_name,
    senderVerified: preview.link_page.sender_verified,
    senderKind: 'person',
    subject: piece.subject || `A ${cardKindName(card)}`,
    previewText: null,
    outcomeDescription: null,
    sentTo: preview.link_page.sent_to,
    createdAt: preview.link_page.sent_on,
    card: { holiday: card.holiday, year: card.year, sealed: preview.link_page.sealed, front: preview.link_page.front ?? null,
      by_link: preview.link_page.by_link, ...(guestOpen ? { guest_open: true } : {}),
      // A thank-you card (Wave 5): its name, strip and envelope on the page its link opens.
      ...(isThankYouCard(card) ? { kind: card.kind, name: card.name, strip: card.strip, envelope: card.envelope } : {}) },
  } : null;

  const headPart = (
      <div className={wide ? undefined : 'px-4 pt-3.5'}>
        <h2 className={`text-[22px] font-normal leading-7 ${onCloth ? ON_CLOTH_TEXT : 'text-[#0f172a] [@media(prefers-color-scheme:dark)]:text-app-text'}`} style={{ fontFamily: SERIF }}>
          {byEmail ? 'This is what they will see' : `This is what ${toName} will see`}
        </h2>
        <p className={`mt-1 text-[14px] leading-5 ${onCloth ? ON_CLOTH_MUTED : 'text-[#4e5563] [@media(prefers-color-scheme:dark)]:text-app-text-secondary'}`}>{intro}</p>
      </div>
  );
  const emailPart = email ? (
            <section aria-label="The email they get" data-testid="sendCardLookEmail" className="mx-3 mt-[18px]">
              <h3 className={`${sectionLabel} px-1`}>{preview.email_send_at ? `The email they get ${emailGoesAt(preview.email_send_at)}, your time` : sealed ? 'The email they get, now' : 'The email they get, right away'}</h3>
              <div className="mt-2 overflow-hidden rounded-2xl border border-[#e5e7eb] bg-white text-[#111827] shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
                <div className="border-b border-[#f3f4f6] px-3.5 py-2.5 text-[12px] leading-[17px] text-[#4e5563]">
                  <p className="truncate"><span className="font-semibold text-[#111827]">Pantopus</span> · to {toName}</p>
                  <p className="mt-0.5 text-[14px] font-semibold leading-[19px] text-[#111827]">{email.subject}</p>
                </div>
                <div className="bg-[#8b1d1d] px-4 pb-4 pt-5 text-center">
                  {email.picture ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={email.picture} alt="" className="-mx-4 -mt-5 mb-3 block h-auto w-[calc(100%+2rem)] max-w-none" />
                  ) : <Mail className="mx-auto h-[30px] w-[30px] text-[#fff7ed]" strokeWidth={1.8} aria-hidden />}
                  <p className="mt-1.5 text-[17px] font-semibold leading-[22px] text-[#fff7ed]">{email.heading}</p>
                </div>
                <div className="px-[18px] pb-4 pt-[18px]">
                  {email.lines.map((line, index) => (
                    <p key={line} className={`text-[14px] leading-[21px] text-[#374151] ${index > 0 ? 'mt-2.5' : ''}`}>
                      {index === 0 ? <EmailLine line={line} sender={from} /> : line}
                    </p>
                  ))}
                  <p className="mt-4 text-center">
                    <span className="inline-block rounded-[10px] bg-[#8b1d1d] px-6 py-[11px] text-[14px] font-semibold text-[#fff7ed]">{email.button}</span>
                  </p>
                  <p className="mt-3.5 text-center text-[11px] leading-4 text-[#5f6775]">{email.footnote}</p>
                </div>
                <div className="border-t border-[#e5e7eb] bg-[#f9fafb] px-4 py-2.5 text-center text-[10px] leading-[15px] text-[#5f6775]">
                  {(email.footer ?? EMAIL_FOOTER).map((line) => <p key={line}>{line}</p>)}
                </div>
              </div>
            </section>
          ) : null;
  const linkPart = linkPage ? (
            <section aria-label="The page its link opens" data-testid="sendCardLookLinkPage" className="mx-3 mt-[26px]">
              <h3 className={`${sectionLabel} px-1`}>The page its link opens</h3>
              {launchFeatures.cardTable ? (
                <div className="mt-2">
                  <CardLinkScene framed front={linkPageFront(linkPage)} improved={improved} cream={isThankYouCard(card) && card.envelope === 'cream'}>
                    <CardLinkWords letter={linkPage} />
                    <CardLinkSignIn letter={linkPage} />
                  </CardLinkScene>
                </div>
              ) : (
                <div className={`mt-2 ${LINK_PAGE_PANEL}`}>
                  <LinkPageSummary letter={linkPage} />
                  <LinkPageSignIn letter={linkPage} />
                </div>
              )}
            </section>
          ) : null;
  const afterPart = (
          <section aria-label={byLink ? 'After they join' : 'After they join with that address'} className={wide ? `mx-3 mt-[26px] ${wideStyles.lookAfter}` : 'mx-3 mt-[26px]'}>
            <h3 className={`${sectionLabel} px-1`}>{byLink ? 'After they join' : 'After they join with that address'}</h3>
            <MailboxFrame day="In their Mailbox">
              <div role="img" aria-label={pieceSentence(piece, false)}>
                <MailPiece item={piece} recipientName={addressee} opened={false} />
              </div>
              <div className="mt-4 grid grid-cols-2 items-start gap-3">
                <CardFront design={card.design} caption={card.caption} paper={card.paper} year={card.year} mailedOn={piece.postmark?.date || piece.created_at} className={shadow} />
                <Back piece={piece} forName={first} />
              </div>
              {openOnTable}
            </MailboxFrame>
          </section>
  );
  const mailPart = (
          <section aria-label={`In ${first}’s Mailbox`} className="mx-3 mt-[18px]">
            <h3 className={`${sectionLabel} px-1`}>In {first}’s Mailbox · {longDay(preview.arrives_on)}</h3>
            <MailboxFrame day="Today">
              {/* Right away (Wave 3.3) doesn't wait for their 7 a.m. mail: its row has no time. */}
              <div role="img" aria-label={card.arrival === 'now' ? pieceSentence(piece, false) : `${pieceSentence(piece, false)}. Comes at ${MORNING}`} className="p-1">
                <MailPiece item={piece} recipientName={addressee} opened={false} />
                <PieceLine bits={pieceLineBits(piece, card.arrival === 'now' ? '' : MORNING, false)} />
              </div>
            </MailboxFrame>
          </section>
  );
  const sealedPart = sealed ? (
            <section aria-label={`If ${first} taps it before Christmas`} className={wide ? `mx-4 mt-7 ${wideStyles.lookSealed}` : 'mx-4 mt-7'}>
              <h3 className={sectionLabel}>If {first} taps it before Christmas</h3>
              <SealedNotice
                from={from}
                day={longDay(preview.opens_on) || 'December 25'}
                when={preview.sealed_days != null ? daysAway(preview.sealed_days) : null}
                className="mt-2.5"
              />
            </section>
          ) : null;
  const frontPart = (
          <section aria-label={sealed ? 'On Christmas morning' : `When ${first} opens it`} className={wide ? `mx-4 mt-7 ${wideStyles.lookFront}` : 'mx-4 mt-7'}>
            <h3 className={sectionLabel}>{sealed ? 'On Christmas morning' : `When ${first} opens it`}</h3>
            <p className={`mt-1.5 ${onCloth ? `text-[15px] leading-[22px] ${ON_CLOTH_TEXT}` : body}`}>
              {sealed
                ? `The seal lifts at 7 a.m. where ${first} lives. The card slides out of the envelope picture side up.`
                : `A ${cardKindName(card)} from ${from.replace(/\.$/, '')}. It slides out of the envelope picture side up.`}
            </p>
            <div className={launchFeatures.cardTable ? 'mt-4' : 'mx-auto mt-4 max-w-[300px]'}>
              <CardFromEnvelope piece={unsealed} recipientName={addressee} opening={stage === 'opening'} plays={plays} showBack={showBack && !bothSides} leaves={leaves} leafLifted={leafLifted}>
                <div className="mt-[18px] flex flex-wrap items-center justify-center gap-2">
                  {/* Both sides already lie open side by side (wide, from 1360 px): nothing to turn. */}
                  {bothSides ? null : (
                  <button
                    type="button"
                    onClick={() => {
                      // Turned over, it always starts at the first leaf; Read on lifts it; then it turns back.
                      if (!showBack) { setLeafLifted(false); setShowBack(true); } else if (readOn) setLeafLifted(true); else setShowBack(false);
                    }}
                    aria-pressed={readOn ? undefined : showBack}
                    aria-label={readOn ? 'Read on, the note continues on a second leaf' : undefined}
                    data-testid="sendCardLookTurn"
                    className={`${button} border border-[#d6cbb6] bg-[#fffdf8] text-[#374151] hover:bg-[#f5efe3]`}
                  >
                    {!showBack ? 'Turn it over' : readOn ? 'Read on' : 'Turn it back'}
                  </button>
                  )}
                  {launchFeatures.cardTable ? (
                    <button
                      type="button"
                      data-testid="sendCardLookOnTable"
                      onClick={() => setOnTable(true)}
                      // On the cloth while the round's switch is on, a cream pill that reads on the dark cloth, at every width
                      // (founder's review, fix 2; on narrow screens too, coordinator, November 29).
                      className={improved && onCloth ? ON_CLOTH_BUTTON : `${button} px-3.5 text-[#7c4a2d] hover:bg-black/5 [@media(prefers-color-scheme:dark)]:text-[#e8b996]`}
                    >
                      Open it the way they will
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="sendCardLookOpenAgain"
                      onClick={() => { setShowBack(false); open(); }}
                      className={`${button} px-3.5 text-[#7c4a2d] hover:bg-black/5 [@media(prefers-color-scheme:dark)]:text-[#e8b996]`}
                    >
                      Open it again
                    </button>
                  )}
                </div>
              </CardFromEnvelope>
            </div>
          </section>
  );
  const backPart = (
          <section aria-label="On the back" className={wide ? `mx-4 mt-6 ${wideStyles.lookBack}` : 'mx-4 mt-6'}>
            <h3 className={sectionLabel}>On the back</h3>
            <div className={launchFeatures.cardTable ? 'mt-3.5' : 'mx-auto mt-3.5 max-w-[300px]'}>
              <Back piece={piece} forName={first} />
            </div>
          </section>
  );

  if (wide) {
    // Look it over's wide layout (SendFlowWide.module.css): this box gives way to the step's grid. At the right what they
    // will see in their Mailbox; at the left the card (its back beside it from 1360 px), or the email, the page its link
    // opens and the card after they join. Read in the same order as on a phone.
    return (
      <div className={wideStyles.lookParts}>
        <div className={wideStyles.lookTop}>
          {headPart}
          {byEmail ? null : mailPart}
        </div>
        {/* What they'll see when they open it lies with the card, the sealed notice too, so the right column stays short
            enough for "Seal and send" to stay in sight. */}
        <div className={wideStyles.lookCards}>
          {byEmail ? <>{emailPart}{linkPart}{afterPart}</> : <>{sealedPart}{frontPart}{backPart}</>}
        </div>
        {theWayTheyWill}
      </div>
    );
  }
  return (
    <div>
      {headPart}
      {byEmail ? (
        <>
          {emailPart}
          {linkPart}
          {afterPart}
        </>
      ) : (
        <>
          {mailPart}
          {sealedPart}
          {frontPart}
          {backPart}
        </>
      )}
      {theWayTheyWill}
    </div>
  );
}
