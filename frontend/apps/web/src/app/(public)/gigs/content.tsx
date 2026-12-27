// ─────────────────────────────────────────────────────────────────────────────
// /gigs: what Gigs is, for somebody who needs a job done and somebody who does them. Every line is a rule the server
// keeps: backend/routes/gigs.js (kinds of work, bids, cancellation terms, who sees the address), services/gigEligibility.js
// (18 and older, licensed trades), config/gigRequirements.js (what a job includes), the card held at the hire and charged
// at the poster's yes. The fee is the server's own sentence (GET /api/public/business-fees, `people`): none is typed here.
// Somebody signed in who opens /gigs gets the tasks themselves (src/proxy.ts).
// ─────────────────────────────────────────────────────────────────────────────

import type { BusinessFees } from '@/lib/site/businessFees';
import type { PillarContent } from '../_components/PillarPage';
import styles from '../_components/public.module.css';

// A drawn task with made-up people, as the other pages' drawn cards are.
function TaskCard() {
  return (
    <div className={styles.chatCard} role="img" aria-label="A sample task, leaf cleanup on Saturday, with three bids to compare">
      <div className={styles.chatHead}>
        <b>Leaf cleanup · Saturday</b>
        <span>Sample task · includes bagging and haul-away</span>
      </div>
      <ul className={styles.dealRows}>
        <li data-pick="">
          <span><b>Alex</b> Rake, bags and haul-away</span>
          <strong>$85</strong>
        </li>
        <li>
          <span><b>Priya</b> No haul-away</span>
          <strong>$70</strong>
        </li>
        <li>
          <span><b>Sam</b> Everything, Sunday only</span>
          <strong>$95</strong>
        </li>
      </ul>
      <div className={styles.note}>
        <span>Your address</span>
        <p>Until you choose somebody, helpers see the area, not the house.</p>
      </div>
    </div>
  );
}

const FEE_UNREAD = 'Pantopus keeps a part of what a task pays, and shows a helper what they receive before they bid.';

