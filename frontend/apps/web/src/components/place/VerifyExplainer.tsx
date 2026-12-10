// ============================================================
// Server-rendered below-the-fold explainer and FAQ for /verify-claim and
// /verify-residency. Keeps the verification input untouched while giving
// third parties (schools, landlords, employers, local offices) and search
// engines plain facts about Pantopus residency verification and matching JSON-LD.
// ============================================================

import Link from 'next/link';
import { jsonLd, ORGANIZATION_ID, SITE_URL, siteFaqLd, WEBSITE_ID } from '@/lib/site/jsonLd';

type Mode = 'claim' | 'residency';

const CLAIM_POINTS = [
  {
    title: 'One fact, never the whole address',
    detail:
      'A Pantopus Residency Claim (Residency Pass) proves a single scoped fact — such as living in a school district or city — without handing over a street address or utility bill.',
  },
  {
    title: 'Checked live on every view',
    detail:
      'Every lookup checks the holder’s current address verification in real time. If the holder revokes the claim, moves, or lets it expire, the statement is immediately withdrawn.',
  },
  {
    title: 'Backed by four verification paths',
    detail:
      'Residents verify their home once on Pantopus via a mailed postcard code, a recent utility bill or lease, landlord confirmation, or an instant verification check.',
  },
  {
    title: 'Anonymous for the verifier',
    detail:
      'Checking a 16-character claim code needs no Pantopus account and leaves no personal data behind. The holder sees only that their pass was viewed.',
  },
];

const CLAIM_QUESTIONS = [
  {
    q: 'What is a Pantopus residency claim (Residency Pass)?',
    a: 'It is a time-limited, revocable link or 16-character code issued by a verified Pantopus resident to prove one specific fact — such as residency in a city or school district — without revealing their street address.',
  },
  {
    q: 'How does Pantopus verify a resident’s address?',
    a: 'Residents confirm where they live using a verification code mailed on a postcard to the address, a utility bill from the last 90 days or signed lease, confirmation from their landlord, or a fast verification check.',
  },
  {
    q: 'What does “No longer a verified resident” or “Revoked” mean?',
    a: 'It means the code was genuinely issued by Pantopus, but either the holder pulled it back or their address verification for that home is no longer active. Treat it as not valid and ask for a fresh claim.',
  },
  {
    q: 'Does checking a residency claim require a Pantopus account?',
    a: 'No. Any school clerk, coach, leasing agent or local office can verify a claim code or link free with no account.',
  },
  {
    q: 'How is a residency claim different from a residency letter?',
    a: 'A residency claim shares one scoped fact without exposing the street address and checks live status on every view. A residency letter prints the resident’s name, verified address and stated purpose for formal paperwork.',
  },
];

const CLAIM_LINKS = [
  { href: '/verify-residency', label: 'Verify a residency letter' },
  { href: '/guides/how-to-prove-where-you-live', label: 'How to prove where you live' },
  { href: '/guides/how-to-remove-your-address-from-data-brokers', label: 'Remove your address from data brokers' },
  { href: '/social-network', label: 'How Pantopus verifies real homes' },
  { href: '/place', label: 'Place: address & home records' },
  { href: '/start', label: 'Look up any U.S. address' },
];

const RESIDENCY_POINTS = [
  {
    title: 'Instant letter authenticity check',
    detail:
      'Every Pantopus residency letter prints a 16-character verification code. Entering that code confirms the code, resident name, verified address, purpose and active status match the paper.',
  },
  {
    title: 'Revocable and time-bound',
    detail:
      'If a letter has expired or been revoked by the resident, Pantopus reports that status immediately and withholds personal details rather than displaying outdated information.',
  },
  {
    title: 'Built on verified homes',
    detail:
      'Only residents who have proved occupancy — by mailed postcard code, utility bill or lease, landlord confirmation, or an instant check — can generate a residency letter.',
  },
  {
    title: 'Free for schools, landlords and offices',
    detail:
      'Verifying a residency letter takes seconds, needs no Pantopus account and confirms that the document has not been altered since it was issued.',
  },
];

