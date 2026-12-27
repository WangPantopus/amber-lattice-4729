'use client';

// ============================================================
// A card you sent (Mail drawings M3, M4, M5): the envelope as it reached
// them, the card you sent (both sides side by side on wider screens; turn it
// over on phones) with your own note, its trail, and while it can still be
// taken back, "Changed your mind?". Like real mail, a card never tells you
// when it was opened. Only its sender can open this page.
// ============================================================

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, ChevronLeft, Loader2, Lock, MailWarning } from 'lucide-react';
import { useCardExchange, useEmailHolidayCardAgain, useHolidayCards, useSentCard, useTakeBackCardReply, useTakeBackHolidayCard } from '@/lib/mailbox-queries';
import { toast } from '@/components/ui/toast-store';
import MailPiece from '../MailPiece';
import { calendarDay } from '../MailRow';
import { mailLoadMessage } from '../mailLoadMessage';
import useMailAddressee from '../useMailAddressee';
import CardFront from '../cards/CardFront';
import CardBack from '../cards/CardBack';
import CardFlip from '../cards/CardFlip';
import CardShareSheet from '../cards/CardShareSheet';
import CardTable from '../cards/CardTable';
import { askTakeBack, takeBackMessage } from '../cards/takeBack';
import { cardMood, firstNameOf, shortDay, WAX } from '../cards/cardArt';
import CardPrint, { useCardMediaUrl } from '../cards/CardPrint';
import { PhotoFrontContext, type PhotoFront } from '../cards/PhotoCardFront';
import { CardStripContext, cardStrip, isEverydayPhotoCard, kindFields } from '../cards/cardKind';
import CardGreeting from '../cards/CardGreeting';
import CardLinkActions from '../cards/CardLinkActions';
import { linkOpened, sentEnvelope, sentEnvelopeName, sentFirst, sentStatusLine, sentTravelLine, trailLabel, trailWhen } from './sentWords';
import { launchFeatures } from '@/lib/featureFlags';

const label = 'text-[11px] font-semibold uppercase leading-4 tracking-[0.06em] text-app-text-secondary';
const shadow = 'rounded-[3px] shadow-[0_14px_30px_rgba(60,40,10,0.28)]';
const button = 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2';

/** "4:00 a.m.", by your clock. */
function clock(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(' AM', ' a.m.').replace(' PM', ' p.m.');
}

// The trail's dots: wax red when you sealed it, green once it's with them, dark for the carrier and the email.
const DOT: Record<string, string> = { sealed: WAX, delivered: '#047857', joined: '#047857', opens: '#047857', picked_up: '#1f2937', emailed: '#1f2937', returned: '#6b7280' };

function BackToSent({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex flex-shrink-0 items-center px-2 py-1.5 md:hidden">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-medium text-app-text-secondary hover:bg-app-hover hover:text-app-text"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
        Sent
      </button>
    </div>
  );
}