export function gigsContent(fees: BusinessFees | null): PillarContent {
  const fee = fees?.people ? `Posting a task and bidding on one are free. Pantopus keeps ${fees.people.tasks.text}` : FEE_UNREAD;
  return {
    key: 'gigs',
    path: '/gigs',
    name: 'Gigs',
    icon: 'spark',
    title: (
      <>
        Get it done by <em>someone nearby.</em>
      </>
    ),
    lede: 'Yard work, moving, cleaning, a shelf to hang. Say what needs doing, compare bids from people near you, and pay when it’s done.',
    more: 'Good with your hands, a truck or a Saturday? Find odd jobs near you, name your price and get paid.',
    action: 'app',
    start: [{ href: '/app/gigs-v2/new', label: 'Post a task' }, { href: '/app/gigs', label: 'Find work near you' }],
    route: 'pillar:gigs',
    glance: [
      { value: 'Free to post', label: 'and free to bid' },
      { value: 'Side by side', label: 'every bid answers the same list of what’s included' },
      { value: 'Paid when done', label: 'your card is held when you hire and charged when you confirm' },
      { value: '18 and older', label: 'for everyone who posts or takes a task' },
    ],
    visual: <TaskCard />,
    can: {
      title: (
        <>
          What can you get done, <em>or get paid for?</em>
        </>
      ),
      intro: 'For the person with the job, and for the person who does it.',
      groups: [
        {
          title: 'When you need a hand',
          items: [
            { text: 'Around the house and yard', small: 'Handyman jobs, cleaning, leaves, mowing and trimming, moving a couch or a whole apartment.' },
            { text: 'Everyday help', small: 'Errands and deliveries, pet care, child care, tutoring, cooking, tech support, photos and event help.' },
            { text: 'Say what’s included', small: 'Haul-away, tools, supplies, parts: tap what you need, and every helper answers the same list.' },
            { text: 'A set price or offers', small: 'Name what you pay, or let people tell you what they’d charge.' },
          ],
        },
        {
          title: 'When you want work',
          items: [
            { text: 'Odd jobs near you', small: 'In a list or on a map, by kind of work, distance and pay.' },
            { text: 'Name your price', small: 'Take a job at the posted price or send your own bid, with a time that suits you.' },
            { text: 'Know what you’ll keep', small: 'See what you receive after the fee before you send a bid.' },
            { text: 'Paid to your bank', small: 'Add your bank account once you’re picked. The money is on its way after the job is confirmed.' },
          ],
        },
        {
          title: 'When it’s licensed work',
          biz: true,
          items: [
            { text: 'Plumbing, electrical, roofing, HVAC', small: 'Only a business whose own license for that work is in force in the public registry can take the job.' },
            { text: 'Your business can bid too', small: 'Its verified page, license lines and reviews stand beside the bid.' },
          ],
        },
      ],
    },
    how: {
      title: (
        <>
          How does <em>a task work?</em>
        </>
      ),
      steps: [
        { title: 'Post it', text: 'A few words, a photo, a day and a price. Helpers see the area, not your address.' },
        { title: 'Compare', text: 'Bids come with a price, a time and what’s included. Ask a question before you choose.' },
        { title: 'Choose somebody', text: 'Your card is held for the price, not charged. The helper gets the address and you talk in Messages.' },
        { title: 'Confirm and pay', text: 'Look at the work, say it’s done, and your card is charged. Leave a tip if you like: all of it goes to the helper.' },
      ],
    },
    privacy: {
      title: (
        <>
          Who sees <em>where you live?</em>
        </>
      ),
      quote: 'Helpers see the area. The one you choose gets the address.',
      items: [
        { title: 'The address waits for your yes.', text: 'Until you choose a helper, a task shows a city and an approximate area.' },
        { title: 'Gate codes and notes stay with the job.', text: 'Only you and the helper you chose can read them.' },
        { title: 'Your name isn’t on the public page.', text: 'Signed out, a task shows what and roughly where, never who.' },
        { title: 'Private details stay out of search engines.', text: 'A task that carries an address or a phone number, says nobody is home, or is about caring for a child isn’t offered to them.' },
      ],
    },
    deeper: {
      title: (
        <>
          More ways to <em>get help</em>
        </>
      ),
      links: [
        { href: '/marketplace', label: 'Marketplace', text: 'Buy, sell and give things away near you.' },
        { href: '/crew-day', label: 'Crew Day', text: 'One crew, one trip, several homes on your street.' },
        { href: '/businesses', label: 'Local businesses', text: 'Verified pages with licenses, prices and reviews.' },
        { href: '/pricing', label: 'Pricing', text: 'What is free on Pantopus and what costs money.' },
      ],
    },
    questions: {
      title: (
        <>
          What people ask about <em>Gigs</em>
        </>
      ),
      items: [
        { q: 'How do I find someone to do odd jobs near me?', a: 'Post a task on Pantopus: say what needs doing, when, and what you’d pay. People nearby send bids, you compare them and choose one. Posting is free.' },
        { q: 'How can I make money doing odd jobs near me?', a: 'Look through open tasks on Pantopus by kind of work, distance and pay. Take one at its posted price or send your own bid. You need to be 18 or older. Your bank account is asked for once you’re picked.' },
        { q: 'What does it cost?', a: fee },
        { q: 'When is my card charged?', a: 'When you confirm the work is done. If you don’t answer or report a problem within three days after your helper marks it done, it counts as confirmed. When you choose a helper your card is only held for the price. A bank keeps a hold for about a week; for a job further ahead you hold the amount again near the day.' },
        { q: 'Can I cancel a task?', a: 'Yes. Before you choose somebody it’s free. After that it depends on the task’s cancellation terms, and you see any fee before you confirm that you’re canceling.' },
        { q: 'Who can see my address?', a: 'Only the helper you choose. Everybody else sees the city and an approximate area.' },
        { q: 'Can I hire somebody for electrical or plumbing work?', a: 'Yes, from a business with a license in force for that work. Pantopus checks it in the public registry before the business can bid.' },
        { q: 'Do I need the app?', a: 'No. Gigs works on the web, on iPhone and on Android, with one free account.' },
      ],
    },
    related: ['marketplace', 'today', 'support-train'],
    close: {
      title: (
        <>
          Cross it <em>off the list.</em>
        </>
      ),
      text: 'Post what needs doing, or find something to do this weekend.',
    },
  };
}
