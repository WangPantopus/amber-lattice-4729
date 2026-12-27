// /pricing: what is free and what costs money, each line read from the code or from a page that already says it.
// The app's price (src/lib/site/jsonLd.ts), the account and the address lookup ((public)/place/content.tsx), letters
// ((public)/mail/content.tsx), Support Train ((public)/support-train/content.tsx), a card by link, free since December 23,
// 2026 (backend/routes/mailbox.js goesFreeByLink), and the free seven we deliver and the books of stamps
// (backend/services/mailStamps.js: FREE_CARDS and BOOKS, which name this page). The Christmas
// card lines are drawn only while Christmas cards are on. While the card round is on (the server's public card read
// says `improved`), they say what is true then: thank-you cards too, and the free photo or voice cards
// (`media_free_limit`, the server's number); off, they are as before. What a business pays is the server's own answer, from
// the rates that price the payments (src/lib/site/businessFees.ts): no fee number is typed here.

import { isLaunchCutPath } from '@/lib/featureFlags';
import { fetchPublicCardDesigns } from '@/lib/publicShare';
import { feeAnswer, feeLines, fetchBusinessFees, type BusinessFees } from '@/lib/site/businessFees';
import { AppButtons, Breadcrumb, Close, Deeper, Kicker, Questions, Section } from '../_components/parts';
import styles from '../_components/public.module.css';
import { pageMetadata } from '../_lib/seo';
import { Blocks } from '../_reading/Prose';
import r from '../_reading/reading.module.css';

const CARDS_ON = !isLaunchCutPath('/cards');
const GIGS_ON = !isLaunchCutPath('/gigs');
const MARKETPLACE_ON = !isLaunchCutPath('/marketplace');

// backend/services/mailStamps.js: FREE_CARDS, and BOOKS in U.S. cents as the web checkout charges them.
const FREE_CARDS = 7;
const STAMP_BOOKS = [
  { stamps: 5, price: '$2.99' },
  { stamps: 20, price: '$7.99' },
  { stamps: 50, price: '$14.99' },
];

const TITLE = 'Pricing: what is free and what costs money | Pantopus';
const DESCRIPTION = CARDS_ON
  ? `Pantopus is free on iPhone, Android and the web, and an account asks for no card. A card you send by link is free. We deliver your first ${FREE_CARDS} free; after that, each takes a stamp.`
  : 'Pantopus is free on iPhone, Android and the web. An account is free and asks for no card, and looking up any U.S. address needs no account.';

export const metadata = pageMetadata({ path: '/pricing', title: TITLE, description: DESCRIPTION });

const FREE = [
  { href: '/download', label: 'The app', text: 'Free on iPhone and Android.' },
  { href: '/register', label: 'An account', text: 'Free, and it asks for no card.' },
  { href: '/start', label: 'Looking up an address', text: 'The public record for any U.S. address, with every source named. No account needed.' },
  { href: '/plans', label: 'Plans & guest RSVPs', text: 'Make plans with bring lists, date polls and chip-in. Guests RSVP from a link with no app.' },
  { href: '/businesses', label: 'Verified business page', text: 'Claim your business, link state licenses and publish pantopus.com/b/your-name for $0 forever. Nobody pays to rank.' },
  { href: '/mail', label: 'Letters', text: 'Letters are free. Sending one takes a verified home, so every letter comes from a real address.' },
  ...(GIGS_ON ? [{ href: '/gigs', label: 'Posting a task or bidding on one', text: 'Say what needs doing and compare bids. You pay the helper’s price once the work is done.' }] : []),
  ...(MARKETPLACE_ON ? [{ href: '/marketplace', label: 'Listing something', text: 'To sell it or give it away. A fee comes off only when a buyer pays by card.' }] : []),
  { href: '/support-train', label: 'Support Train', text: 'Starting a Support Train and signing up to help are free.' },
  ...(CARDS_ON ? [{ href: '/cards', label: 'A card you send by link', text: 'Pick a card, write a few words, sign it and seal it. You send its link yourself. Always free, and no account needed.' }] : []),
];

// The card round (the server's public card read): on or off, and the free photo or voice cards while it's on (0: none).
type Round = { improved: boolean; mediaFree: number };

async function cardRound(): Promise<Round> {
  if (!CARDS_ON) return { improved: false, mediaFree: 0 };
  const { data } = await fetchPublicCardDesigns();
  const improved = data?.improved === true;
  const limit = data?.media_free_limit;
  return { improved, mediaFree: improved && Number.isInteger(limit) && (limit as number) > 0 ? (limit as number) : 0 };
}

/** What a person pays on work and on a sale, in the server's sentences; nothing while they can't be read. */
const peopleFees = (fees: BusinessFees | null) => (fees?.people
  ? [...(GIGS_ON ? [{ what: 'Gigs', text: fees.people.tasks.text }] : []), ...(MARKETPLACE_ON ? [{ what: 'Marketplace', text: fees.people.items.text }] : [])]
  : []);

/** The photo or voice greeting's line, while some are free. A photo on a card by link always is. */
const mediaLine = (round: Round) => (round.mediaFree > 0
  ? `Your own photo is free on a card by link. On a card we deliver, and for a voice greeting on any card, your first ${round.mediaFree} are free; after that, each takes a bought stamp.`
  : null);

