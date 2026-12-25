'use strict';

/**
 * What somebody avoids, against what a menu says (docs/product/autopilot-v2/14-ordering-contract.md, sections 2 and 4.3).
 *
 * It only ever leaves a dish out because the dish mentions the thing, or something of its family: "shellfish" leaves out crab
 * cakes, and paella. It never makes a dish safe, and nothing may say so: a menu doesn't list everything. When in doubt it leaves out.
 *
 * The families follow the published lists of Food Allergy Research & Education (foodallergy.org, "Common allergens": the names, and
 * the dishes each is found in) and the Celiac Disease Foundation (celiac.org, "Sources of gluten"), read December 24, 2026, with the
 * dishes of American menus that are made with them.
 */

// Two words are written "hot_dog": found as "hot dog", "hot-dog" and "hotdog".
const CRUSTACEANS = 'shrimp prawn crab krab lobster crawfish crayfish crawdad langoustine langouste scampi krill';
const MOLLUSKS = 'clam oyster mussel scallop calamari squid octopus snail escargot abalone cockle whelk conch cuttlefish geoduck quahog';
const FISH = 'salmon tuna halibut trout tilapia anchovy sardine lox ahi mahi cod mackerel bass snapper herring haddock swordfish pollock perch eel unagi branzino yellowtail hamachi sole '
  + 'flounder grouper hake pike scrod monkfish sturgeon whitefish catfish';
// Whatever swims goes into these.
const FROM_THE_SEA = 'seafood fish shellfish sushi maki nigiri sashimi chirashi omakase poke ceviche surimi paella bouillabaisse cioppino chowder frutti laksa tom_yum kimchi surf fishermans';
const SHELLFISH_DISHES = `${FROM_THE_SEA} bisque gumbo jambalaya etouffee poboy fra_diavolo vongole shumai siu_mai har_gow dim_sum rangoon california_roll pad_thai xo_sauce tempura`;
const FISH_DISHES = `${FROM_THE_SEA} caviar roe tobiko ikura bonito dashi takoyaki okonomiyaki furikake miso_soup caesar worcestershire puttanesca nicoise tapenade caponata bagna_cauda remoulade gefilte `
  + 'kedgeree pad_thai banh_mi nuoc california_roll';
const TREE_NUTS = 'almond walnut pecan cashew pistachio hazelnut filbert macadamia pine_nut pinenut pignoli brazil_nut chestnut';
const NUT_DISHES = 'nut nutty praline pralin nutella gianduja marzipan frangipane amaretto amaretti pesto baklava nougat torrone turron trail granola muesli mortadella romesco dukkah korma waldorf '
  + 'linzer biscotti macaron macaroon financier massaman mole energy_bar';
const BAKED = 'cake cupcake cookie muffin brownie croissant pastry pancake waffle crepe donut doughnut scone brioche danish french_toast eclair cheesecake tiramisu churro';
const CHEESES = 'cheese cheesy mozzarella cheddar parmesan parmigiana parm feta ricotta brie gouda paneer queso quesadilla swiss provolone burrata mascarpone havarti gruyere manchego asiago pecorino '
  + 'romano halloumi gorgonzola roquefort bleu cotija colby monterey muenster camembert stracciatella pepper_jack pimento cacio mac pizza lasagna caesar alfredo carbonara nacho gratin calzone stromboli '
  + 'pesto risotto reuben philly fondue quiche relleno enchilada ravioli caprese croque';

