// ─────────────────────────────────────────────────────────────────────────────
// /crew-day: what a Crew Day is, for a household and for a crew. Every line is a rule the server keeps
// (docs/product/crew-day/README.md, backend/services/crewDay/): change one there and change it here. The invitations
// themselves (/crew-day/<code>) are shared by link, say noindex and are never listed.
// ─────────────────────────────────────────────────────────────────────────────

import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from '@/lib/site/jsonLd';
import { AppButtons, AtAGlance, Breadcrumb, Close, Deeper, FeatureGroups, JsonLd, Kicker, MorePillars, OnThisPage, Privacy, Questions, Section, Steps } from '../_components/parts';
import styles from '../_components/public.module.css';
import { pageMetadata } from '../_lib/seo';

const TITLE = 'Crew Day: one crew, one trip, your whole street | Pantopus';
const DESCRIPTION =
  'A gutter, window or yard crew serves several homes on one street in one trip. See your own price first, with no account, and pay only after the work is done.';

export const metadata = pageMetadata({ path: '/crew-day', title: TITLE, description: DESCRIPTION });

const GROUPS = [
  {
    title: 'If the crew is coming to your street',
    items: [
      { text: 'See your own price before you book', small: 'Open the link or scan the card, say what your home needs, and get a price for it. Asking takes no spot and needs no card.' },
      { text: 'No account needed', small: 'A code sent to your email opens your own private page for the visit. You can add it to an account later.' },
      { text: 'Pay after the work, not before', small: 'Your card is saved when you reserve, held for the exact total 24 to 48 hours before the visit, and charged only after you’ve had time to look at the work.' },
      { text: 'Leave free until the crew starts', small: 'Cancel in a tap. Nobody else’s price moves when a home joins or leaves.' },
    ],
  },
  {
    title: 'If you run a crew',
    biz: true,
    items: [
      { text: 'Fill a day on one street', small: 'Offer up to eight homes around a job you already have. The page says how many fit in the hours you set.' },
      { text: 'One link and a card to print', small: 'Send the link to the customer you already have there, or hand out a page with a QR code.' },
      { text: 'Run it whoever joins, or only with enough homes', small: 'Promise the day, or set the number of homes it needs by a deadline. If it falls short, the day closes and nobody pays.' },
      { text: 'The day in order', small: 'A stop list with arrival hours, on our way, running late, extra work the household approves first, photos, and a rain date each home answers for itself.' },
    ],
  },
];

const STEPS = [
  { title: 'The crew opens a day', text: 'A service, a date, the hours, the streets it covers and a price for the work.' },
  { title: 'The link goes around', text: 'One household shares it with the next. Each home sees only its own price and its own visit.' },
  { title: 'You reserve', text: 'One page shows the address, the date, the arrival hours, the total with tax, what’s included and how to cancel. Then you save a card.' },
  { title: 'The work is done, then you pay', text: 'The crew sends photos and a summary. Say it looks good, or do nothing and your card is charged 24 hours later. If something’s wrong, tell us and the charge waits.' },
];

const PRIVACY_ITEMS = [
  { title: 'Other homes never see yours.', text: 'Not your address, your price, your messages or that you booked.' },
  { title: 'The crew sees your address when it needs it.', text: 'Whoever plans the route from 48 hours before your visit, the people doing the work from 5 PM the evening before, until the work is done. For a private price, only if you share it.' },
  { title: 'A gate code goes when the work is done.', text: 'You add it after booking, only the crew on the route can read it, and you can take it back any time.' },
  { title: 'Invitations stay off search engines.', text: 'A street’s page opens from its link.' },
];

