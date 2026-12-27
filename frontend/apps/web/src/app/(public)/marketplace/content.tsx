// ─────────────────────────────────────────────────────────────────────────────
// /marketplace: what the Marketplace is, for a buyer and a seller. Every line is a rule the server keeps:
// backend/routes/listings.js, services/marketplace/ (offers, the held card, handing over), config/itemFacts.js, and
// docs/product/deal-agent/07-items-contract.md (only the buyer's own yes charges the card). The fee is the server's own
// sentence (GET /api/public/business-fees, `people`): none is typed here. Private matches are not described: who may use
// them has a switch of its own. Somebody signed in who opens /marketplace gets the listings themselves (src/proxy.ts).
// ─────────────────────────────────────────────────────────────────────────────

import type { BusinessFees } from '@/lib/site/businessFees';
import type { PillarContent } from '../_components/PillarPage';
import styles from '../_components/public.module.css';

// A drawn listing with made-up offers, as the other pages' drawn cards are.
function ListingCard() {
  return (
    <div className={styles.chatCard} role="img" aria-label="A sample listing, an oak desk for $240, with two offers">
      <div className={styles.chatHead}>
        <b>Oak desk · $240</b>
        <span>Sample listing · good condition · 48 in wide</span>
      </div>
      <ul className={styles.dealRows}>
        <li data-pick="">
          <span><b>Pickup Saturday</b> They bring a helper</span>
          <strong>$230</strong>
        </li>
        <li>
          <span><b>Delivered Sunday</b> Within 5 miles</span>
          <strong>$250</strong>
        </li>
      </ul>
      <div className={styles.note}>
        <span>At the door</span>
        <p>The buyer’s card is held. It’s charged when they say they have the desk.</p>
      </div>
    </div>
  );
}

const FEE_UNREAD = 'Listing is free. When a buyer pays by card, Pantopus keeps a part of the sale and shows the seller what they receive before they say yes.';