const FAMILIES = [
  { called: 'shellfish seafood crustacean mollusk mollusc', has: `${CRUSTACEANS} ${MOLLUSKS} ${SHELLFISH_DISHES}` },
  // Somebody who names one of them: the dishes any of them may be in.
  { called: `${CRUSTACEANS} ${MOLLUSKS}`, has: SHELLFISH_DISHES },
  { called: 'squid calamari', has: 'squid calamari' },
  { called: 'fish seafood', has: `${FISH} ${FISH_DISHES}` },
  { called: FISH, has: FISH_DISHES },
  { called: 'nut tree_nut', has: `${TREE_NUTS} ${NUT_DISHES} peanut pb satay pad_thai kung_pao gado_gado dan_dan` },
  { called: TREE_NUTS, has: NUT_DISHES },
  { called: 'peanut groundnut', has: 'nut groundnut satay trail pb pad_thai kung_pao mole gado_gado massaman dan_dan granola muesli nougat marzipan chili chilli egg_roll enchilada praline snickers reese' },
  { called: 'dairy lactose milk', has: `${CHEESES} ${BAKED} milkshake buttermilk cream creamy creme crema butter buttery yogurt yoghurt latte cappuccino macchiato cortado mocha frappuccino frappe affogato `
    + 'flat_white breve labneh tzatziki raita lassi kefir custard ganache gelato ranch whey casein ghee cannoli half_half sherbet shake pudding flan panna_cotta tres_leches chocolate caramel toffee '
    + 'fudge nougat margarine mashed souffle stroganoff korma tikka_masala vodka_sauce bechamel mornay bisque chowder biscuit' },
  { called: 'cheese', has: CHEESES },
  { called: 'gluten wheat bread flour celiac coeliac', has: `${BAKED} mac bun bagel toast pasta noodle sandwich sando burger pizza ramen udon soba yakisoba cereal barley rye oat oatmeal malt spelt farro farina `
    + 'semolina bulgur freekeh kamut durum graham granola muesli seitan cracker pretzel dumpling pita pie biscuit panini couscous orzo ziti spaghetti macaroni lasagna ravioli tortellini cannelloni manicotti '
    + 'gnocchi penne rigatoni linguine fettuccine tagliatelle pappardelle bucatini fusilli rotini farfalle orecchiette cavatappi spaetzle angel_hair carbonara bolognese alfredo tart baguette ciabatta '
    + 'focaccia wrap gyoza wonton shumai siu_mai dim_sum bao banh_mi strudel streusel crumble cobbler beer ale ipa lager stout sourdough naan roll burrito quesadilla enchilada calzone stromboli sub hoagie '
    + 'melt reuben blt club slider flatbread empanada pierogi shortbread tortilla crouton caesar stuffing gravy roux gumbo bisque chowder breaded battered crumb panko tempura katsu tonkatsu schnitzel '
    + 'milanese parmigiana parm fried nugget fritter hush_puppy croquette arancini meatball meatloaf wellington stroganoff potsticker chow_mein lo_mein teriyaki shoyu hoisin soy_sauce surimi '
    + 'california_roll corn_dog hot_dog gyro matzo matzah challah tabbouleh phyllo filo baklava cannoli licorice fish_chips' },
  { called: 'meat', has: 'beef pork chicken turkey ham bacon sausage lamb steak burger pepperoni salami prosciutto duck chorizo carnitas brisket pastrami veal ribs wings gyro carne asada bolognese pancetta blt '
    + 'bratwurst wurst kielbasa andouille goat bison venison elk jerky hot_dog corn_dog pulled barbacoa birria al_pastor adobada tinga lechon shawarma souvlaki kebab kabob sparerib oxtail tripe tongue liver '
    + 'foie poultry hen quail rabbit nugget philly reuben cuban club slider sloppy_joe cordon_bleu wellington stroganoff schnitzel katsu tonkatsu tonkotsu milanese carbonara amatriciana cassoulet jambalaya '
    + 'gumbo paella pho ramen lardon speck guanciale mortadella soppressata capicola nduja bologna bulgogi galbi rendang char_siu charcuterie chicharron meatball meatloaf lasagna lard gelatin' },
  { called: 'red_meat', has: 'beef burger steak brisket meatball meatloaf pastrami carne asada bolognese lamb veal goat bison venison elk pork ham bacon sausage ribs barbacoa birria gyro hot_dog philly reuben slider '
    + 'bulgogi galbi stroganoff wellington rendang oxtail sirloin ribeye' },
  { called: 'beef', has: 'burger steak brisket meatball meatloaf pastrami carne asada bolognese barbacoa birria hot_dog philly reuben slider sloppy_joe bulgogi galbi stroganoff wellington rendang bourguignon '
    + 'short_rib oxtail french_dip sirloin ribeye filet_mignon carpaccio pot_roast corned_beef gyro pho lasagna chili jerky' },
  { called: 'pork', has: 'ham bacon sausage pepperoni salami prosciutto chorizo carnitas pancetta ribs blt bratwurst wurst kielbasa andouille al_pastor hot_dog corn_dog sparerib pulled lechon cuban club '
    + 'carbonara amatriciana cassoulet jambalaya gumbo lardon speck guanciale mortadella soppressata capicola nduja bologna tonkatsu tonkotsu char_siu chicharron pozole tamale ramen shumai siu_mai dim_sum '
    + 'potsticker gyoza dumpling wonton bao banh_mi charcuterie schnitzel meatball meatloaf lasagna spam lard' },
  { called: 'chicken poultry', has: 'chicken poultry wings nugget tenders tikka_masala tinga coq cordon_bleu jambalaya gumbo paella' },
  { called: 'egg', has: `${BAKED} huevos hollandaise bearnaise omelet omelette frittata quiche mayo mayonnaise aioli remoulade meringue pavlova benedict eggnog custard mousse souffle flan brulee caesar ranch tartar `
    + 'coleslaw slaw deviled potato_salad tuna_salad chicken_salad nicoise cobb carbonara pasta ravioli gnocchi tagliatelle noodle ramen pad_thai fried_rice bibimbap okonomiyaki lo_mein chow_mein schnitzel '
    + 'katsu tempura meatball meatloaf shakshuka chilaquiles challah macaron macaroon madeleine popover ice_cream gelato marshmallow nougat marzipan surimi croque monte_cristo' },
  { called: 'soy soya', has: 'tofu edamame miso tempeh tamari teriyaki soybean soymilk natto okara shoyu hoisin ponzu gochujang bean_curd yuba kung_pao stir_fry fried_rice lo_mein chow_mein sushi ramen '
    + 'yakisoba pad_thai bulgogi bibimbap tvp impossible beyond' },
  { called: 'sesame', has: 'tahini tahina hummus houmous halva halvah benne gomasio baba_ghanoush ganoush falafel everything_bagel bagel bun burger breadstick shawarma sushi poke bibimbap bulgogi zaatar furikake '
    + 'dukkah simit muesli' },
  { called: 'mustard', has: 'dijon vinaigrette deviled remoulade reuben hot_dog corned_beef pastrami piccalilli' },
  { called: 'celery', has: 'celeriac mirepoix bloody_mary gumbo jambalaya waldorf stuffing tuna_salad chicken_salad' },
  { called: 'corn maize', has: 'tortilla taco polenta grits popcorn hominy pozole tamale nacho masa elote arepa pupusa hush_puppy' },
  { called: 'onion', has: 'shallot leek scallion chive' },
  { called: 'garlic', has: 'aioli' },
  { called: 'tomato', has: 'marinara salsa ketchup pomodoro pizza bolognese bruschetta caprese gazpacho arrabbiata pico' },
  { called: 'coconut', has: 'macaroon laksa tom_kha colada' },
  { called: 'alcohol', has: 'wine beer cider cocktail whiskey whisky bourbon vodka rum tequila sangria mimosa margarita sake martini mojito spritz prosecco champagne gin liqueur ale lager stout ipa soju brandy '
    + 'cognac amaretto aperol campari negroni kahlua sherry marsala bourguignon coq tiramisu irish_coffee' },
];
// A way of eating is what it leaves out. A dish whose own name says that it is one may be called what it replaces ("Vegan burger"):
// its name isn't held against it then, and everything else that is said of it is.
const DIETS = {
  vegan: { avoids: ['meat', 'fish', 'shellfish', 'milk', 'eggs', 'honey'], says: ['vegan', 'plantbased'] },
  plantbased: { avoids: ['meat', 'fish', 'shellfish', 'milk', 'eggs', 'honey'], says: ['vegan', 'plantbased'] },
  vegetarian: { avoids: ['meat', 'fish', 'shellfish'], says: ['vegan', 'plantbased', 'vegetarian', 'veggie'] },
  pescatarian: { avoids: ['meat'], says: ['vegan', 'plantbased', 'vegetarian', 'veggie'] },
  halal: { avoids: ['pork', 'alcohol'], says: [] },
  kosher: { avoids: ['pork', 'shellfish'], says: [] },
};
// Said around it: "nut allergy", "I'm allergic to nuts", "dairy free", "lactose intolerant", "cow's milk", "I don't like onions".
const FILLERS = new Set(('allergy allergies allergic to no non free any anything with all products product the a an please without from intolerant intolerance sensitive sensitivity cow cows s avoid avoiding not eat eating '
  + 'i m im am is are my have has got don t dont can cant do does really very severe severely serious mild anaphylactic contains containing nothing never like hate dislike').split(' '));
