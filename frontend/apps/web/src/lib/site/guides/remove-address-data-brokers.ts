import type { Guide } from './types';

const READ = '2026-08-27';

export const removeAddressDataBrokers: Guide = {
  slug: 'how-to-remove-your-address-from-data-brokers',
  title: 'Remove your address from data brokers | Pantopus',
  description:
    'How your home address reaches people-search sites, when a state Address Confidentiality Program comes first, and how to opt out without exposing your address.',
  h1: 'How to remove your address from data brokers',
  lede: 'People-search sites copy public county property deeds and resell your address online. Here is what comes first if safety is the reason, and how to remove your listings without handing brokers more data.',
  written: '2026-11-29',
  checked: READ,
  sections: [
    {
      h2: 'Where data brokers get your home address',
      blocks: [
        { p: 'When you buy a home, the deed and assessment roll become public county records. People-search sites, background-check companies and marketing brokers ingest those county files, pair them with voter rolls, phone directories and commercial mailing lists, and republish your street address, prior addresses and relatives on public pages.' },
      ],
    },
    {
      h2: 'First: check if your state has an Address Confidentiality Program',
      blocks: [
        { p: 'If you are hiding your address because of stalking, domestic violence, sexual assault or trafficking, opting out of broker websites one by one is not enough because new public filings can expose it again. Forty-five states and the District of Columbia (46 of 51 jurisdictions, verified August 27, 2026 — every state except Alaska, Alabama, North Dakota, South Dakota and Wyoming) operate an Address Confidentiality Program (ACP).' },
        { p: 'An ACP gives qualifying residents a legal substitute mailing address for driver’s licenses, voter registration and state or local public records so the real address stays out of public files at the source. Examples from official state pages (read August 27, 2026):' },
        {
          ul: [
            'Washington: [Address Confidentiality Program (ACP)](https://www.sos.wa.gov/statewide-programs/address-confidentiality-program-acp) through the Secretary of State.',
            'California: [Safe at Home](https://www.sos.ca.gov/registries/safe-home) through the Secretary of State.',
            'Texas: [Address Confidentiality Program](https://www.texasattorneygeneral.gov/crime-victims/victims-violent-crime/address-confidentiality-program) through the Attorney General.',
            'New York: [Address Confidentiality Program](https://dos.ny.gov/address-confidentiality-program) through the Department of State.',
          ],
        },
      ],
    },
    {
      h2: 'Don’t “scan” broker sites with your address first',
      blocks: [
        { p: 'Many removal guides suggest typing your address into dozens of people-search sites to see where you appear. Querying a people-search site with your own name and address discloses that pair to the broker — creating exposure on sites that may not have held it yet. Go straight to each company’s published opt-out or suppression page instead.' },
      ],
    },
    {
      h2: 'Start with the upstream platforms that feed multiple sites',
      blocks: [
        { p: 'Several well-known people-search brands share one underlying broker or suppression portal. Submitting once at the upstream platform covers multiple sites at once (verified August 27, 2026):' },
        {
          ul: [
            'PeopleConnect ([suppression.peopleconnect.us](https://suppression.peopleconnect.us)): one suppression tool covers Intelius, TruthFinder, Instant Checkmate and US Search. Note that it blocks name searches; phone or address lookups can still surface records.',
            'Spokeo ([spokeo.com/optout](https://www.spokeo.com/optout)): also operates AnyWho’s opt-out platform; keep each listing URL you want removed.',
            'Whitepages ([whitepages.com/suppression-requests](https://www.whitepages.com/suppression-requests)): direct suppression request page.',
            'LexisNexis ([optout.lexisnexis.com](https://optout.lexisnexis.com)): major data supplier behind many background and public-record checks.',
            'Marketing and property aggregators: Acxiom ([acxiom.com/optout](https://www.acxiom.com/optout/)), Melissa ([apps.melissa.com/user/consumerprivacy.aspx](https://apps.melissa.com/user/consumerprivacy.aspx)), CoreLogic / Cotality ([cotality.com/legal/online-privacy-portal](https://www.cotality.com/legal/online-privacy-portal)) and Ownerly ([ownerly.com/svc/optout/search/optouts/](https://www.ownerly.com/svc/optout/search/optouts/)).',
          ],
        },
      ],
    },
    {
      h2: 'Keep a simple record and check back',
      blocks: [
        {
          ol: [
            'Use a dedicated email address for opt-out confirmations so you never miss the verification link — several brokers (including Acxiom) do not start removal until you click their confirmation email.',
            'Screenshot every confirmation screen and note the date, because many brokers publish no turnaround time.',
            'Check back once or twice a year, since brokers periodically reload fresh county assessment rolls.',
          ],
        },
      ],
    },
    {
      h2: 'How Pantopus handles your address',
      blocks: [
        { p: 'Pantopus ties accounts to a real home without putting your address on display: others see a first name, a last initial and a street at most, never your house number or unit, and Pantopus never sells addresses or uses them for ads. Inside the app, Pantopus also includes a verified list of data-broker removal paths and your state’s Address Confidentiality Program so you can track removals in one place.' },
      ],
    },
  ],
  questions: [
    { q: 'Why is my home address on people-search websites?', a: 'People-search sites copy public county property deeds, assessment rolls, voter records and commercial mailing lists, then republish them online.' },
    { q: 'What is a state Address Confidentiality Program (ACP)?', a: 'An ACP gives survivors of domestic violence, sexual assault, stalking or trafficking a legal substitute mailing address for government and public records so their real home address stays private at the source. Forty-five states and D.C. run one.' },
    { q: 'Can I remove my address from county property records?', a: 'Usually only through specific statutory protections — such as a state Address Confidentiality Program or protections for judges, law enforcement or public officials — or by holding title through an entity where state law permits it. Ask your county recorder what your state allows.' },
    { q: 'Do I have to pay a service to opt out of data brokers?', a: 'No. Every major data broker provides a free direct opt-out or suppression process, though paid services exist if you do not want to submit forms yourself.' },
    { q: 'Does Pantopus share or sell my address to data brokers?', a: 'No. Your address is never sold, never used for ads and never shown publicly; others see a first name, a last initial and a street, at most.' },
  ],
  sources: [
    { publisher: 'Washington Secretary of State', title: 'Address Confidentiality Program (ACP)', url: 'https://www.sos.wa.gov/statewide-programs/address-confidentiality-program-acp', read: READ },
    { publisher: 'California Secretary of State', title: 'Safe at Home', url: 'https://www.sos.ca.gov/registries/safe-home', read: READ },
    { publisher: 'Texas Attorney General', title: 'Address Confidentiality Program', url: 'https://www.texasattorneygeneral.gov/crime-victims/victims-violent-crime/address-confidentiality-program', read: READ },
    { publisher: 'New York Department of State', title: 'Address Confidentiality Program', url: 'https://dos.ny.gov/address-confidentiality-program', read: READ },
    { publisher: 'PeopleConnect', title: 'Suppression Center', url: 'https://suppression.peopleconnect.us', read: READ },
    { publisher: 'Whitepages', title: 'Suppression Requests', url: 'https://www.whitepages.com/suppression-requests', read: READ },
    { publisher: 'LexisNexis', title: 'Information Suppression Opt-Out', url: 'https://optout.lexisnexis.com', read: READ },
    { publisher: 'Acxiom', title: 'Consumer Data Opt-Out', url: 'https://www.acxiom.com/optout/', read: READ },
  ],
  pantopus: {
    title: 'Your address stays private on Pantopus',
    text: 'Look up what public records say about your address without anyone knowing you looked, and keep your house number off public pages.',
    href: '/start',
    label: 'See what’s public about your address',
  },
  related: [
    { href: '/guides/how-to-read-a-property-record', label: 'How to read a property record' },
    { href: '/guides/how-to-prove-where-you-live', label: 'How to prove where you live' },
    { href: '/home-safety', label: 'Home safety' },
    { href: '/privacy', label: 'Privacy policy' },
  ],
  notAdvice: 'This guide is general information, not legal advice. If you are in immediate danger, call 911 or the National Domestic Violence Hotline (800-799-7233).',
};