export function marketplaceContent(fees: BusinessFees | null): PillarContent {
  const fee = fees?.people ? `Listing something is free, and so is giving it away. Pantopus keeps ${fees.people.items.text}` : FEE_UNREAD;
  return {
    key: 'marketplace',
    path: '/marketplace',
    name: 'Marketplace',
    icon: 'pin',
    title: (
      <>
        Buy, sell and give <em>things away nearby.</em>
      </>
    ),
    lede: 'Furniture, tools, bikes, baby clothes. Find it a few streets away, make an offer, and pay once it’s in your hands.',
    more: 'Selling? A photo and a price are enough to start. Your address stays off the listing.',
    action: 'app',
    start: [{ href: '/app/marketplace', label: 'See what’s for sale' }, { href: '/app/marketplace?create=true', label: 'Sell something' }],
    route: 'pillar:marketplace',
    glance: [
      { value: 'Free to list', label: 'and free to give away' },
      { value: 'Offers with a time', label: 'a price, a day, and who carries it' },
      { value: 'Look, then pay', label: 'the card is held, then charged once the buyer has it' },
      { value: 'No address shown', label: 'you share it yourself, with one person' },
    ],
    visual: <ListingCard />,
    can: {
      title: (
        <>
          What can you <em>buy and sell?</em>
        </>
      ),
      intro: 'What people nearby have, what they’re looking for, and what they’d rather give away than throw out.',
      groups: [
        {
          title: 'When you’re looking',
          items: [
            { text: 'Used furniture, tools, bikes and electronics', small: 'In a list or on a map, by category, price and distance.' },
            { text: 'Free things', small: 'What people give away has a category of its own.' },
            { text: 'Ask for what you need', small: 'Post what you’re looking for and the most you’d pay.' },
            { text: 'Make an offer', small: 'A price, a day and time, pickup or delivery, and who loads it.' },
          ],
        },
        {
          title: 'When you’re selling',
          items: [
            { text: 'List it in a minute', small: 'Photos, a price and the condition. Sizes and what works are a tap each.' },
            { text: 'Offers in one place', small: 'Accept one, turn one down or ask for another price.' },
            { text: 'Know what you’ll receive', small: 'What is left after the card fee stands beside every offer.' },
            { text: 'Give it away', small: 'Mark it free, and nobody has anything to pay.' },
          ],
        },
        {
          title: 'When you hand it over',
          items: [
            { text: 'The card is held first', small: 'The seller knows the money is there. The buyer isn’t charged yet.' },
            { text: 'Look, then pay', small: 'The buyer is charged when they confirm that they have it, never because time passed.' },
            { text: 'Something isn’t right?', small: 'Don’t confirm, and say what is wrong right there. Your card isn’t charged while it’s open.' },
          ],
        },
      ],
    },
    how: {
      title: (
        <>
          How does <em>a sale work?</em>
        </>
      ),
      steps: [
        { title: 'List it or find it', text: 'Photos, a price and an area. Never your address.' },
        { title: 'Agree', text: 'The buyer makes an offer with a price and a time. The seller accepts, or asks for another price.' },
        { title: 'Hold the card', text: 'The buyer’s card is held for the total. Nothing is charged.' },
        { title: 'Hand it over', text: 'The buyer looks at it and confirms on their phone. Then the card is charged.' },
      ],
    },
    privacy: {
      title: (
        <>
          Who sees <em>where it is?</em>
        </>
      ),
      quote: 'A listing shows an area. You share the address yourself.',
      items: [
        { title: 'Your street isn’t on the public page.', text: 'Signed out, anyone sees a town or an area, never a house number.' },
        { title: 'Neither is your name.', text: 'Somebody has to sign in to see who is selling.' },
        { title: 'Offers are between two people.', text: 'Buyers never see each other’s offers.' },
        { title: 'Sold means gone.', text: 'Once something is sold or taken down, its page closes and search engines are told to let go of it.' },
      ],
    },
    deeper: {
      title: (
        <>
          More from <em>people nearby</em>
        </>
      ),
      links: [
        { href: '/gigs', label: 'Gigs', text: 'Somebody with a truck to carry it, or a job for your Saturday.' },
        { href: '/businesses', label: 'Local businesses', text: 'Shops with a page, a catalog and orders for pickup.' },
        { href: '/pulse', label: 'Pulse', text: 'Ask what people nearby recommend.' },
        { href: '/pricing', label: 'Pricing', text: 'What is free on Pantopus and what costs money.' },
      ],
    },
    questions: {
      title: (
        <>
          What people ask about <em>the Marketplace</em>
        </>
      ),
      items: [
        { q: 'Where can I sell used furniture near me?', a: 'On Pantopus: add photos, a price and the condition, and people nearby make offers with a day and a time. Listing is free.' },
        { q: 'What does it cost to sell something?', a: fee },
        { q: 'How do I pay safely when I buy from a stranger?', a: 'Pay by card in Pantopus. Once the seller accepts, your card is held for the total. It’s charged only when you confirm that you have the item.' },
        { q: 'Can I give things away for free?', a: 'Yes. Mark a listing as free. There is nothing to pay for either of you.' },
        { q: 'Can people see my address?', a: 'No. A listing shows an area. You share your address yourself, in Messages, with the person who is coming.' },
        { q: 'Can I have it delivered?', a: 'If the seller offers it. They say how far they deliver and for how much, and the total is shown before you make an offer.' },
        { q: 'What if I get there and it isn’t as described?', a: 'Don’t take it and don’t confirm. Your card isn’t charged, and you can say what is wrong right there.' },
        { q: 'Do I need the app?', a: 'No. The Marketplace works on the web, on iPhone and on Android, with one free account.' },
      ],
    },
    related: ['gigs', 'pulse', 'plans'],
    close: {
      title: (
        <>
          Somebody nearby <em>is looking for it.</em>
        </>
      ),
      text: 'Clear a corner of the garage, or find what you need a few streets away.',
    },
  };
}
