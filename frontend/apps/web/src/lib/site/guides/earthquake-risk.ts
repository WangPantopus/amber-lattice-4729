import type { Guide } from './types';

const READ = '2026-12-04';

export const earthquakeRisk: Guide = {
  slug: 'how-to-check-earthquake-risk-for-an-address',
  title: 'How to check earthquake risk for an address | Pantopus',
  description:
    'Look up U.S. Geological Survey seismic design categories (A through E) for any U.S. address, understand what shaking demand means and see how to check faults and insurance.',
  h1: 'How to check earthquake risk for an address',
  lede: 'No agency can predict when an earthquake will strike, but federal engineers map how strongly the ground is expected to shake at any U.S. spot. Here is how to look it up and read the letter grade.',
  written: READ,
  checked: READ,
  sections: [
    {
      h2: 'Where earthquake hazard ratings come from',
      blocks: [
        { p: 'The U.S. Geological Survey (USGS) builds the National Seismic Hazard Model, which combines known faults, past earthquakes and ground-motion models to estimate potential shaking across the United States ([USGS National Seismic Hazard Model](https://www.usgs.gov/programs/earthquake-hazards/science/national-seismic-hazard-model), read December 4, 2026).' },
        { p: 'Structural engineers turn those hazard values into building-code requirements through the ASCE 7 standard (currently ASCE 7-22). For ordinary residential buildings (Risk Category II), USGS publishes a Seismic Design Category for each coordinate ([USGS Seismic Design Maps](https://earthquake.usgs.gov/standards/design-maps/), read December 4, 2026).' },
      ],
    },
    {
      h2: 'How to check earthquake risk for an address',
      blocks: [
        {
          ol: [
            'Type the address into [the Pantopus lookup](/start), which reads the USGS ASCE 7-22 Seismic Design Category for that exact point and shows FEMA’s county-level earthquake rating alongside it.',
            'Review the USGS [Quaternary Fault and Fold Database](https://www.usgs.gov/programs/earthquake-hazards/faults) if you want to see mapped active fault lines in your region.',
            'Check your county page in [Pantopus property records](/property-records) for FEMA’s National Risk Index ratings and federal disaster history.',
            'Check local geology maps from your state geological survey for liquefaction or landslide susceptibility, especially near rivers, bays or steep slopes.',
          ],
        },
      ],
    },
    {
      h2: 'What Seismic Design Categories A through E mean',
      blocks: [
        { p: 'For standard homes, the USGS Seismic Design Category runs from A (lowest shaking demand) to E (highest shaking demand near a major active fault). It reflects the engineering demand for new construction at that location, not an earthquake forecast:' },
        {
          ul: [
            'Category A: very low expected shaking demand.',
            'Category B: low expected shaking demand.',
            'Category C: moderate expected shaking demand.',
            'Category D: high expected shaking demand, common across much of the Pacific Coast, parts of Utah, Alaska and the New Madrid seismic zone.',
            'Category E: very high expected shaking demand, typically close to a major active fault.',
          ],
        },
      ],
    },
    {
      h2: 'Why the year a house was built matters',
      blocks: [
        { p: 'Building codes tightened dramatically after major earthquakes in the late twentieth century. Older homes — especially wood-frame houses built before modern anchor-bolt rules, homes with unbraced cripple walls, or unreinforced masonry buildings — can behave very differently from a newer house on the same street.' },
        { p: 'If a home sits in Category C, D or E, ask an inspector or structural engineer whether the foundation is bolted, whether any cripple walls are braced, whether the water heater is strapped and how the chimney is reinforced.' },
      ],
    },
    {
      h2: 'Earthquake insurance and preparation',
      blocks: [
        { p: 'Standard homeowners and renters insurance policies generally exclude earthquake damage; separate earthquake coverage or an endorsement is usually required. Review policy deductibles carefully, because earthquake deductibles are commonly a percentage of the insured home value rather than a flat dollar amount ([Ready.gov, Earthquakes](https://www.ready.gov/earthquakes), read December 4, 2026).' },
      ],
    },
    {
      h2: 'What Pantopus shows for your address',
      blocks: [
        { p: 'Place, Pantopus’s page for an address, shows the USGS Seismic Design Category (ASCE 7-22) for the exact spot, FEMA’s county earthquake and landslide ratings, and the home’s public build year where county records are live — each with its source. Checking an address is free and needs no account.' },
      ],
    },
  ],
  questions: [
    { q: 'How do I check the earthquake risk for an address?', a: 'Type the address into the Pantopus lookup to see the USGS ASCE 7-22 Seismic Design Category for that exact point, or consult USGS Seismic Design Maps and the USGS Quaternary Fault database.' },
    { q: 'What does Seismic Design Category D mean for a home?', a: 'Category D means high expected ground-shaking demand under the ASCE 7-22 building standard. It is an engineering design level for that location, not a prediction of when an earthquake will occur.' },
    { q: 'Does standard homeowners insurance cover earthquakes?', a: 'Typically no. Most standard homeowners and renters policies exclude earthquake damage; separate earthquake coverage or a policy endorsement is needed.' },
    { q: 'Are earthquake risks only in California?', a: 'No. USGS maps show elevated shaking demand across parts of Washington, Oregon, Alaska, Hawaii, Utah, Nevada, Montana, the New Madrid zone in the central United States and coastal South Carolina.' },
    { q: 'Does a seismic design category tell me if a house has been retrofitted?', a: 'No. The category describes expected shaking at the site. Only a physical inspection or building-permit record confirms whether an older home has foundation bolts, cripple-wall bracing or other retrofits.' },
  ],
  sources: [
    { publisher: 'U.S. Geological Survey', title: 'National Seismic Hazard Model', url: 'https://www.usgs.gov/programs/earthquake-hazards/science/national-seismic-hazard-model', read: READ },
    { publisher: 'U.S. Geological Survey', title: 'Seismic Design Maps', url: 'https://earthquake.usgs.gov/standards/design-maps/', read: READ },
    { publisher: 'U.S. Geological Survey', title: 'Faults (Quaternary Fault and Fold Database)', url: 'https://www.usgs.gov/programs/earthquake-hazards/faults', read: READ },
    { publisher: 'FEMA', title: 'National Risk Index', url: 'https://hazards.fema.gov/nri/', read: READ },
    { publisher: 'Ready.gov', title: 'Earthquakes', url: 'https://www.ready.gov/earthquakes', read: READ },
  ],
  pantopus: {
    title: 'Check earthquake, flood, wildfire and radon for any address',
    text: 'Type an address. Pantopus shows USGS seismic design category, FEMA hazard ratings and official sources free.',
    href: '/home-safety',
    label: 'How safe is your address?',
  },
  related: [
    { href: '/home-safety', label: 'How safe is your address?' },
    { href: '/guides/how-to-check-wildfire-risk-for-an-address', label: 'How to check wildfire risk for an address' },
    { href: '/guides/how-to-find-your-flood-zone', label: 'How to find your flood zone' },
    { href: '/guides/what-to-check-before-buying-a-house', label: 'What to check before buying a house' },
  ],
};