const RESIDENCY_QUESTIONS = [
  {
    q: 'How do I verify a Pantopus residency letter?',
    a: 'Enter the 16-character code printed on the letter into the box above. If the letter is active, Pantopus shows the resident’s name, verified address, issue date and stated purpose so you can match them against the document.',
  },
  {
    q: 'Is a Pantopus residency letter a government ID or official government record?',
    a: 'No. It is a verification record issued by Pantopus confirming that the holder completed address verification for that home. Each school, bank, landlord or office decides which proof-of-address documents it accepts.',
  },
  {
    q: 'What if the checker says a letter is expired or revoked?',
    a: 'That means the letter was genuinely issued by Pantopus but is no longer valid. For privacy, Pantopus hides the resident’s name and address once a letter expires or is revoked.',
  },
  {
    q: 'Can someone prove residency without revealing their street address?',
    a: 'Yes. Verified Pantopus residents can share a Residency Claim (Residency Pass) instead of a full letter to prove one scoped fact — like living in a city or school district — without disclosing their house number.',
  },
];

const RESIDENCY_LINKS = [
  { href: '/verify-claim', label: 'Verify a residency claim (Pass)' },
  { href: '/guides/how-to-prove-where-you-live', label: 'How to prove where you live' },
  { href: '/guides/how-to-remove-your-address-from-data-brokers', label: 'Remove your address from data brokers' },
  { href: '/social-network', label: 'How Pantopus verifies real homes' },
  { href: '/place', label: 'Place: address & home records' },
  { href: '/start', label: 'Look up any U.S. address' },
];

export default function VerifyExplainer({ mode }: { mode: Mode }) {
  const isClaim = mode === 'claim';
  const path = isClaim ? '/verify-claim' : '/verify-residency';
  const name = isClaim ? 'Verify a Pantopus residency claim' : 'Verify a Pantopus residency letter';
  const description = isClaim
    ? 'Confirm a Pantopus residency claim (Residency Pass) live against the holder’s current address verification — proving one scoped residency fact without exposing a street address.'
    : 'Confirm a Pantopus residency letter using its 16-character verification code to verify the resident, address, issue date and current status.';
  const points = isClaim ? CLAIM_POINTS : RESIDENCY_POINTS;
  const questions = isClaim ? CLAIM_QUESTIONS : RESIDENCY_QUESTIONS;
  const links = isClaim ? CLAIM_LINKS : RESIDENCY_LINKS;

  const pageLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${SITE_URL}${path}#webpage`,
        url: `${SITE_URL}${path}`,
        name,
        description,
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', '#verify-explainer-title'] },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Pantopus', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: isClaim ? 'Verify residency claim' : 'Verify residency letter', item: `${SITE_URL}${path}` },
        ],
      },
    ],
  };

  return (
    <section
      aria-labelledby="verify-explainer-title"
      className="border-t border-app-border-subtle bg-app-surface py-16"
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary-700 dark:text-primary-300">
            {isClaim ? 'How residency claims work' : 'How residency letters work'}
          </p>
          <h2
            id="verify-explainer-title"
            className="mt-2 text-2xl sm:text-3xl font-bold text-app-text dark:text-white tracking-tight"
          >
            {isClaim
              ? 'Privacy-first proof of residency, checked live'
              : 'Tamper-evident residency letters, verified in seconds'}
          </h2>
          <p className="mt-3 text-base text-app-text-secondary dark:text-app-text-muted leading-relaxed">
            {isClaim
              ? 'Pantopus ties each verified account to a real home so residents can prove one fact — like living in a town or school district — without handing over a bill or street address.'
              : 'When a verified Pantopus resident shares a residency letter, the 16-character code lets any office confirm it is genuine, unaltered and still active.'}
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-5">
          {points.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-app-border-subtle bg-app-surface-raised/40 p-5"
            >
              <h3 className="font-semibold text-app-text dark:text-white">{item.title}</h3>
              <p className="mt-1.5 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>

        <div>
          <h2 className="text-xl font-bold text-app-text dark:text-white">Questions people ask</h2>
          <div className="mt-4 divide-y divide-app-border-subtle rounded-2xl border border-app-border-subtle bg-app-surface">
            {questions.map((item) => (
              <div key={item.q} className="px-5 py-4">
                <h3 className="font-semibold text-app-text dark:text-white">{item.q}</h3>
                <p className="mt-1 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed">
                  {item.a}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 className="text-lg font-bold text-app-text dark:text-white">Related verification &amp; privacy guides</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {links.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="inline-flex rounded-full border border-app-border-subtle px-3.5 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300 transition"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(pageLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteFaqLd(questions)) }} />
    </section>
  );
}
