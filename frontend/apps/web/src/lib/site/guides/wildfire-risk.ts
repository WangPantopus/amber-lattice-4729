import type { Guide } from './types';

const READ = '2026-12-04';

export const wildfireRisk: Guide = {
  slug: 'how-to-check-wildfire-risk-for-an-address',
  title: 'How to check wildfire risk for an address | Pantopus',
  description:
    'Check wildfire hazard potential for any U.S. address using U.S. Forest Service maps, read the five hazard classes, and see what to check for insurance and defensible space.',
  h1: 'How to check wildfire risk for an address',
  lede: 'Wildfire ratings measure the fuels and landscape around a home, not whether a fire will happen. Here is how federal wildfire maps work, how to check an address and what to look at next.',
  written: READ,
  checked: READ,
  sections: [
    {
      h2: 'Where federal wildfire ratings come from',
      blocks: [
        { p: 'The primary nationwide map is the U.S. Forest Service’s Wildfire Hazard Potential (WHP), produced by the Missoula Fire Sciences Laboratory. It combines modeled wildfire likelihood and intensity with vegetation and fuel data to show the relative potential for wildfire that would be difficult to contain ([U.S. Forest Service, Wildfire Hazard Potential](https://www.firelab.org/project/wildfire-hazard-potential), read December 4, 2026).' },
        { p: 'At the county level, FEMA’s National Risk Index also rates wildfire exposure alongside expected annual loss and community resilience, comparing each county against the rest of the country ([FEMA National Risk Index](https://hazards.fema.gov/nri/), read December 4, 2026).' },
      ],
    },
    {
      h2: 'How to check wildfire risk for an address',
      blocks: [
        {
          ol: [
            'Look up the address on [Pantopus](/start), which reads the U.S. Forest Service’s Wildfire Hazard Potential raster for the point — and when the house itself sits on a developed lot, checks the burnable land within a quarter mile around it.',
            'Check the [Wildfire Risk to Communities](https://wildfirerisk.org/) map from the U.S. Forest Service for community-wide likelihood and housing exposure.',
            'Review state and local fire-hazard maps if your state publishes them (for example, CAL FIRE’s Fire Hazard Severity Zones in California), because state maps can govern building codes and seller disclosures.',
            'Check your county’s FEMA hazard ratings and declared disaster history on Pantopus’s [property records by county](/property-records).',
          ],
        },
      ],
    },
    {
      h2: 'What the five Wildfire Hazard Potential classes mean',
      blocks: [
        { p: 'The Forest Service groups burnable land into five relative classes — Very low, Low, Moderate, High and Very high — plus non-burnable developed or agricultural land and open water ([U.S. Forest Service, Wildfire Hazard Potential](https://www.firelab.org/project/wildfire-hazard-potential), read December 4, 2026):' },
        {
          ul: [
            'High and Very high: vegetation and fuels that are more likely to support intense, hard-to-control fire. Worth asking an insurer and a local fire district about defensible space and roof or vent standards.',
            'Moderate: meaningful wildfire exposure in dry or windy conditions, especially along the wildland-urban interface.',
            'Very low and Low: lower modeled intensity, though wind-driven embers can still travel ahead of a fire front.',
            'Non-burnable developed lot: urban and suburban parcels often register as developed on the pixel itself, so checking the surrounding quarter mile matters when a subdivision borders woods, grass or brush.',
          ],
        },
      ],
    },
    {
      h2: 'What a map cannot tell you about a house',
      blocks: [
        { p: 'Federal hazard maps rate the landscape, not an individual structure. Two houses on the same block can face different damage risks depending on roof material, ember-resistant vents, deck clearance and how vegetation is maintained around the home.' },
        { p: 'Homeowners insurance carriers often use their own proprietary wildfire models, parcel inspections and distance-to-fire-hydrant or fire-station checks. If you are buying a home, request insurance quotes during your inspection contingency rather than waiting until closing.' },
      ],
    },
    {
      h2: 'Watching smoke and active fire weather',
      blocks: [
        { p: 'Even homes far from burnable wildland can face wildfire smoke. The EPA’s [AirNow](https://www.airnow.gov/) service reports current Air Quality Index readings and smoke plumes from the Fire and Smoke Map, while the National Weather Service issues Red Flag Warnings when low humidity, dry fuels and strong wind create critical fire weather ([National Weather Service](https://www.weather.gov/), read December 4, 2026).' },
      ],
    },
    {
      h2: 'What Pantopus shows for your address',
      blocks: [
        { p: 'Place, Pantopus’s page for any U.S. address, shows the U.S. Forest Service Wildfire Hazard Potential (checking nearby burnable land around developed lots), FEMA’s county wildfire and disaster history, plus current air quality and official weather alerts — each with its source named. Checking an address is free and needs no account.' },
      ],
    },
  ],
  questions: [
    { q: 'How do I check the wildfire risk for my address?', a: 'Type the address into the Pantopus lookup to see the U.S. Forest Service Wildfire Hazard Potential for the spot and surrounding quarter mile, or use the Forest Service’s Wildfire Risk to Communities map.' },
    { q: 'Why does a suburban house sometimes show as “not burnable” on federal wildfire maps?', a: 'Developed urban parcels are classified as non-burnable land cover on the pixel itself, even when brush or forest sits nearby. Pantopus checks the burnable land within a quarter mile around developed lots so nearby wildland fuels still show up.' },
    { q: 'Does a high wildfire hazard rating mean I cannot get homeowners insurance?', a: 'Not automatically. Insurers use their own underwriting models and often look at roof type, defensible space and local fire protection. Always get quotes early when buying in a Moderate, High or Very high area.' },
    { q: 'What is the difference between federal and state wildfire maps?', a: 'The U.S. Forest Service Wildfire Hazard Potential covers the entire United States using one consistent landscape model. State maps, such as CAL FIRE’s Fire Hazard Severity Zones, may carry legal building-code or disclosure requirements in that state.' },
    { q: 'How do I check wildfire smoke and air quality at my address?', a: 'Use AirNow.gov or open your home in Pantopus, which pulls current air quality from the nearest monitor alongside National Weather Service alerts.' },
  ],
  sources: [
    { publisher: 'U.S. Forest Service', title: 'Wildfire Hazard Potential', url: 'https://www.firelab.org/project/wildfire-hazard-potential', read: READ },
    { publisher: 'U.S. Forest Service', title: 'Wildfire Risk to Communities', url: 'https://wildfirerisk.org/', read: READ },
    { publisher: 'FEMA', title: 'National Risk Index', url: 'https://hazards.fema.gov/nri/', read: READ },
    { publisher: 'U.S. Environmental Protection Agency', title: 'AirNow', url: 'https://www.airnow.gov/', read: READ },
    { publisher: 'National Weather Service', title: 'Weather Alerts and Fire Weather', url: 'https://www.weather.gov/', read: READ },
  ],
  pantopus: {
    title: 'Check wildfire, flood, radon and water for any address',
    text: 'Type an address. Pantopus shows U.S. Forest Service wildfire hazard potential, FEMA ratings and official sources free.',
    href: '/home-safety',
    label: 'How safe is your address?',
  },
  related: [
    { href: '/home-safety', label: 'How safe is your address?' },
    { href: '/guides/how-to-find-your-flood-zone', label: 'How to find your flood zone' },
    { href: '/guides/how-to-check-earthquake-risk-for-an-address', label: 'How to check earthquake risk for an address' },
    { href: '/guides/what-to-check-before-buying-a-house', label: 'What to check before buying a house' },
  ],
};