const questions = (round: Round, fees: BusinessFees | null) => [
  { q: 'Is Pantopus free?', a: 'Yes. The app is free on iPhone and Android, an account is free and asks for no card, and looking up an address needs no account.' },
  { q: 'Do I need a credit card to sign up?', a: 'No. An account is free and asks for no card.' },
  { q: 'Is it free to look up an address?', a: 'Yes. Looking up an address needs no account. Saving a home takes a free account, with no card.' },
  ...(CARDS_ON
    ? [
        {
          q: 'Do Christmas cards cost money?',
          a: [
            `A card you send by link is always free, with or without an account. When we deliver one, to a Pantopus mailbox or by email, your first ${FREE_CARDS} are free; after that, each takes a stamp. On the web a book of ${STAMP_BOOKS.map((b) => `${b.stamps} stamps is ${b.price}`).join(', ')}.`,
            mediaLine(round),
          ].filter(Boolean).join(' '),
        },
      ]
    : []),
  ...peopleFees(fees).map(({ what, text }) => ({
    q: what === 'Gigs' ? 'What does Pantopus take from a task?' : 'What does it cost to sell something on Pantopus?',
    a: `${what === 'Gigs' ? 'Posting and bidding are free.' : 'Listing is free, and so is giving something away.'} Pantopus keeps ${text}`,
  })),
  { q: 'Does a Support Train cost anything?', a: 'No. Starting a Support Train and signing up to help are free.' },
  {
    q: 'What does a local business pay on Pantopus?',
    a: `Claiming your business, your Business File and your public page at pantopus.com/b/your-name are $0 forever, and nobody can pay to rank higher. ${feeAnswer(fees)}`,
  },
  { q: 'Does Pantopus sell my address?', a: 'No. Addresses are never sold and never used for ads.' },
];

export default async function PricingPage() {
  const [round, fees] = await Promise.all([cardRound(), fetchBusinessFees()]);
  const media = mediaLine(round);
  const people = peopleFees(fees);
  return (
    <>
      <header className={styles.hero}>
        <div className={styles.wrap}>
          <div className={r.head}>
            <Breadcrumb
              items={[
                { name: 'Pantopus', path: '/' },
                { name: 'Pricing', path: '/pricing' },
              ]}
            />
            <Kicker icon="spark">Pricing</Kicker>
            <h1 className={styles.h1}>
              Pantopus is free. <em>Here is what costs money.</em>
            </h1>
            <p className={styles.lede}>
              The app and an account are free, and looking up an address needs no account.
              {CARDS_ON ? ` A card you send by link is free. When we deliver it, your first ${FREE_CARDS} are free; after that, each takes a stamp.` : ''}
            </p>
            <AppButtons />
          </div>
        </div>
      </header>

      <Section id="free" kicker="Free" title="What is free">
        <Deeper items={FREE} />
      </Section>

      {CARDS_ON ? (
        <Section id="stamps" kicker="Christmas cards" icon="mail" title="Stamps for Christmas cards">
          <div className={r.column}>
            <Blocks
              blocks={[
                { p: 'A [card](/cards) you send by link is free and takes no stamp. A stamp is for a card we deliver: to someone’s Pantopus mailbox, by email, or to a whole list.' },
                { p: `Every account starts with ${FREE_CARDS} free stamps, so the first ${FREE_CARDS} [Christmas cards](/cards/christmas) we deliver for you are free. After that, each takes one stamp.` },
                { p: 'Stamps are sold in books. On the web, in U.S. dollars:' },
                { ul: STAMP_BOOKS.map((b) => `${b.stamps} stamps: ${b.price}`) },
                ...(media ? [{ p: media }] : []),
                {
                  p: `In the iPhone and Android apps, the App Store or Google Play shows the price before you pay. ${round.improved
                    ? 'Stamps send Christmas cards, and thank-you cards after Christmas. Books are sold while cards can be sent.'
                    : 'Stamps send Christmas cards only, and books are sold during the Christmas card season.'}`,
                },
                { p: 'New to it? Read [how to send a Christmas card online](/guides/how-to-send-a-christmas-card-online).' },
              ]}
            />
          </div>
        </Section>
      ) : null}

      {people.length ? (
        <Section id="people" kicker="Between people" icon="spark" title="When you get paid by somebody nearby">
          <div className={r.column}>
            <Blocks
              blocks={[
                { p: `Nothing to pay up front. Pantopus keeps a part only when somebody pays by card${GIGS_ON && MARKETPLACE_ON ? ' for work or for something you sold' : ''}:` },
                { ul: people.map(({ what, text }) => `${what}: ${text}`) },
                { p: 'You see what you’ll receive before you say yes to a price.' },
              ]}
            />
          </div>
        </Section>
      ) : null}

      <Section id="businesses" kicker="For local businesses" icon="shield" title="Honest fees for local businesses">
        <div className={r.column}>
          <Blocks
            blocks={[
              { p: 'Your verified page at [pantopus.com/b/your-name](/businesses) and your Business File cost $0 forever. Nobody can buy ads or pay to rank above you.' },
              { p: `You pay only when a customer pays you by card through Pantopus${fees ? `. Card processing is ${fees.card_fee.text}` : ''}:` },
              {
                ul: feeLines(fees),
              },
              { p: 'Search 30.9 million U.S. businesses and [claim yours free](/businesses).' },
            ]}
          />
        </div>
      </Section>

      <Section id="questions" kicker="Questions people ask" title="Questions people ask">
        <Questions items={questions(round, fees)} />
      </Section>

      <Close title={<>Start wherever life is happening today.</>} text="Check an address, make a plan, send a card, or claim your business." route="page:pricing" />
    </>
  );
}
