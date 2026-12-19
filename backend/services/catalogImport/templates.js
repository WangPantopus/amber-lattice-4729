'use strict';

/**
 * Lane 3, starter lists for a business with nothing to import: 16 local trades, 8 to 14 ordinary items each, with a
 * starting price and length to change before publishing. An item without a price is one people ask a quote for.
 */

const { groupOfCode, codeOf } = require('../businessCatalog/groups');
const { invalid } = require('./errors');

// [category, name, price in dollars or null, minutes or null, description]
const service = (rows) => rows.map(([category, name, price, minutes, description]) => ({ category, name, price, minutes, description, kind: 'service' }));
const goods = (kind, rows) => rows.map(([category, name, price, description, choices]) => ({ category, name, price, minutes: null, description, kind, choices }));
const SIZE = (...options) => [{ name: 'Size', required: true, max_select: 1, options: options.map(([name, extra]) => ({ name, price_delta_cents: extra })) }];
const MILK = { name: 'Milk', required: false, max_select: 1, options: [['Whole', 0], ['Oat', 75], ['Almond', 75], ['Soy', 75]].map(([name, extra]) => ({ name, price_delta_cents: extra })) };

// `match`: words in a business's own categories or name that mean this trade; `group`: the map's group it falls under.
const TEMPLATES = [
  { key: 'bakery', label: 'Bakery', business_type: 'food', match: /baker|pastr|cake|bread|donut|dessert|patisserie/, items: goods('menu_item', [
    ['Breads', 'Sourdough loaf', 9, 'Naturally leavened, baked fresh'],
    ['Breads', 'Baguette', 4.5, 'Crisp crust, soft inside'],
    ['Breads', 'Focaccia', 7.5, 'Olive oil, rosemary and sea salt'],
    ['Pastries', 'Butter croissant', 4.25, 'Flaky, all butter'],
    ['Pastries', 'Almond croissant', 5.25, 'Filled with almond cream'],
    ['Pastries', 'Cinnamon roll', 5, 'With cream cheese icing'],
    ['Pastries', 'Blueberry muffin', 3.75, 'Baked every morning'],
    ['Cookies & bars', 'Chocolate chip cookie', 3, 'Dark chocolate, sea salt'],
    ['Cookies & bars', 'Brownie', 4, 'Fudgy, cut thick'],
    ['Cakes', 'Birthday cake', null, 'Made to order. Tell us the date, flavor and number of guests'],
    ['Cakes', 'Whole pie', 28, 'Seasonal fruit, order a day ahead'],
    ['Catering', 'Pastry platter', null, 'For meetings and events, any size'],
  ]) },
  { key: 'coffee_shop', label: 'Coffee shop', business_type: 'food', match: /coffee|cafe|espresso|tea_house|tea_room|tea_shop/, group: 'coffee', items: goods('menu_item', [
    ['Coffee', 'Drip coffee', 3, 'Fresh all day', SIZE(['12 oz', 0], ['16 oz', 50])],
    ['Coffee', 'Americano', 3.75, 'Espresso and hot water', SIZE(['12 oz', 0], ['16 oz', 50])],
    ['Coffee', 'Latte', 5, 'Espresso and steamed milk', [...SIZE(['12 oz', 0], ['16 oz', 75]), MILK]],
    ['Coffee', 'Cappuccino', 4.75, 'Espresso, steamed milk and foam', [MILK]],
    ['Coffee', 'Mocha', 5.5, 'Espresso, chocolate and milk', [...SIZE(['12 oz', 0], ['16 oz', 75]), MILK]],
    ['Iced', 'Cold brew', 4.75, 'Steeped overnight', SIZE(['12 oz', 0], ['16 oz', 75])],
    ['Iced', 'Iced latte', 5.25, 'Espresso and cold milk over ice', [...SIZE(['12 oz', 0], ['16 oz', 75]), MILK]],
    ['Tea', 'Chai latte', 5, 'Spiced black tea with milk', [MILK]],
    ['Tea', 'Hot tea', 3.5, 'Black, green or herbal'],
    ['Food', 'Breakfast sandwich', 7.5, 'Egg and cheese on an English muffin'],
    ['Food', 'Avocado toast', 8.5, 'On toasted sourdough'],
    ['Food', 'Muffin', 3.75, 'Ask for today’s flavor'],
    ['Beans', 'Bag of house beans', 17, '12 oz, whole bean or ground'],
  ]) },
  { key: 'hair_salon', label: 'Hair salon', business_type: 'salon', match: /hair|salon|stylist|blow_?dry/, items: service([
    ['Cuts', 'Haircut and style', 65, 60, 'Wash, cut and blow-dry'],
    ['Cuts', 'Short haircut', 45, 45, 'Wash, cut and finish'],
    ['Cuts', "Child's haircut", 28, 30, 'Ages 12 and under'],
    ['Cuts', 'Bang trim', 15, 15, 'Between cuts'],
    ['Styling', 'Blowout', 45, 45, 'Wash and blow-dry'],
    ['Styling', 'Special occasion style', 95, 75, 'Weddings, proms and parties'],
    ['Color', 'Root touch-up', 85, 90, 'New growth only'],
    ['Color', 'All-over color', 115, 120, 'One color, roots to ends'],
    ['Color', 'Partial highlights', 130, 120, 'Around the face and the top'],
    ['Color', 'Balayage', null, null, 'Hand-painted color, priced after a consultation'],
    ['Treatments', 'Deep conditioning', 30, 20, 'Add to any cut or color'],
    ['Treatments', 'Keratin smoothing', null, null, 'Priced by length and thickness'],
  ]) },
  { key: 'barber', label: 'Barber shop', business_type: 'salon', match: /barber/, items: service([
    ['Cuts', 'Haircut', 35, 30, 'Clippers or scissors, with a neck shave'],
    ['Cuts', 'Skin fade', 40, 45, 'Blended down to the skin'],
    ['Cuts', 'Buzz cut', 25, 20, 'One guard all over'],
    ['Cuts', "Child's haircut", 25, 30, 'Ages 12 and under'],
    ['Cuts', 'Senior haircut', 28, 30, 'Ages 65 and up'],
    ['Beard', 'Beard trim', 20, 20, 'Shaped and lined up'],
    ['Beard', 'Hot towel shave', 40, 40, 'Straight razor and hot towels'],
    ['Packages', 'Haircut and beard', 50, 50, 'Cut, trim and line-up'],
    ['Extras', 'Line-up', 15, 15, 'Edges only, between cuts'],
    ['Extras', 'Gray blending', 30, 30, 'Natural looking, with any cut'],
  ]) },
  { key: 'nail_salon', label: 'Nail salon', business_type: 'salon', match: /nail|manicur|pedicur/, items: service([
    ['Hands', 'Classic manicure', 28, 30, 'Shape, cuticles and polish'],
    ['Hands', 'Gel manicure', 45, 45, 'Lasts about two weeks'],
    ['Hands', 'Dip powder', 50, 60, 'Strong and long lasting'],
    ['Hands', 'Full set acrylics', 65, 75, 'Any length, one color'],
    ['Hands', 'Acrylic fill', 45, 60, 'Every two to three weeks'],
    ['Feet', 'Classic pedicure', 42, 45, 'Soak, scrub and polish'],
    ['Feet', 'Gel pedicure', 58, 60, 'With gel polish'],
    ['Packages', 'Manicure and pedicure', 65, 75, 'Classic polish on both'],
    ['Extras', 'Gel removal', 15, 20, 'Soaked off gently'],
    ['Extras', 'Nail art', null, null, 'Priced by the design'],
  ]) },
  { key: 'florist', label: 'Florist', business_type: 'retail', match: /flor(ist|al)|flower/, items: [...goods('product', [
    ['Bouquets', 'Hand-tied bouquet', 45, 'Seasonal flowers, wrapped in paper', SIZE(['Standard', 0], ['Full', 2000], ['Grand', 4000])],
    ['Bouquets', 'Dozen roses', 75, 'Pick your color'],
    ['Bouquets', 'Tulip bunch', 18, 'Ten stems, in season'],
    ['Arrangements', 'Vase arrangement', 65, 'Designer’s choice, in a glass vase', SIZE(['Standard', 0], ['Large', 3000])],
    ['Arrangements', 'Table centerpiece', 55, 'Low, for a dinner table'],
    ['Plants', 'Potted orchid', 48, 'In a ceramic pot'],
    ['Plants', 'Succulent planter', 32, 'Easy to keep'],
    ['Gifts', 'Greeting card', 5, 'With your message written in'],
  ]), ...service([
    ['Events', 'Wedding flowers', null, null, 'Bouquets, arches and tables. Tell us your date'],
    ['Events', 'Sympathy flowers', null, null, 'Sprays, wreaths and baskets'],
  ])] },
  { key: 'plumber', label: 'Plumber', business_type: 'home_service', match: /plumb|drain|septic/, items: service([
    ['Visits', 'Service call', 95, 60, 'Diagnosis and the first hour. Parts are extra'],
    ['Repairs', 'Faucet repair or swap', 165, 60, 'Your faucet or ours'],
    ['Repairs', 'Running toilet repair', 145, 60, 'New fill valve and flapper'],
    ['Repairs', 'Garbage disposal install', 225, 90, 'Remove the old one and fit the new'],
    ['Drains', 'Clogged drain', 175, 60, 'Sink, tub or shower'],
    ['Drains', 'Main line clearing', null, null, 'Priced after a look'],
    ['Installs', 'Toilet install', 275, 120, 'Haul-away included'],
    ['Installs', 'Water heater replacement', null, null, 'Tank or tankless'],
    ['Installs', 'Remodel or new lines', null, null, 'Kitchens, baths and additions'],
    ['Emergency', 'After-hours visit', 195, 60, 'Evenings and weekends'],
  ]) },
  { key: 'electrician', label: 'Electrician', business_type: 'home_service', match: /electric/, items: service([
    ['Visits', 'Service call', 110, 60, 'Troubleshooting and the first hour'],
    ['Small jobs', 'Outlet or switch replacement', 125, 45, 'First one; more cost less each'],
    ['Small jobs', 'GFCI outlet install', 145, 45, 'Kitchen, bath, garage or outdoors'],
    ['Small jobs', 'Light fixture install', 165, 60, 'You pick the fixture'],
    ['Small jobs', 'Ceiling fan install', 225, 90, 'On an existing box'],
    ['Small jobs', 'Smart thermostat or doorbell', 145, 60, 'Fitted and set up'],
    ['Projects', 'EV charger install', null, null, 'Priced by panel and distance'],
    ['Projects', 'Panel upgrade', null, null, 'Permit and inspection included'],
    ['Projects', 'Recessed lighting', null, null, 'Priced by the number of lights'],
    ['Projects', 'Whole-home generator', null, null, 'Sizing, install and transfer switch'],
    ['Safety', 'Electrical safety check', 175, 90, 'Panel, outlets and smoke alarms'],
  ]) },
  { key: 'house_cleaning', label: 'House cleaning', business_type: 'home_service', match: /(?:house|home|office|carpet|window|residential|commercial)_?clean|^clean|maid|janitor/, items: service([
    ['Regular', 'Standard clean, small home', 130, 120, 'Up to 2 bedrooms and 1 bath'],
    ['Regular', 'Standard clean, medium home', 175, 180, '3 bedrooms and 2 baths'],
    ['Regular', 'Standard clean, large home', 230, 240, '4 bedrooms or more'],
    ['One time', 'Deep clean', 320, 300, 'Baseboards, inside the microwave, behind the door'],
    ['One time', 'Move-in or move-out clean', 360, 360, 'Empty home, cabinets inside and out'],
    ['One time', 'After-renovation clean', null, null, 'Priced after a look'],
    ['Extras', 'Inside the oven', 40, 30, 'Add to any clean'],
    ['Extras', 'Inside the fridge', 40, 30, 'Add to any clean'],
    ['Extras', 'Interior windows', null, null, 'Priced by the window'],
    ['Business', 'Office cleaning', null, null, 'Weekly or nightly'],
  ]) },
  { key: 'lawn_care', label: 'Lawn and yard care', business_type: 'home_service', match: /lawn|landscap|garden|yard|tree_/, items: service([
    ['Lawn', 'Mow and edge, small yard', 50, 45, 'Up to a quarter acre'],
    ['Lawn', 'Mow and edge, large yard', 80, 75, 'Up to half an acre'],
    ['Lawn', 'Aeration', 130, 60, 'Spring or fall'],
    ['Lawn', 'Overseed and feed', 160, 75, 'Seed and slow-release feed'],
    ['Beds', 'Weeding', 60, 60, 'By the hour, two-hour minimum'],
    ['Beds', 'Mulch', null, null, 'Delivered and spread, priced by the yard'],
    ['Trees & hedges', 'Hedge trimming', 120, 90, 'Haul-away included'],
    ['Trees & hedges', 'Small tree pruning', 180, 120, 'Up to 15 feet'],
    ['Seasonal', 'Leaf cleanup', 150, 120, 'Raked, bagged and hauled'],
    ['Seasonal', 'Gutter cleaning', 145, 90, 'One-story home'],
    ['Projects', 'New lawn or sod', null, null, 'Measured on site'],
    ['Projects', 'Landscape design', null, null, 'Plants, paths and irrigation'],
  ]) },
  { key: 'handyman', label: 'Handyman', business_type: 'home_service', match: /handyman|handy_?person|carpent|home_repair|general_contract/, items: service([
    ['By the hour', 'One hour of repairs', 85, 60, 'Bring your list'],
    ['By the hour', 'Half day', 320, 240, 'Four hours, any mix of jobs'],
    ['Small jobs', 'TV mounting', 130, 60, 'You supply the mount'],
    ['Small jobs', 'Furniture assembly', 95, 60, 'One piece'],
    ['Small jobs', 'Shelves and pictures', 95, 60, 'Hung level, into studs'],
    ['Small jobs', 'Door repair', 120, 60, 'Sticking, squeaking or a new lock'],
    ['Small jobs', 'Drywall patch', 150, 90, 'Patched and ready to paint'],
    ['Small jobs', 'Caulking, tub or sink', 110, 60, 'Old caulk removed'],
    ['Projects', 'Interior painting', null, null, 'Priced by the room'],
    ['Projects', 'Deck or fence repair', null, null, 'Priced after a look'],
  ]) },
  { key: 'auto_detail', label: 'Auto detailing', business_type: 'other', match: /detail|car_?wash|auto_?wash/, group: null, items: service([
    ['Wash', 'Hand wash and dry', 45, 45, 'Wheels and windows included'],
    ['Wash', 'Wash and wax', 95, 90, 'Hand applied'],
    ['Interior', 'Interior refresh', 85, 75, 'Vacuum, wipe-down and glass'],
    ['Interior', 'Deep interior clean', 165, 180, 'Seats and carpets shampooed'],
    ['Interior', 'Pet hair removal', 50, 45, 'Add to any interior'],
    ['Packages', 'Full detail, car', 245, 240, 'Inside and out'],
    ['Packages', 'Full detail, SUV or truck', 295, 300, 'Inside and out'],
    ['Extras', 'Headlight restoration', 80, 60, 'Both lights'],
    ['Extras', 'Engine bay clean', 60, 45, 'Degreased and dressed'],
    ['Protection', 'Ceramic coating', null, null, 'Priced by the size and the paint'],
  ]) },
  { key: 'pet_grooming', label: 'Pet grooming', business_type: 'other', match: /groom|pet_?spa|dog_?wash/, items: service([
    ['Dogs', 'Bath and brush, small dog', 45, 60, 'Up to 25 lb, nails and ears included'],
    ['Dogs', 'Bath and brush, medium dog', 55, 75, '26 to 50 lb'],
    ['Dogs', 'Bath and brush, large dog', 70, 90, 'Over 50 lb'],
    ['Dogs', 'Full groom, small dog', 75, 120, 'Bath, haircut, nails and ears'],
    ['Dogs', 'Full groom, medium dog', 90, 150, 'Bath, haircut, nails and ears'],
    ['Dogs', 'Full groom, large dog', 115, 180, 'Bath, haircut, nails and ears'],
    ['Dogs', "Puppy's first groom", 50, 60, 'Short and gentle, under 6 months'],
    ['Cats', 'Cat bath and brush', 70, 60, 'Quiet room'],
    ['Extras', 'Nail trim', 18, 15, 'Walk-ins welcome'],
    ['Extras', 'De-shedding', 30, 30, 'Add to any bath'],
  ]) },
  { key: 'tutoring', label: 'Tutoring', business_type: 'other', match: /tutor|test_prep|learning_center/, items: service([
    ['One on one', 'Elementary tutoring', 50, 60, 'Reading, writing and math'],
    ['One on one', 'Middle school tutoring', 55, 60, 'Any subject'],
    ['One on one', 'High school math', 65, 60, 'Algebra through calculus'],
    ['One on one', 'High school science', 65, 60, 'Biology, chemistry or physics'],
    ['One on one', 'Essay and writing help', 60, 60, 'School papers and college essays'],
    ['Test prep', 'SAT or ACT session', 85, 90, 'With a practice plan'],
    ['Test prep', 'Practice test and review', 110, 180, 'Timed, then gone over together'],
    ['Languages', 'Language lesson', 55, 60, 'Any level'],
    ['Start here', 'First meeting', 0, 30, 'Free. Goals, schedule and a plan'],
    ['Groups', 'Small group', null, null, 'Two to four students'],
  ]) },
  { key: 'photography', label: 'Photography', business_type: 'other', match: /photo/, items: service([
    ['Portraits', 'Mini session', 150, 30, '10 edited photos'],
    ['Portraits', 'Family session', 325, 60, '30 edited photos, at a park or your home'],
    ['Portraits', 'Senior portraits', 350, 90, 'Two outfits, 30 edited photos'],
    ['Portraits', 'Newborn session', 400, 120, 'At your home'],
    ['Portraits', 'Headshot', 175, 30, '3 edited photos'],
    ['Pets', 'Pet portraits', 175, 45, '15 edited photos'],
    ['Business', 'Product photos', null, null, 'Priced by the number of products'],
    ['Business', 'Real estate photos', 225, 60, 'Up to 25 photos, next day'],
    ['Events', 'Event coverage', 250, 60, 'By the hour, two-hour minimum'],
    ['Events', 'Wedding', null, null, 'Tell us your date and plans'],
  ]) },
  { key: 'massage', label: 'Massage', business_type: 'salon', match: /massage|bodywork/, items: service([
    ['Massage', 'Swedish massage, 60 minutes', 95, 60, 'Light to medium pressure'],
    ['Massage', 'Swedish massage, 90 minutes', 135, 90, 'Light to medium pressure'],
    ['Massage', 'Deep tissue, 60 minutes', 110, 60, 'Slow, firm pressure'],
    ['Massage', 'Deep tissue, 90 minutes', 150, 90, 'Slow, firm pressure'],
    ['Massage', 'Prenatal massage', 105, 60, 'From the second trimester'],
    ['Massage', 'Sports massage', 110, 60, 'Before or after an event'],
    ['Massage', 'Neck and shoulders', 55, 30, 'Where the desk gets you'],
    ['Massage', 'Couples massage', 200, 60, 'Two tables, side by side'],
    ['Extras', 'Hot stones', 20, 15, 'Add to any massage'],
    ['Extras', 'Aromatherapy', 12, 5, 'Add to any massage'],
  ]) },
];

