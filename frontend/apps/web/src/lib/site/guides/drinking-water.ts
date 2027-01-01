import type { Guide } from './types';

const READ = '2026-12-04';

export const drinkingWater: Guide = {
  slug: 'how-to-check-your-drinking-water-quality',
  title: 'How to check your drinking water quality by address | Pantopus',
  description:
    'Find which public water system serves your address, read EPA Safe Drinking Water Act violation records and PFAS monitoring results, and know when to test tap or well water.',
  h1: 'How to check your drinking water quality',
  lede: 'Most U.S. homes get water from a regulated public water system whose violation and PFAS records are public. Homes on private wells are not on those maps. Here is how to check both.',
  written: READ,
  checked: READ,
  sections: [
    {
      h2: 'Where public drinking water records come from',
      blocks: [
        { p: 'Under the Safe Drinking Water Act, the U.S. Environmental Protection Agency sets legal limits on contaminants in public water systems and tracks compliance in the Safe Drinking Water Information System (SDWIS) ([EPA, Drinking Water Data](https://www.epa.gov/ground-water-and-drinking-water/drinking-water-data-and-reports), read December 4, 2026).' },
        { p: 'Every community water system must also give customers an annual water quality report — called a Consumer Confidence Report (CCR) — by July 1 each year, listing where the water comes from, detected contaminants and any violations ([EPA, Consumer Confidence Reports](https://www.epa.gov/ccr), read December 4, 2026).' },
      ],
    },
    {
      h2: 'How to check your water system by address',
      blocks: [
        {
          ol: [
            'Look up the address on [Pantopus](/start), which matches the spot against EPA’s community water service-area map, names the public water system, lists any health-based violations reported to EPA in the last five years, and surfaces EPA’s 2023–2025 PFAS monitoring results (UCMR 5) for that system when available.',
            'Find your utility’s latest annual Consumer Confidence Report using [EPA’s CCR finder](https://www.epa.gov/ccr/ccr-information-consumers) or the utility name on your water bill.',
            'Look up full compliance history by system ID (PWSID) in EPA’s [SDWIS Search](https://sdwis.epa.gov/ords/sfdw_pub/r/sfdw/sdwis_fed_reports_public/200).',
          ],
        },
      ],
    },
    {
      h2: 'Understanding violations vs. PFAS monitoring',
      blocks: [
        { p: 'Not every line in an EPA water record means the same thing:' },
        {
          ul: [
            'Health-based violations: times a water system exceeded a Maximum Contaminant Level (MCL) or failed a required treatment rule designed to protect health.',
            'Monitoring or reporting violations: missed sample deadlines or paperwork issues rather than a confirmed contaminant exceedance, though repeated misses still merit questions.',
            'PFAS monitoring (UCMR 5): between 2023 and 2025, EPA required public water systems to test for 29 PFAS compounds and lithium under the fifth Unregulated Contaminant Monitoring Rule ([EPA, UCMR 5](https://www.epa.gov/dwucmr/fifth-unregulated-contaminant-monitoring-rule), read December 4, 2026). Results describe the water system’s tested entry points, not an individual home’s tap.',
          ],
        },
      ],
    },
    {
      h2: 'Why your home’s pipes still matter',
      blocks: [
        { p: 'Even when a utility’s water leaves the treatment plant clean, lead or copper can enter drinking water from a home’s service line, solder or older plumbing fixtures. Ask your water utility whether your home’s service line material is listed in its lead service line inventory, and consider a certified lab test if your home was built before 1986 ([EPA, Basic Information about Lead in Drinking Water](https://www.epa.gov/ground-water-and-drinking-water/basic-information-about-lead-drinking-water), read December 4, 2026).' },
      ],
    },
    {
      h2: 'If your home uses a private well',
      blocks: [
        { p: 'EPA’s Safe Drinking Water Act regulations do not cover private wells, so no public water system or violation record will appear for a well-served home. EPA recommends testing private wells every year for total coliform bacteria, nitrates, total dissolved solids and pH, and testing more often if you notice changes in taste, odor or color or after flooding ([EPA, Private Drinking Water Wells](https://www.epa.gov/privatewells), read December 4, 2026).' },
      ],
    },
    {
      h2: 'What Pantopus shows for your address',
      blocks: [
        { p: 'Place, Pantopus’s page for any U.S. address, names the public water system that serves the address, shows recent EPA SDWIS health-based violations and EPA UCMR 5 PFAS monitoring results for that system, and notes when no public water service area covers the address (common for private wells). Looking up an address is free and needs no account.' },
      ],
    },
  ],
  questions: [
    { q: 'How do I find out which water utility serves my address?', a: 'Type the address into the Pantopus lookup, which checks EPA’s public water service-area map and names the community water system, or check your water bill or EPA’s Consumer Confidence Report finder.' },
    { q: 'How do I check if my tap water has PFAS?', a: 'Pantopus shows EPA’s fifth Unregulated Contaminant Monitoring Rule (UCMR 5, 2023–2025) PFAS monitoring results for your public water system where available. Those figures describe the water system; a certified lab test tells you what is at your own tap.' },
    { q: 'What is a Consumer Confidence Report (CCR)?', a: 'It is an annual drinking water quality report that every community water system must provide to customers by July 1 each year, detailing water sources, detected contaminants and any Safe Drinking Water Act violations.' },
    { q: 'Are private wells listed in EPA drinking water records?', a: 'No. Private wells are not regulated under the Safe Drinking Water Act. EPA recommends private well owners test their water annually through a state-certified laboratory.' },
    { q: 'Can my home still have lead in tap water if the utility has no violations?', a: 'Yes. Lead usually enters drinking water from lead service lines, solder or older household plumbing rather than the source water. Check your utility’s service line inventory or test your tap water.' },
  ],
  sources: [
    { publisher: 'U.S. Environmental Protection Agency', title: 'Drinking Water Data and Reports (SDWIS)', url: 'https://www.epa.gov/ground-water-and-drinking-water/drinking-water-data-and-reports', read: READ },
    { publisher: 'U.S. Environmental Protection Agency', title: 'Consumer Confidence Reports (CCR)', url: 'https://www.epa.gov/ccr', read: READ },
    { publisher: 'U.S. Environmental Protection Agency', title: 'Fifth Unregulated Contaminant Monitoring Rule (UCMR 5)', url: 'https://www.epa.gov/dwucmr/fifth-unregulated-contaminant-monitoring-rule', read: READ },
    { publisher: 'U.S. Environmental Protection Agency', title: 'Basic Information about Lead in Drinking Water', url: 'https://www.epa.gov/ground-water-and-drinking-water/basic-information-about-lead-drinking-water', read: READ },
    { publisher: 'U.S. Environmental Protection Agency', title: 'Private Drinking Water Wells', url: 'https://www.epa.gov/privatewells', read: READ },
  ],
  pantopus: {
    title: 'Check your water system, flood zone, wildfire and radon',
    text: 'Type an address. Pantopus shows your public water system, EPA compliance and PFAS monitoring records, and every source.',
    href: '/home-safety',
    label: 'How safe is your address?',
  },
  related: [
    { href: '/home-safety', label: 'How safe is your address?' },
    { href: '/guides/what-a-radon-zone-means', label: 'What a radon zone means' },
    { href: '/guides/how-to-find-your-flood-zone', label: 'How to find your flood zone' },
    { href: '/guides/what-to-check-before-buying-a-house', label: 'What to check before buying a house' },
  ],
};