export default function SentPieceView({ id }: { id: string }) {
  const router = useRouter();
  const { timeZone } = useMailAddressee();
  const { data: piece, isLoading, error, refetch } = useSentCard(id);
  const takeBack = useTakeBackHolidayCard();
  const emailAgain = useEmailHolidayCardAgain();
  // With digital stamps on, taking a card back gives its stamp back.
  const { data: holidayCards } = useHolidayCards({ enabled: launchFeatures.holidayCards && launchFeatures.mailbox });
  const [showBack, setShowBack] = useState(false);
  const [takeBackError, setTakeBackError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [onTable, setOnTable] = useState(false);
  const [sharing, setSharing] = useState(false);
  // A photo card's photo (Wave 4.2), for its front: from the sender's own route, never covered for them.
  const frontFile = piece?.card?.front && piece.card.photo ? piece.card.photo.file_id : null;
  const { url: frontUrl } = useCardMediaUrl(frontFile ? { sent: id, fileId: frontFile } : null);
  const backToSent = () => router.push('/app/mailbox/sent');
  // Write back (mail-cards-experience Part 3): the joined pair opens from Sent for both people, the card's sender (once its
  // reply has come) and the reply's writer.
  const isReply = Boolean(piece?.card_reply);
  const joined = useCardExchange(id, { enabled: Boolean(piece && (isReply || (piece.kind === 'card' && !piece.sealed))) });
  const pair = joined.data ?? null;
  const [joinedOpen, setJoinedOpen] = useState(false);
  const takeBackReply = useTakeBackCardReply(piece?.card_reply?.card_id ?? id);
  // Send this card to someone else (mail-cards-experience Part 6): only while another card can go now (a stamp left, or
  // by link with none; without stamps, today's card not used).
  const canSendAgain = Boolean(holidayCards?.open) && launchFeatures.cardTable && (holidayCards?.postage_enabled
    ? Boolean(holidayCards?.link_free) || (holidayCards?.stamps?.available ?? 0) > 0
    : !(holidayCards?.today && holidayCards.today.status !== 'withdrawn'));
  // …and only with a picture Pick a card has now (a thank-you one while its days are open, the photo card while it's
  // offered): never one taken out of Pantopus (founder, 2026-11-30), which would open an empty Write on the back.
  const pictureOffered = (design: string) => Boolean(holidayCards && (holidayCards.designs.some((d) => d.id === design)
    || holidayCards.thank_you?.designs.some((d) => d.id === design) || holidayCards.photo_card?.design === design
    || holidayCards.photo_card_everyday?.design === design));

  if (isLoading) {
    return (
      <div className="h-full overflow-y-auto" role="status" aria-label="Opening your mail">
        <BackToSent onBack={backToSent} />
        <div className="mx-auto max-w-2xl space-y-4 px-4 py-5">
          <div className="h-6 w-56 rounded bg-app-surface-sunken animate-pulse" />
          <div className="h-3 w-40 rounded bg-app-surface-sunken animate-pulse" />
          <div className="h-[150px] max-w-[358px] rounded-md bg-app-surface-sunken animate-pulse" />
        </div>
      </div>
    );
  }

  // Not theirs, or taken back: the server's sentence ("This card isn’t here any more."); trouble: try again.
  if (error || !piece) {
    const gone = error?.status === 404;
    return (
      <div className="flex h-full flex-col">
        <BackToSent onBack={backToSent} />
        <div className="flex flex-1 items-center justify-center p-8">
          <div role="alert" className="max-w-sm text-center">
            <h2 className="mb-1 text-base font-semibold text-app-text">{gone ? mailLoadMessage(error) : 'Couldn’t open this mail'}</h2>
            {gone ? null : <p className="mb-4 text-sm text-app-text-secondary">{mailLoadMessage(error)}</p>}
            <button
              type="button"
              onClick={gone ? backToSent : () => { void refetch(); }}
              className={`${button} mt-3 bg-primary-600 text-white hover:bg-primary-700 focus-visible:ring-primary-500`}
            >
              {gone ? 'Back to Sent' : 'Try again'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const name = piece.to_name || 'them';
  const first = sentFirst(piece);
  const card = piece.card;
  // A photo card (Wave 4.2): its photo, in its frame, is the card's front here, and isn't shown again beside it.
  const photoFront: PhotoFront | null = card.design && card.front && card.photo ? {
    design: card.design, frame: card.front.frame, style: card.front.style ?? null, caption: card.front.caption, alt: card.photo.alt,
    aspect: card.photo.width && card.photo.height ? card.photo.width / card.photo.height : null, src: frontUrl,
  } : null;
  const front = card.design ? (
    <CardFront design={card.design} caption={card.caption} paper={card.paper ?? '#f7eee0'} year={card.year ?? new Date(piece.sent_at).getFullYear()} mailedOn={piece.envelope.postmarked_on ?? piece.sent_at} className={shadow} />
  ) : null;
  const back = <CardBack number={card.number} paper={card.paper ?? '#f7eee0'} fromName={piece.envelope.from} year={card.year ?? new Date(piece.sent_at).getFullYear()} message={piece.note} signature={card.signature ?? null} className={shadow} />;
  const delivered = piece.status === 'delivered' || piece.status === 'claimed';
  const byLinkUnopened = Boolean(piece.by_link) && !linkOpened(piece);
  const theirMailbox = delivered
    ? `In ${first}’s Mailbox`
    : byLinkUnopened ? 'Once someone opens your link' : (piece.by_email ? 'Once they claim it' : `Addressed to ${first}`);

  const doTakeBack = async () => {
    const sentToday = calendarDay(new Date(piece.sent_at), timeZone) === calendarDay(new Date(), timeZone);
    if (!(await askTakeBack({ byEmail: piece.by_email, byLink: piece.by_link, sentToday, postage: Boolean(holidayCards?.postage_enabled), notEmailed: Boolean(piece.email_send_at || piece.email_status), noStamp: piece.no_stamp }))) return;
    setTakeBackError(null);
    takeBack.mutate(piece.id, {
      onSuccess: () => { toast.success('You took your card back.'); router.push('/app/mailbox/sent'); },
      // Too late (the carrier has it, or they have it): the card stays, as it is now.
      onError: (err) => { setTakeBackError(takeBackMessage(err)); void refetch(); },
    });
  };

  // Email it again: one more try of an email that didn't go out. The server says why when it still doesn't.
  const doEmailAgain = () => {
    setEmailError(null);
    emailAgain.mutate(piece.id, {
      onSuccess: () => { toast.success('We emailed them.'); void refetch(); },
      // Every answer of this route carries words to show (CARD_EMAIL_FAILED is a 503 with what to do next).
      onError: (err) => { setEmailError(err.serverCode ? err.message : mailLoadMessage(err)); void refetch(); },
    });
  };
  const emailTo = piece.email_to || name;

  return (
    <div className="flex h-full flex-col md:overflow-hidden" data-testid="mailSentPiece">
      {/* The same full-screen moment they have. Your own note is shown, so it opens as it did for them, seal or none. */}
      {onTable && card.design ? (
        <CardTable
          card={{ design: card.design, number: card.number, caption: card.caption, paper: card.paper ?? '#f7eee0', table: card.table, year: card.year ?? new Date(piece.sent_at).getFullYear(), sealed: false, verse: card.verse ?? null, signature: card.signature ?? null, photo: card.photo ?? null, voice: card.voice ?? null, front: card.front ?? null,
            ...kindFields(card) }}
          mediaFrom={(fileId) => ({ sent: piece.id, fileId })}
          note={piece.note}
          fromName={piece.envelope.from}
          toName={sentEnvelopeName(piece)}
          mailedOn={piece.envelope.postmarked_on || piece.sent_at}
          closeLabel="Back to your card"
          paused={sharing}
          onShare={card.front || isEverydayPhotoCard(card) ? undefined : () => setSharing(true)}
          onClose={() => setOnTable(false)}
        />
      ) : null}
      {/* The card and its reply, joined (Part 3): the card picture side up, the reply lying on it. */}
      {joinedOpen && pair?.reply ? (
        <CardTable
          key="joined"
          card={pair.original?.card ?? { design: piece.card_reply?.design ?? card.design ?? '', number: piece.card_reply?.number ?? card.number,
            caption: piece.card_reply?.caption ?? card.caption, paper: piece.card_reply?.paper ?? card.paper ?? '#f7eee0',
            table: piece.card_reply?.table ?? card.table, year: piece.card_reply?.year ?? card.year ?? new Date(piece.sent_at).getFullYear(), sealed: false,
            ...kindFields(piece.card_reply) }}
          mediaFrom={pair.original ? (fileId) => (isReply ? { piece: pair.original!.id, fileId } : { sent: piece.id, fileId }) : null}
          note={pair.original?.note ?? ''}
          fromName={pair.original?.from_name ?? piece.envelope.from}
          toName={pair.original?.to_name ?? sentEnvelopeName(piece)}
          mailedOn={pair.original?.sent_on ?? null}
          startOnTable
          // The round's switch: on a wide table the reply lies beside the card (big-screens build).
          improved={Boolean(holidayCards?.improved)}
          reply={{ note: pair.reply.note ?? '', fromName: pair.reply.from_name ?? '', signature: pair.reply.card_reply?.signature ?? null, writtenOn: pair.reply.sent_on }}
          closeLabel="Back to your card"
          onClose={() => setJoinedOpen(false)}
        />
      ) : null}
      {/* A card still sealed for them shares as the sealed envelope, here too: the surprise is theirs. */}
      {sharing && card.design ? (
        <CardShareSheet
          details={{
            card: { design: card.design, number: card.number, caption: card.caption, paper: card.paper ?? '#f7eee0', table: card.table, year: card.year ?? new Date(piece.sent_at).getFullYear(), sealed: piece.sealed,
              // A thank-you card (Wave 5): its strip and cream envelope in the pictures, and no share video.
              ...kindFields(card) },
            note: piece.note,
            fromName: piece.envelope.from,
            mailedOn: piece.envelope.postmarked_on || piece.sent_at,
            signature: card.signature ?? null,
            // A travelling card (Part 7): its envelope's postmarks, and how far it has gone from here.
            travel: piece.travel?.journey ? { journey: piece.travel.journey, postmarks: piece.travel.postmarks ?? [], towns: piece.travel.towns, miles: piece.travel.miles } : null,
          }}
          slug={card.slug}
          mine
          publicCard={isReply ? null : { mailId: piece.id, publicId: card.public_id ?? null }}
          onClose={() => setSharing(false)}
        />
      ) : null}
      <BackToSent onBack={backToSent} />
      <div className="flex-1 md:min-h-0 md:overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pb-8 pt-1 md:px-7 md:pt-6">
          <h2 className="text-2xl font-bold leading-8 tracking-tight text-app-text">{byLinkUnopened ? 'Your card by link' : <>Your {piece.kind === 'letter' ? 'letter' : 'card'} to {name}</>}</h2>
          <p className="mt-0.5 text-sm leading-5 text-app-text-secondary">Sent {shortDay(piece.sent_at)} · {sentStatusLine(piece)}</p>
          {/* A card that travels (travelling card Part 6): "5 towns · 2,692 miles. Now in Tampa, FL." and its journey. */}
          {piece.travel?.journey ? (
            <p className="mt-1 text-sm leading-5 text-app-text" data-testid="mailSentTravel">
              {sentTravelLine(piece) ? <>{sentTravelLine(piece)} </> : null}
              <Link href={`/cards/journey/${piece.travel.journey}`} className="font-semibold text-app-text-strong underline underline-offset-4" data-testid="mailSentJourney">See its journey</Link>
            </p>
          ) : null}
          {piece.email_status ? (
            // Its email didn't go out: the server keeps trying for about an hour, then gives up. Say so, with the
            // address they typed, first on the page, and let them email it again (or take it back below).
            <div className="mt-4 max-w-2xl">
              <section aria-label={piece.email_status === 'failed' ? 'The email didn’t go out' : 'The email hasn’t gone out yet'} data-testid="mailSentEmailTrouble" className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7dcc6] bg-[#fbf6ec] px-4 py-3.5 text-[#111827] [@media(prefers-color-scheme:dark)]:brightness-[0.94]">
                <MailWarning className="h-5 w-5 flex-shrink-0 text-[#8b1d1d]" aria-hidden />
                {/* Wide enough to read: on a phone the button goes under the words. */}
                <div className="min-w-0 flex-1 basis-[240px]">
                  <p className="text-sm font-semibold leading-5">{piece.email_status === 'failed' ? 'The email didn’t go out' : 'The email hasn’t gone out yet'}</p>
                  <p className="break-words text-[13px] leading-[18px] text-[#4e5563]">
                    {piece.email_status === 'failed'
                      ? `We couldn’t email ${emailTo}. If the address is right, email it again. If it has a mistake, take the card back and send it to the right one.${holidayCards?.postage_enabled ? ' Your stamp comes back.' : ''}`
                      : `We couldn’t reach ${emailTo} yet. We’ll keep trying for an hour, or you can email it again now.`}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="mailSentEmailAgain"
                  onClick={doEmailAgain}
                  disabled={emailAgain.isPending}
                  className={`${button} text-white hover:brightness-110 focus-visible:ring-[#8b1d1d] disabled:opacity-60`}
                  style={{ backgroundColor: WAX }}
                >
                  {emailAgain.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Email it again
                </button>
              </section>
              {emailError ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{emailError}</p> : null}
            </div>
          ) : null}

          <div className="mt-5 grid gap-5 [grid-template-areas:'envelope'_'card'_'trail'_'take'] md:grid-cols-[340px_minmax(0,1fr)] md:[grid-template-areas:'envelope_trail'_'card_card'_'take_take']">
            <section aria-label={theirMailbox} className="[grid-area:envelope]">
              <h3 className={label}>{theirMailbox}</h3>
              <div className="mt-2.5 max-w-[358px]">
                <MailPiece item={sentEnvelope(piece)} recipientName={sentEnvelopeName(piece)} opened={false} />
              </div>
              {/* While nobody has opened it, its link can still be copied. */}
              {piece.by_link && piece.can_take_back ? (
                <div className="mt-3 max-w-[358px]">
                  <CardLinkActions cardId={piece.id} fromName={piece.envelope.from} again />
                </div>
              ) : null}
            </section>

            {piece.kind === 'letter' ? (
              <section aria-label="The letter you sent" className="rounded-xl border border-app-border bg-app-surface p-5 [grid-area:card]">
                <h3 className={label}>The letter you sent</h3>
                <h4 className="mt-3 text-lg font-semibold text-app-text">{piece.subject}</h4>
                {isReply && pair?.reply ? (
                  <button
                    type="button"
                    data-testid="mailSentJoined"
                    onClick={() => setJoinedOpen(true)}
                    className={`${button} mt-3 border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                  >
                    See it the way they did
                  </button>
                ) : null}
                <p className="mt-4 whitespace-pre-wrap break-words text-base leading-7 text-app-text">{piece.note}</p>
              </section>
            ) : <section aria-label="The card you sent" className="[grid-area:card]">
              <h3 className={label}>The card you sent</h3>
              <div className="mt-3.5 grid max-w-[584px] items-start gap-5 md:grid-cols-2">
                <div className={`mx-auto w-full md:max-w-none ${launchFeatures.cardTable ? '' : 'max-w-[300px]'}`}>
                  <PhotoFrontContext.Provider value={photoFront}>
                    {/* A thank-you card (Wave 5): its strip under the picture and on the back. */}
                    <CardStripContext.Provider value={cardStrip(card)}>
                      {front ? <CardFlip showBack={showBack} front={front} back={back} /> : back}
                    </CardStripContext.Provider>
                  </PhotoFrontContext.Provider>
                  {(card.photo && !photoFront) || card.voice ? (
                    // Their own photo and voice greeting (memories plan steps 4 and 7), never covered: from their own card's route.
                    <div className={`-mt-3 flex items-start gap-[4%] px-[4%] ${card.photo ? 'justify-between' : 'justify-end'}`}>
                      {card.photo && !photoFront ? (
                        <div className="w-[48%] [container-type:inline-size]" data-testid="mailSentPhoto">
                          <CardPrint
                            source={{ sent: piece.id, fileId: card.photo.file_id }}
                            width={card.photo.width}
                            height={card.photo.height}
                            alt={card.photo.alt}
                            datedOn={cardMood(card.number, card.design, card.mood) === 'nostalgia' ? (piece.envelope.postmarked_on ?? piece.sent_at) : null}
                            className="w-full"
                            opens
                            live={card.photo.live ? { sent: piece.id, fileId: card.photo.live.file_id } : null}
                          />
                        </div>
                      ) : null}
                      {card.voice ? (
                        <div className="mt-[7%] w-[44%]" data-testid="mailSentVoice">
                          <CardGreeting
                            source={{ sent: piece.id, fileId: card.voice.file_id }}
                            durationMs={card.voice.duration_ms}
                            forName={first}
                            fromName={piece.envelope.from}
                            gift={cardMood(card.number, card.design, card.mood) === 'reverence'}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {front && launchFeatures.cardTable ? (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        data-testid="mailSentOnTable"
                        onClick={() => setOnTable(true)}
                        className={`${button} border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                      >
                        See it the way they did
                      </button>
                      {/* A photo card (Wave 4.2; the year-round one too) has no share picture or video. */}
                      {card.front || isEverydayPhotoCard(card) ? null : (
                        <button
                          type="button"
                          data-testid="mailSentShare"
                          onClick={() => setSharing(true)}
                          className={`${button} border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                        >
                          Share
                        </button>
                      )}
                      {!isReply && pair?.reply ? (
                        <button
                          type="button"
                          data-testid="mailSentWroteBack"
                          onClick={() => setJoinedOpen(true)}
                          className={`${button} border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                        >
                          {firstNameOf(pair.reply.from_name)} wrote back
                        </button>
                      ) : null}
                      {canSendAgain && card.design && pictureOffered(card.design) ? (
                        <button
                          type="button"
                          data-testid="mailSentSendAgain"
                          onClick={() => router.push(`/app/mailbox/cards?again=${encodeURIComponent(card.design as string)}`)}
                          className={`${button} border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                        >
                          Send this card to someone else
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {front ? (
                    <div className="mt-4 flex justify-center md:hidden">
                      <button
                        type="button"
                        onClick={() => setShowBack((side) => !side)}
                        aria-pressed={showBack}
                        className={`${button} border border-[#d6cbb6] bg-[#fffdf8] px-5 text-[15px] text-[#374151] hover:bg-[#f5efe3] focus-visible:ring-[#8b1d1d]`}
                      >
                        {showBack ? 'Turn it back' : 'Turn it over'}
                      </button>
                    </div>
                  ) : null}
                </div>
                {front ? (
                  <div className={`mx-auto w-full md:max-w-none ${launchFeatures.cardTable ? '' : 'max-w-[300px]'}`}>
                    {/* Its back beside it: a thank-you card's strip on its last line too. */}
                    <CardStripContext.Provider value={cardStrip(card)}>
                      <CardFlip showBack front={front} back={back} />
                    </CardStripContext.Provider>
                  </div>
                ) : null}
              </div>
            </section>}

            <section aria-label="Its trail" data-testid="mailSentTrail" className="rounded-[20px] border border-app-border bg-app-surface p-4 [grid-area:trail] md:self-start">
              <h3 className={`${label} mb-3`}>Its trail</h3>
              <ol>
                {piece.trail.map((step, index, all) => {
                  const when = step.done ? trailWhen(step) : null;
                  return (
                    <li key={step.step} className={`relative pl-7 ${index < all.length - 1 ? 'pb-4' : ''}`}>
                      {index < all.length - 1 ? <span aria-hidden className="absolute bottom-[-8px] left-[7px] top-2 w-0.5 bg-app-border" /> : null}
                      <span
                        aria-hidden
                        className={`absolute left-px top-[3px] h-3.5 w-3.5 rounded-full ${step.done ? '' : 'border-2 border-gray-400 bg-app-surface'}`}
                        style={step.done ? { backgroundColor: DOT[step.step] ?? '#1f2937' } : undefined}
                      />
                      <p className={`text-[15px] leading-5 ${step.done ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{trailLabel(step, piece)}</p>
                      {when ? <p className="font-mono text-xs leading-4 text-app-text-secondary">{when}</p> : null}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-app-surface-sunken px-3 py-2.5 text-[13px] leading-[18px] text-app-text-strong">
                <Lock className="mt-px h-[15px] w-[15px] flex-shrink-0" aria-hidden />
                <span>Mail never tells you when it was opened.</span>
              </p>
            </section>

            {isReply && piece.card_reply?.can_take_back ? (
              <div className="[grid-area:take]">
                <section aria-label="Take it back" className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7dcc6] bg-[#fbf6ec] px-4 py-3.5 text-[#111827] [@media(prefers-color-scheme:dark)]:brightness-[0.94]">
                  <CalendarClock className="h-5 w-5 flex-shrink-0 text-[#7c4a2d]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold leading-5">Changed your mind?</p>
                    <p className="text-[13px] leading-[18px] text-[#4e5563]">It waits for the carrier until {clock(piece.card_reply.take_back_until)} {shortDay(piece.card_reply.take_back_until)} (your clock).</p>
                  </div>
                  <button
                    type="button"
                    data-testid="mailSentReplyTakeBack"
                    disabled={takeBackReply.isPending}
                    onClick={() => takeBackReply.mutate(undefined, {
                      onSuccess: () => { toast.success('You took your reply back.'); router.push('/app/mailbox/sent'); },
                      onError: (err) => { setTakeBackError(mailLoadMessage(err)); void refetch(); },
                    })}
                    className={`${button} border-[1.5px] border-[#8b1d1d] bg-transparent text-[#8b1d1d] hover:bg-[#8b1d1d]/5 focus-visible:ring-[#8b1d1d] disabled:opacity-60`}
                  >
                    {takeBackReply.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Take it back
                  </button>
                </section>
                {takeBackError ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{takeBackError}</p> : null}
              </div>
            ) : piece.can_take_back ? (
              <div className="[grid-area:take]">
                <section aria-label="Take it back" className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7dcc6] bg-[#fbf6ec] px-4 py-3.5 text-[#111827] [@media(prefers-color-scheme:dark)]:brightness-[0.94]">
                  <CalendarClock className="h-5 w-5 flex-shrink-0 text-[#7c4a2d]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold leading-5">Changed your mind?</p>
                    <p className="text-[13px] leading-[18px] text-[#4e5563]">
                      {piece.by_email
                        ? (piece.by_link ? 'You can take it back until someone saves it to a mailbox.' : 'You can take it back until they save it to a mailbox.')
                        : `It waits for the carrier until ${clock(piece.take_back_until)} ${shortDay(piece.take_back_until)} (your clock).`}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="mailSentPieceTakeBack"
                    onClick={() => { void doTakeBack(); }}
                    disabled={takeBack.isPending}
                    className={`${button} border-[1.5px] border-[#8b1d1d] bg-transparent text-[#8b1d1d] hover:bg-[#8b1d1d]/5 focus-visible:ring-[#8b1d1d] disabled:opacity-60`}
                  >
                    {takeBack.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Take it back
                  </button>
                </section>
                {takeBackError ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{takeBackError}</p> : null}
              </div>
            ) : takeBackError ? (
              <p role="alert" className="text-sm font-medium text-red-700 [grid-area:take]">{takeBackError}</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