const QUESTIONS = [
  {
    q: 'What is a Crew Day?',
    a: 'A home-service crew, such as gutter cleaning, window washing or yard work, serves several homes on one street in one trip. Each home gets its own price, books its own visit and pays for its own work.',
  },
  {
    q: 'Do I pay less because others join?',
    a: 'Your price is the one you accepted, whoever else joins or leaves. A saving is shown only when the crew’s own published price for the same work is higher.',
  },
  {
    q: 'When is my card charged?',
    a: 'After the crew reports the work done. You can say it looks good and pay then, or leave it and the charge goes through 24 hours later. Before the visit your card is only held.',
  },
  {
    q: 'I booked without an account and lost the email. How do I get back?',
    a: 'Enter the email your updates go to at pantopus.com/crew-day/visit/find. If a visit uses it, we send its private link there again.',
  },
  {
    q: 'What happens if it rains?',
    a: 'The crew offers new dates and you choose one or say no. Your old hold is let go. If you don’t answer by the deadline, your spot is released and you pay nothing.',
  },
  {
    q: 'What if something is wrong with the work?',
    a: 'Report it from your visit before the charge and the charge waits, for your home alone. A person at Pantopus reads it and answers by 5 PM the next business day.',
  },
  {
    q: 'Can I ask a crew to do my street?',
    a: 'Yes, with a Pantopus account. Pick one crew, say what you need and when, and share the page. The crew decides whether to open a day.',
  },
  {
    q: 'What does a crew need to open one?',
    a: 'A published business page on Pantopus with card payments set up. If Pantopus has checked your documents the day opens at once. Otherwise we look at it first. You see what Pantopus keeps and what you take home before you send the link.',
  },
];

const DEEPER = [
  { href: '/businesses', label: 'Pantopus for businesses', text: 'Claim your free page, show your licenses and get paid by card.' },
  { href: '/pricing', label: 'Pricing', text: 'What is free on Pantopus and what costs money.' },
  { href: '/home-management', label: 'Home upkeep', text: 'What a home needs through the year, and keeping track of it.' },
];

export default function CrewDayPublicPage() {
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          '@id': `${SITE_URL}/crew-day#webpage`,
          url: `${SITE_URL}/crew-day`,
          name: TITLE,
          description: DESCRIPTION,
          inLanguage: 'en-US',
          isPartOf: { '@id': WEBSITE_ID },
          publisher: { '@id': ORGANIZATION_ID },
        }}
      />
      <header className={styles.hero}>
        <div className={styles.wrap}>
          <div className={styles.heroCopy}>
            <Breadcrumb items={[{ name: 'Pantopus', path: '/' }, { name: 'Crew Day', path: '/crew-day' }]} />
            <Kicker icon="home">Crew Day</Kicker>
            <h1 className={styles.h1}>
              One crew, one trip, <em>your whole street.</em>
            </h1>
            <p className={styles.lede}>
              A gutter, window or yard crew is already coming to a home near you. See what it would cost for yours, reserve a
              spot, and pay after the work is done.
            </p>
            <AppButtons caption="Works from a link on the web, and on iPhone and Android:" />
          </div>
          <AtAGlance
            items={[
              { value: 'Up to 8 homes', label: 'on one street, in one trip' },
              { value: 'Your own price', label: 'before you book, with no card' },
              { value: 'No account', label: 'needed to ask, reserve or pay' },
              { value: 'Charged after', label: 'the work is done and you’ve had a day to look' },
            ]}
          />
          <OnThisPage
            items={[
              { id: 'what-you-get', label: 'For homes and crews' },
              { id: 'how-it-works', label: 'How it works' },
              { id: 'privacy', label: 'Your privacy' },
              { id: 'questions', label: 'Questions' },
            ]}
          />
        </div>
      </header>

      <Section id="what-you-get" kicker="For homes and crews" icon="home" title={<>Less driving for them, <em>less arranging for you.</em></>}>
        <FeatureGroups groups={GROUPS} />
      </Section>

      <Section id="how-it-works" kicker="How it works" title={<>From one link to <em>a finished job.</em></>}>
        <Steps items={STEPS} />
      </Section>

      <Privacy title={<>Your visit is <em>yours alone.</em></>} quote="Each home sees its own price and its own visit, never anyone else’s." items={PRIVACY_ITEMS} />

      <Section id="go-deeper" kicker="Go deeper" title={<>Run a crew? <em>Start here.</em></>}>
        <Deeper items={DEEPER} />
      </Section>

      <Section id="questions" kicker="Questions people ask" title={<>Questions about <em>Crew Day</em></>}>
        <Questions items={QUESTIONS} />
      </Section>

      <Section id="more" kicker="More of Pantopus" title={<>One app for the place where your life <em>actually happens.</em></>}>
        <MorePillars order={['place', 'today', 'mail', 'plans']} />
      </Section>

      <Close title={<>See what’s true about <em>your home.</em></>} text="Records, risks and upkeep for your own address, free." route="page:crew-day" />
    </>
  );
}
