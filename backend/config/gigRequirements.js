// What a job can include, by category (docs/product/deal-agent/02-pilot-contract.md, section 3). The poster taps what they
// need, every helper answers the same rows, and only these rows can ever say that something is included: free text can't.
//
//   key     never changes once released: it is stored on tasks and bids
//   kind    supply (someone brings it), work, or fee (a cost that is part of the price)
//   label   the row, as the poster and the helper read it
//   short   one or two words for a list: "Haul-away + disposal"
//   noun    inside a sentence: "Includes haul-away", "No haul-away"
//   bring   supply only: "Brings {a rake and bags}"
//   owner   supply only: the row when the poster has it themself
//   says    words in a task's text that pick the row before anyone taps
//   core    this is the job itself, so a list leaves it out while there is more to say
//   with    without that row this one can't be: said once when both are left out
const supply = (key, label, short, bring, owner, says) => ({ key, kind: 'supply', label, short, noun: short.toLowerCase(), bring, owner, says });
const work = (key, label, short, noun, says) => ({ key, kind: 'work', label, short, noun, says });
const fee = (key, label, short, noun, says) => ({ key, kind: 'fee', label, short, noun, says });

// "Take all the bags away", "take away the old faucet", "cart it to the dump". Only things that are carried off stand between the two words, so
// "take care of the plants while I'm away" isn't one of them.
const THING = String.raw`(?:it|them|this|that|those|these|the|all|any|every|of|my|our|your|full|filled|bagged|yard|garden|leaf|old [\w-]+|everything|stuff|rest|mess|bags?|leaves|branches|brush|clippings|trimmings|cuttings|debris|waste|trash|junk|rubble|piles?|packaging|boxes|dirt|sod|fixture|one|unit|parts)`;
const CARRIED = String.raw`\b(?:take|taking|cart|carting|carry|carrying|haul|hauling)\b(?: ${THING}){1,7} (?:away|with you|to the (?:dump|landfill|transfer station))\b|\b(?:take|taking|cart|carting|carry|carrying) away\b|\bget rid of(?: ${THING}){0,4} (?:bags|debris|clippings|branches|packaging|old [\w-]+)\b`;
const away = (more) => new RegExp(`\\bhaul|${CARRIED}|${more}`, 'i');

const CLEANUP = work('cleanup', 'Clean up when the work is done', 'Cleanup', 'cleanup', /\bclean(?:ed|s|ing)?[ -]?up (?:after|afterwards)\b/i);
const trade = (materials) => [
  fee('trade_materials', `Include ${materials}`, 'Materials', 'materials', /\b(?:materials|parts|supplies)\b/i),
  work('trade_haul', 'Haul away what comes out', 'Haul-away', 'haul-away', away(String.raw`\bdebris\b|\bremove the old\b`)),
  fee('trade_permit', 'Include the permit, if one is needed', 'Permit', 'the permit', /\bpermit/i),
  CLEANUP,
  work('trade_warranty', 'Give a written warranty', 'Warranty', 'a warranty', /\bwarranty|\bguarantee/i),
];
const ERRANDS = [
  supply('car', 'Use the helper’s own car', 'Own car', 'their own car', 'I have a car they can use', /\b(?:car|drive|vehicle)\b/i),
  work('receipt', 'Send a photo of the receipt', 'Receipt', 'the receipt', /\breceipt\b/i),
  work('door_photo', 'Send a photo when it’s delivered', 'Delivery photo', 'a delivery photo', /\bphoto\b/i),
  work('carry_in', 'Carry it inside', 'Carrying in', 'carrying it in', /\b(?:inside|upstairs|carry)\b/i),
];