const summaryOf = (template) => ({
  key: template.key, label: template.label, business_type: template.business_type, item_count: template.items.length,
  sample_items: template.items.slice(0, 4).map((item) => item.name),
});

/** { recommended, all }: the trades this business says it is (its categories first, then its name), then every list. */
function listTemplates({ categories = [], name = '' } = {}) {
  const codes = (Array.isArray(categories) ? categories : []).map(codeOf).filter(Boolean);
  const matches = (code) => TEMPLATES.filter((template) => template.match.test(code)
    || (template.group && groupOfCode(code) === template.group));
  const picked = [...new Set([...codes.flatMap(matches), ...matches(codeOf(name))])].slice(0, 3);
  return { recommended: picked.map(summaryOf), all: TEMPLATES.map(summaryOf) };
}

/** A list's items as raw lines for normalize.buildJob. Throws VALIDATION for a key that isn't one. */
function templateLines(key) {
  const template = TEMPLATES.find((t) => t.key === key);
  if (!template) throw invalid('template_key', "That starter list isn't one of ours.");
  return {
    label: template.label,
    lines: template.items.map((item) => ({
      name: item.name, category: item.category, description: item.description, kind: item.kind,
      price_cents: item.price === null ? null : Math.round(item.price * 100), price_max_cents: null, price_unit: null,
      duration_minutes: item.minutes, modifiers: item.choices || [], image_url: null,
    })),
  };
}

module.exports = { listTemplates, templateLines };