// Says nothing by itself: "hot sauce" is not every sauce.
const GENERIC = new Set('sauce oil seed powder food juice salad soup spice'.split(' '));
// Short names that are also the start or the end of other words: "donut", "eggplant", "hamburger", "milkshake", "guacamole", "Romanesco".
const WHOLE = new Set(('nut egg ham rum cod bun rye ahi lox pie soy tart trail wrap malt milk ribs bass roe eel sub roll gin ale ipa sake blt goat swiss stout pb mac maki sole hake pike surf mole club melt oat hen elk pho '
  + 'lard spam chive leek mousse shake tongue liver frutti cuban beyond bleu parm pico romano corn speck bologna impossible tartar coq filo snail breve crumb nuoc').split(' '));

const wordsIn = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** A word and what it may be the plural of: "cookies" → cookies, cookie, cooky, cooki. */
function forms(word) {
  const out = new Set([word]);
  if (word.length > 3 && /s$/.test(word) && !/ss$/.test(word)) out.add(word.slice(0, -1));
  if (word.length > 4 && /es$/.test(word)) out.add(word.slice(0, -2));
  if (word.length > 4 && /ies$/.test(word)) out.add(`${word.slice(0, -3)}y`);
  return [...out];
}
const joined = (name) => name.replace(/_/g, '');
const inRow = (some) => ` ${some.join(' ')} `;