const REQUIREMENTS = {
  Gardening: [
    supply('yard_tools', 'Bring a rake and bags', 'Rake and bags', 'a rake and bags', 'I have a rake and bags', /\brake|\bbags?\b/i),
    { ...work('yard_collect', 'Collect and bag leaves', 'Bagging', 'bagging', /\b(?:leaf|leaves)\b/i), core: true },
    work('yard_haul', 'Haul away all bags', 'Haul-away', 'haul-away', away(String.raw`\bremoval\b`)),
    { ...fee('yard_dump', 'Include disposal fees', 'Disposal', 'disposal', /\bdisposal|\bdump\b/i), with: 'yard_haul' },
    supply('yard_mower', 'Bring a mower', 'Mower', 'a mower', 'I have a mower', /\bmow/i),
    work('yard_trim', 'Trim bushes and low branches', 'Trimming', 'trimming', /\btrim|\bprun|\bhedge/i),
    work('yard_blow', 'Clear paths and driveway', 'Paths', 'clearing the paths', /\bdriveway|\bpaths?\b|\bwalkway/i),
  ],
  Cleaning: [
    supply('clean_supplies', 'Bring cleaning supplies', 'Cleaning supplies', 'cleaning supplies', 'I have cleaning supplies', /\bsupplies|\bproducts\b/i),
    supply('clean_vacuum', 'Bring a vacuum', 'Vacuum', 'a vacuum', 'I have a vacuum', /\bvacuum/i),
    work('clean_kitchen', 'Clean the kitchen', 'Kitchen', 'the kitchen', /\bkitchen/i),
    work('clean_bath', 'Clean the bathrooms', 'Bathrooms', 'the bathrooms', /\bbathrooms?\b/i),
    work('clean_floors', 'Vacuum and mop floors', 'Floors', 'the floors', /\bfloors?\b|\bmop/i),
    work('clean_oven', 'Clean inside the oven and fridge', 'Oven and fridge', 'the oven and fridge', /\boven|\bfridge|\brefrigerator/i),
    work('clean_windows', 'Clean inside windows', 'Windows', 'the windows', /\bwindows?\b/i),
  ],
  Handyman: [
    supply('fix_tools', 'Bring tools', 'Tools', 'tools', 'I have the tools', /\btools?\b/i),
    fee('fix_parts', 'Include screws, anchors and small parts', 'Small parts', 'small parts', /\bparts|\banchors?|\bscrews?/i),
    supply('fix_ladder', 'Bring a ladder', 'Ladder', 'a ladder', 'I have a ladder', /\bladder|\bceiling|\bgutter/i),
    work('fix_patch', 'Patch old holes', 'Patching', 'patching', /\bpatch|\bholes?\b/i),
    work('fix_haul', 'Take away the old item or packaging', 'Haul-away', 'haul-away', away(String.raw`\bpackaging|\bold (?:one|item)\b`)),
    CLEANUP,
  ],
  Moving: [
    supply('move_truck', 'Bring a truck or van', 'Truck', 'a truck', 'I have a truck', /\btruck|\bvan\b/i),
    supply('move_dolly', 'Bring a dolly and straps', 'Dolly and straps', 'a dolly and straps', 'I have a dolly and straps', /\bdolly|\bstraps?\b/i),
    supply('move_blankets', 'Bring blankets to protect furniture', 'Blankets', 'blankets', 'I have blankets', /\bblankets?|\bprotect/i),
    { ...work('move_load', 'Load and unload', 'Loading', 'loading', /\bload/i), core: true },
    work('move_stairs', 'Carry up or down stairs', 'Stairs', 'the stairs', /\bstairs?\b|\bfloor walk-?up/i),
    work('move_assemble', 'Take apart and put together furniture', 'Assembly', 'assembly', /\bassembl|\btake apart/i),
    fee('move_fuel', 'Include fuel and tolls', 'Fuel', 'fuel', /\bfuel|\bgas\b|\btolls?\b/i),
  ],
  'Pet Care': [
    supply('pet_leash', 'Bring a leash and bags', 'Leash and bags', 'a leash and bags', 'I have a leash and bags', /\bleash/i),
    work('pet_walk', 'Walk outside', 'Walk', 'the walk', /\bwalk/i),
    work('pet_feed', 'Feed and fresh water', 'Feeding', 'feeding', /\bfeed|\bfood|\bwater\b/i),
    work('pet_clean', 'Clean the litter box or the yard', 'Litter and yard', 'litter and yard cleanup', /\blitter|\bpoop/i),
    work('pet_photo', 'Send a photo update', 'Photo update', 'a photo update', /\bphoto|\bupdate/i),
  ],
  'Child Care': [
    work('kid_meal', 'Make a snack or a meal', 'Meal', 'a meal', /\bsnack|\bmeal|\bdinner|\blunch/i),
    work('kid_homework', 'Help with homework', 'Homework', 'homework help', /\bhomework/i),
    work('kid_bed', 'Bedtime', 'Bedtime', 'bedtime', /\bbedtime|\bto bed\b/i),
    work('kid_tidy', 'Tidy up after the kids', 'Tidying', 'tidying up', /\btidy|\bclean up\b/i),
    supply('kid_games', 'Bring games or crafts', 'Games', 'games or crafts', 'We have games and crafts', /\bgames?|\bcrafts?\b/i),
  ],
  Tutoring: [
    supply('tutor_materials', 'Bring practice materials', 'Materials', 'practice materials', 'We have the materials', /\bmaterials|\bworksheets?/i),
    work('tutor_plan', 'Plan the session ahead', 'Session plan', 'a session plan', /\bplan\b|\bprepare/i),
    work('tutor_notes', 'Send notes afterwards', 'Notes', 'notes afterwards', /\bnotes|\bsummary|\bfeedback/i),
  ],
  'Tech Support': [
    supply('tech_tools', 'Bring tools and cables', 'Tools and cables', 'tools and cables', 'I have the tools and cables', /\bcables?|\btools?\b/i),
    work('tech_setup', 'Set it up and test it', 'Setup', 'setup', /\bset ?up|\binstall/i),
    work('tech_backup', 'Back up what’s on it first', 'Backup', 'a backup', /\bback ?up/i),
    work('tech_show', 'Show how it works', 'Walkthrough', 'a walkthrough', /\bshow me|\bteach|\bexplain/i),
  ],
  'Event Help': [
    work('event_setup', 'Set up before', 'Setup', 'setup', /\bset ?up/i),
    work('event_serve', 'Serve food and drinks', 'Serving', 'serving', /\bserv/i),
    work('event_wash', 'Wash dishes', 'Dishes', 'the dishes', /\bdish/i),
    work('event_takedown', 'Take down and clean up after', 'Takedown', 'takedown', /\btake ?down|\bclean ?up/i),
    work('event_trash', 'Take the trash out', 'Trash', 'the trash', /\btrash|\bgarbage/i),
  ],
  Cooking: [
    fee('cook_groceries', 'Include the groceries', 'Groceries', 'the groceries', /\bgrocer|\bingredients/i),
    work('cook_shop', 'Do the shopping', 'Shopping', 'the shopping', /\bshop/i),
    work('cook_serve', 'Serve the meal', 'Serving', 'serving', /\bserv/i),
    work('cook_clean', 'Clean the kitchen after', 'Kitchen cleanup', 'kitchen cleanup', /\bclean/i),
    supply('cook_gear', 'Bring special equipment', 'Equipment', 'special equipment', 'I have the equipment', /\bequipment|\bgrill|\bsmoker/i),
  ],
  Photography: [
    supply('photo_gear', 'Bring camera and lights', 'Camera and lights', 'a camera and lights', 'I have a camera and lights', /\blight(?:s|ing)\b|\bcamera/i),
    work('photo_edit', 'Edit the photos', 'Editing', 'editing', /\bedit|\bretouch/i),
    work('photo_files', 'Give all the files', 'All files', 'all the files', /\braw\b|\ball (?:the )?(?:files|photos)/i),
    work('photo_print', 'Give the right to print and share', 'Print rights', 'print rights', /\bprint|\bshare/i),
  ],
  Delivery: ERRANDS,
  Errands: ERRANDS,
  'Grocery Pickup': [...ERRANDS, work('swap_ok', 'Ask before swapping an item', 'Asks about swaps', 'asking about swaps', /\bsubstitut|\bswap|\breplace/i)],
  Plumbing: trade('parts and fittings'),
  Electrical: trade('wire and fittings'),
  HVAC: trade('parts and filters'),
  Roofing: trade('shingles and materials'),
  'General Contractor': trade('materials'),
  Flooring: trade('flooring and materials'),
  'Painting Pro': [
    fee('paint_paint', 'Include paint', 'Paint', 'paint', /\bpaint (?:included|provided)|\binclud\w* paint/i),
    work('paint_prep', 'Fill, sand and prime', 'Prep', 'prep', /\bprep|\bsand|\bprime/i),
    work('paint_move', 'Move and cover furniture', 'Moving furniture', 'moving furniture', /\bfurniture|\bcover/i),
    work('paint_coats', 'Two coats', 'Two coats', 'two coats', /\b(?:two|2) coats?/i),
    CLEANUP,
  ],
  'Landscaping Pro': [
    fee('land_plants', 'Include plants and materials', 'Plants and materials', 'plants and materials', /\bplants?|\bmaterials|\bmulch/i),
    work('land_haul', 'Haul away debris', 'Haul-away', 'haul-away', away(String.raw`\bdebris`)),
    { ...fee('land_dump', 'Include disposal fees', 'Disposal', 'disposal', /\bdisposal|\bdump/i), with: 'land_haul' },
    supply('land_machines', 'Bring machines', 'Machines', 'machines', 'I have the machines', /\bexcavator|\bmachin/i),
    CLEANUP,
  ],
  'Home Inspector': [
    work('inspect_report', 'Give a written report with photos', 'Written report', 'a written report', /\breport/i),
    work('inspect_roof', 'Check the roof and attic', 'Roof and attic', 'the roof and attic', /\broof|\battic/i),
    work('inspect_walk', 'Walk through the results together', 'Walkthrough', 'a walkthrough', /\bwalk ?through|\bexplain/i),
  ],
};

