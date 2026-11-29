import type { Guide } from './types';

const READ = '2026-10-15';

export const homesteadExemption: Guide = {
  slug: 'how-to-check-your-homestead-exemption',
  title: 'Homestead exemption by state: how to check | Pantopus',
  description:
    'Which states require a homestead property tax exemption application, which are automatic, and which offer senior or veteran relief, with official sources.',
  h1: 'How to check your homestead exemption',
  lede: 'A homestead exemption lowers property tax on the home you own and live in — and in most states that offer one, it is not automatic. Here is how the rules split across all 50 states and D.C.',
  written: '2026-11-29',
  checked: READ,
  sections: [
    {
      h2: 'What a homestead exemption does',
      blocks: [
        { p: 'A homestead exemption (also called a primary-residence exemption, deduction, exclusion or classification depending on the state) lowers the taxable value or tax rate on the home you own and occupy as your main residence. Some states, like Florida, also cap how fast the home’s assessed value can rise each year once the exemption is on file ([Florida Department of Revenue](https://floridarevenue.com/property/Pages/Taxpayers_Exemptions.aspx), read October 15, 2026).' },
        { p: 'It is separate from appealing your home’s value. Even if the county’s value is fair, missing a homestead application means paying more than the law requires for a primary residence.' },
      ],
    },
    {
      h2: 'States where you must apply',
      blocks: [
        { p: 'Across the 50 states and the District of Columbia, 32 jurisdictions offer a general primary-residence exemption, credit, deduction or tax cap that requires an application (checked against each state’s revenue department or statute on October 15, 2026):' },
        {
          ul: [
            'Alabama, Arkansas, California, the District of Columbia, Florida, Georgia, Hawaii, Idaho, Indiana, Iowa, Louisiana, Maine, Maryland, Michigan, Minnesota, Mississippi, Montana, Nevada, New Jersey, New Mexico, New York, North Dakota, Ohio, Oklahoma, Pennsylvania, South Carolina, South Dakota, Texas, Utah, Vermont, Wisconsin and Wyoming.',
          ],
        },
        { p: 'In most of these states you file once with your county assessor, appraisal district, auditor or state tax agency, and it carries forward until the home is sold or is no longer your primary residence. A few — including North Dakota and Vermont — require a yearly filing ([Vermont Department of Taxes](https://tax.vermont.gov/property/homestead-declaration), read October 15, 2026).' },
      ],
    },
    {
      h2: 'States where the rule varies by county or town',
      blocks: [
        { p: 'Four states leave part or all of the program to local governments (read October 15, 2026):' },
        {
          ul: [
            'Alaska: boroughs and cities decide whether to offer a residential exemption; seniors 65+ and disabled veterans apply locally for a statewide exemption.',
            'Illinois: outside Cook County the general homestead exemption is often applied automatically, though a county assessor may require an application; in Cook County new owners must apply ([35 ILCS 200/15-175](https://www.ilga.gov/documents/legislation/ilcs/documents/003502000K15-175.htm)).',
            'Massachusetts and Rhode Island: each city or town chooses whether to adopt a residential or homestead exemption and sets its own filing rules.',
          ],
        },
      ],
    },
    {
      h2: 'Automatic primary-residence relief',
      blocks: [
        { p: 'Arizona applies its homeowner school-tax rebate automatically when a home is classified as the owner’s primary residence ([Arizona Department of Revenue](https://azdor.gov/sites/default/files/2023-03/PROPERTY_AZPropertyTaxation.pdf), read October 15, 2026). Even there, check your county assessor’s Notice of Value to confirm the home carries the primary-residence classification.' },
      ],
    },
    {
      h2: 'States with no general homestead exemption',
      blocks: [
        { p: 'Fourteen states do not offer a general homestead exemption for every homeowner (read October 15, 2026): Colorado, Connecticut, Delaware, Kansas, Kentucky, Missouri, Nebraska, New Hampshire, North Carolina, Oregon, Tennessee, Virginia, Washington and West Virginia.' },
        { p: 'That does not mean there is no relief. Every one of those 14 states offers targeted property-tax exemptions, credits or deferrals for qualifying seniors, people with disabilities or disabled veterans — often with income limits, filed through the county or town assessor ([Washington Department of Revenue](https://dor.wa.gov/taxes-rates/property-tax/property-tax-exemptions-and-deferrals), read October 15, 2026).' },
      ],
    },
    {
      h2: 'Common mistakes that cost homeowners money',
      blocks: [
        {
          ul: [
            'Assuming the previous owner’s exemption stays on the house. Most states drop the exemption when a home sells, so a new owner has to file their own claim ([California State Board of Equalization](https://www.boe.ca.gov/proptaxes/homeowners_exemption.htm), read October 15, 2026).',
            'Paying a third-party mailer to file for you. Filing directly with your county assessor or appraisal district is free ([Texas Comptroller of Public Accounts](https://comptroller.texas.gov/taxes/property-tax/exemptions/), read October 15, 2026).',
            'Never checking the county record after closing. Even when a form is signed at closing, confirm on your county assessor’s site that the exemption actually landed on the tax roll.',
          ],
        },
      ],
    },
    {
      h2: 'Checking your state’s program with Pantopus',
      blocks: [
        { p: 'Look up your address in [Pantopus](/start) or open your county on [Property records](/property-records). Every county page names the state’s property-tax relief program and links the official agency page, and a confirmed homeowner sees the exemption check beside their home’s record and [property tax check](/tax-check).' },
      ],
    },
  ],
  questions: [
    { q: 'Is a homestead exemption automatic when I buy a house?', a: 'Usually not. In 32 U.S. jurisdictions a homeowner must file an application with the county or state for a primary-residence exemption, and a previous owner’s exemption typically ends when the home sells.' },
    { q: 'Does it cost money to file a homestead exemption?', a: 'No. Filing directly with your county assessor, appraisal district or state revenue agency is free. You do not need to pay a private filing service.' },
    { q: 'Do I have to reapply for a homestead exemption every year?', a: 'In most states, a one-time application stays in place while you own and live in the home. A few states, including Vermont and North Dakota, require an annual filing.' },
    { q: 'What if my state has no general homestead exemption?', a: 'All 14 states without a general homestead exemption still run targeted exemptions, credits or deferrals for qualifying seniors, disabled homeowners or disabled veterans.' },
    { q: 'How do I check if my homestead exemption is already on file?', a: 'Search your address on your county assessor’s or appraisal district’s property search page and look for an exemptions line. Pantopus’s county pages link each county’s own offices.' },
  ],
  sources: [
    { publisher: 'Texas Comptroller of Public Accounts', title: 'Property Tax Exemptions', url: 'https://comptroller.texas.gov/taxes/property-tax/exemptions/', read: READ },
    { publisher: 'Florida Department of Revenue', title: 'Property Tax Exemptions', url: 'https://floridarevenue.com/property/Pages/Taxpayers_Exemptions.aspx', read: READ },
    { publisher: 'California State Board of Equalization', title: 'Homeowners’ Exemption', url: 'https://www.boe.ca.gov/proptaxes/homeowners_exemption.htm', read: READ },
    { publisher: 'Washington Department of Revenue', title: 'Property Tax Exemptions and Deferrals', url: 'https://dor.wa.gov/taxes-rates/property-tax/property-tax-exemptions-and-deferrals', read: READ },
    { publisher: 'Arizona Department of Revenue', title: 'Property Taxation in Arizona', url: 'https://azdor.gov/sites/default/files/2023-03/PROPERTY_AZPropertyTaxation.pdf', read: READ },
    { publisher: 'Illinois General Assembly', title: '35 ILCS 200/15-175 General Homestead Exemption', url: 'https://www.ilga.gov/documents/legislation/ilcs/documents/003502000K15-175.htm', read: READ },
    { publisher: 'Vermont Department of Taxes', title: 'Homestead Declaration', url: 'https://tax.vermont.gov/property/homestead-declaration', read: READ },
  ],
  pantopus: {
    title: 'Check your home’s exemptions and county value',
    text: 'Pantopus checks your state’s property-tax relief programs in all 50 states and links your county’s own offices.',
    href: '/tax-check',
    label: 'Run the property tax check',
  },
  related: [
    { href: '/tax-check', label: 'The property tax check' },
    { href: '/guides/how-to-appeal-a-property-tax-value', label: 'How to appeal a property tax value' },
    { href: '/guides/how-to-read-a-property-record', label: 'How to read a property record' },
    { href: '/property-records', label: 'Property records by county' },
  ],
  notAdvice: 'This guide is general information, not legal or tax advice. Check your county assessor or state revenue department for current eligibility and deadlines.',
};