/**
 * A menu's texts, to look in: `exact` has every word, and every two that stand together as one ("shell-fish" is "shellfish");
 * `parts` the words alone, of which a name may be the start or the end ("cheeseburger", "catfish"); `lines` the texts as they are.
 */
function textOf(texts) {
  const lines = texts.filter(Boolean).map(wordsIn);
  const words = [...new Set(lines.flat())].flatMap(forms);
  const pairs = lines.flatMap((line) => line.slice(1).flatMap((word, i) => forms(line[i] + word)));
  return { exact: inRow([...words, ...pairs]), parts: inRow(words), lines: lines.map((line) => inRow(line)) };
}

/** Looks for these names in such a text: () => boolean. */
function finder(names) {
  const all = [...new Set(names.flatMap((name) => forms(joined(name))))];
  const within = names.filter((name) => !name.includes('_')).flatMap((name) => (forms(name).some((one) => WHOLE.has(one)) ? [] : forms(name))).filter((one) => one.length > 3);
  const whole = new RegExp(` (?:${all.join('|')}) `);
  const part = within.length ? new RegExp(` (?:${within.join('|')})|(?:${within.join('|')}) `) : null;
  return ({ exact, parts }) => whole.test(exact) || Boolean(part?.test(parts));
}

const KINDS = FAMILIES.map(({ called, has }) => ({ called: new Set(called.split(' ').flatMap((name) => forms(joined(name)))), found: finder(`${called} ${has}`.split(' ')) }));
const familiesOf = (words) => { const mine = forms(words.join('')); return KINDS.filter(({ called }) => mine.some((one) => called.has(one))); };

/** One thing somebody avoids, as they typed it: { name, found(text) }, or null when it says nothing. */
function thingOf(typed) {
  // "glutenfree"
  const said = wordsIn(typed).map((word) => (word.length > 7 ? word.replace(/free$/, '') : word));
  const words = said.filter((word) => !FILLERS.has(word));
  if (!words.length) return null;
  const name = words.join(' ');
  // Words without spaces between them can only be found inside the text.
  if (/[^\u0000-\u024f]/.test(name)) return { name, found: ({ lines }) => lines.some((line) => line.includes(name)) };
  const last = words[words.length - 1];
  const families = familiesOf(words);
  // Not one thing by itself ("goat cheese"): what its words are, and the last of them, which says what it is.
  const kinds = families.length || words.length === 1 ? families : words.flatMap((word) => familiesOf([word]));
  const own = words.length === 1 || !(families.length || forms(last).some((one) => GENERIC.has(one))) ? finder([last]) : null;
  const row = inRow(words);
  return { name, found: (text) => kinds.some(({ found }) => found(text)) || Boolean(own?.(text)) || text.lines.some((line) => line.includes(row)) };
}

/** "fish", "fish or nuts", "fish, nuts or milk". */
const orList = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]);

/**
 * What somebody avoids, ready to hold against many menus: { mentions(name, rest), named }, or null when they named nothing.
 * `named`: their own words for it, for a sentence ("fish or nuts").
 */
function avoiding(avoid) {
  // "Nuts and dairy" is two things.
  const typed = (avoid || []).flatMap((one) => String(one || '').split(/[,;/&+]|\band\b|\bor\b/i));
  const diets = [];
  const things = typed.flatMap((one) => {
    const diet = DIETS[wordsIn(one).filter((word) => !FILLERS.has(word)).join('')];
    if (diet) diets.push(diet);
    return diet ? diet.avoids : [one];
  }).map(thingOf).filter(Boolean);
  if (!things.length) return null;
  const names = [...new Set(things.map(({ name }) => name))];
  // Only when a way of eating is all they said: next to an allergy, "vegan" on a menu says nothing about nuts.
  const fine = diets.length === typed.filter((one) => wordsIn(one).length).length && diets.every(({ says }) => says.length) ? diets : [];
  const saysSo = ({ exact, lines }) => fine.length > 0 && fine.every(({ says }) => says.some((word) => exact.includes(` ${word} `)))
    && !lines.some((line) => / (?:not|non|isn t|or|option|optional|available) /.test(line));
  return {
    named: orList(names.length > 6 ? [...names.slice(0, 5), 'the other things you avoid'] : names),
    /** `name`: the dish's own; `rest`: everything else the menu says of it. */
    mentions(name, rest = []) {
      const text = textOf(saysSo(textOf([name])) ? rest : [name, ...rest]);
      return things.some(({ found }) => found(text));
    },
  };
}

module.exports = { avoiding };