// What a helper can charge for beside the work, as a named part of the total. Not a list of prices: the helper names those.
// `cost`: money that goes out again (bags, a rental), so it is no pay for an hour's work.
const extra = (key, label, unit, max, cost = false) => ({ key, label, unit, max_quantity: max, cost });
const MATERIALS = extra('materials', 'Materials', null, 1, true);
const FUEL = extra('fuel', 'Fuel and tolls', null, 1, true);
const EXTRAS = {
  Gardening: [extra('extra_bags', 'Extra bags', 'bag', 40, true), extra('dump_run', 'Second dump run', 'run', 4, true), MATERIALS],
  Cleaning: [extra('extra_room', 'Extra room', 'room', 10), extra('inside_oven', 'Inside the oven', null, 1)],
  Moving: [extra('extra_helper', 'Second helper', 'person', 4, true), extra('truck_rental', 'Truck rental', null, 1, true), FUEL],
  Handyman: [MATERIALS, extra('store_run', 'Trip to the store', 'trip', 4)],
  Delivery: [FUEL], Errands: [FUEL], 'Grocery Pickup': [FUEL],
  'Event Help': [extra('extra_hour', 'Extra hour', 'hour', 8)], 'Child Care': [extra('extra_hour', 'Extra hour', 'hour', 8)],
  'Pet Care': [extra('extra_pet', 'Extra pet', 'pet', 6)],
};
const TRADE_EXTRAS = [MATERIALS];

const MAX_REQUIREMENTS = 6;
const own = (table, category) => (Object.prototype.hasOwnProperty.call(table, category) ? table[category] : null);
const requirementsFor = (category) => own(REQUIREMENTS, category) || [];
const extrasFor = (category) => own(EXTRAS, category) || (requirementsFor(category).length ? TRADE_EXTRAS : []);

module.exports = { MAX_REQUIREMENTS, REQUIREMENTS, requirementsFor, extrasFor };
