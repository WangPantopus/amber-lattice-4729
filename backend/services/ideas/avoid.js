'use strict';

/**
 * What somebody avoids, against what a menu says (docs/product/autopilot-v2/14-ordering-contract.md, sections 2 and 4.3).
 *
 * It only ever leaves a dish out because the dish mentions the thing, or something of its family: "shellfish" leaves out crab
 * cakes. It never makes a dish safe, and nothing may say so: a menu doesn't list everything. When in doubt it leaves out.
 */

// What people call a family, and what its members are called on menus ("hot_dog": two words).
const FAMILIES = [
  { called: 'shellfish seafood crustacean mollusk', has: 'shrimp prawn crab lobster clam oyster mussel scallop crawfish crayfish calamari squid octopus langoustine ceviche cioppino bisque gumbo scampi chowder' },
  { called: 'shrimp prawn', has: 'scampi' },
  { called: 'fish seafood', has: 'salmon tuna halibut trout tilapia anchovy sardine lox poke ahi mahi cod sashimi nigiri ceviche caviar mackerel bass snapper herring haddock swordfish pollock perch eel unagi roe branzino yellowtail hamachi chowder' },
  { called: 'nut tree_nut', has: 'peanut almond walnut pecan cashew pistachio hazelnut macadamia praline nutella satay marzipan frangipane pesto baklava trail nougat gianduja granola amaretto pinenut pine_nut chestnut pb' },
  { called: 'peanut', has: 'satay nut trail pb pad_thai' },
  { called: 'dairy lactose milk', has: 'cheese cheesy cream creamy creme crema butter buttery yogurt latte cappuccino macchiato cortado mocha frappuccino mozzarella cheddar parmesan feta ricotta brie gouda paneer queso quesadilla swiss provolone burrata mascarpone havarti gruyere manchego asiago pecorino romano halloumi labneh tzatziki raita lassi kefir custard ganache gelato alfredo pizza ranch whey ghee tiramisu cannoli caesar pepper_jack half_and_half frappe' },
  { called: 'cheese', has: 'cheesy mozzarella cheddar parmesan feta ricotta brie gouda paneer queso quesadilla swiss provolone burrata mascarpone havarti gruyere manchego asiago pecorino romano halloumi pizza lasagna caesar pepper_jack' },
  { called: 'gluten wheat bread flour celiac coeliac', has: 'bun bagel toast pasta noodle sandwich burger pizza cake cookie croissant muffin ramen udon pancake waffle cereal barley rye seitan cracker pretzel dumpling pita pie pastry biscuit brownie donut doughnut panini couscous ziti spaghetti macaroni lasagna ravioli gnocchi penne linguine fettuccine scone tart baguette ciabatta focaccia wrap gyoza wonton crepe strudel malt beer sourdough naan brioche roll burrito calzone stromboli sub hoagie flatbread churro empanada pierogi shortbread tortilla crouton breaded battered potsticker pot_sticker chow_mein lo_mein corn_dog' },
  { called: 'meat', has: 'beef pork chicken turkey ham bacon sausage lamb steak burger pepperoni salami prosciutto duck chorizo carnitas brisket pastrami veal ribs wings gyro carne bolognese pancetta blt bratwurst kielbasa goat bison venison jerky hot_dog hotdog corn_dog pulled barbacoa birria al_pastor shawarma sparerib' },
  { called: 'red_meat', has: 'beef burger steak brisket meatball meatloaf pastrami carne bolognese lamb veal goat bison venison pork ham bacon sausage ribs barbacoa gyro hot_dog hotdog' },
  { called: 'beef', has: 'burger steak brisket meatball meatloaf pastrami carne bolognese barbacoa hot_dog hotdog' },
  { called: 'pork', has: 'ham bacon sausage pepperoni salami prosciutto chorizo carnitas pancetta ribs blt bratwurst kielbasa al_pastor hot_dog hotdog corn_dog sparerib' },
  { called: 'egg', has: 'huevos hollandaise bearnaise omelet omelette frittata quiche mayo mayonnaise aioli meringue benedict eggnog custard' },
  { called: 'soy soya', has: 'tofu edamame miso tempeh tamari teriyaki soybean soymilk' },
  { called: 'sesame', has: 'tahini hummus halva' },
  { called: 'alcohol', has: 'wine beer cider cocktail whiskey bourbon vodka rum tequila sangria mimosa margarita sake martini mojito spritz prosecco champagne gin liqueur ale lager stout ipa soju brandy cognac amaretto' },
].map(({ called, has }) => ({ called: called.split(' '), has: `${called} ${has}`.split(' ') }));
// Said around it: "nut allergy", "allergic to nuts", "dairy free", "lactose intolerant", "cow's milk".
const FILLERS = new Set('allergy allergies allergic to no free any anything with all products product the please without from intolerant intolerance sensitive sensitivity cow cows s avoid avoiding not eat eating i m am is are my'.split(' '));
// Short names that are also the start or the end of other words: "donut", "eggplant", "hamburger", "crumb".
const WHOLE = new Set('nut egg ham rum cod bun rye ahi lox pie soy tart trail wrap malt milk ribs bass roe eel sub roll gin ale ipa sake blt goat swiss stout pb'.split(' '));
// Menus write these as one word with something before or after them.
const JOINED = { milk: ['milkshake', 'buttermilk'] };

const wordsIn = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** A word and what it may be the plural of: "cookies" → cookies, cookie, cooky, cooki. */
function forms(word) {
  const out = new Set([word]);
  if (word.length > 3 && /s$/.test(word) && !/ss$/.test(word)) out.add(word.slice(0, -1));
  if (word.length > 4 && /es$/.test(word)) out.add(word.slice(0, -2));
  if (word.length > 4 && /ies$/.test(word)) out.add(`${word.slice(0, -3)}y`);
  return out;
}
const same = (a, b) => { const mine = forms(a); return [...forms(b)].some((one) => mine.has(one)); };

/** Whether a word on a menu is this thing, or is made with it: "cheeseburger", "meatballs", "catfish". */
function says(token, name) {
  if (same(token, name) || (JOINED[name] || []).some((one) => same(token, one))) return true;
  if (WHOLE.has(name) || name.length < 4) return false;
  return [...forms(token)].some((one) => one.startsWith(name) || one.endsWith(name));
}

/** The same for a word as somebody typed it, in the plural or not. */
function saysTyped(token, typed) {
  const names = [...forms(typed)];
  return same(token, typed) || (names.some((name) => WHOLE.has(name)) ? names.some((name) => WHOLE.has(name) && says(token, name)) : names.some((name) => says(token, name)));
}

/** Whether these words stand in a line one after the other. */
const inRow = (lines, words) => lines.some((line) => line.some((_, i) => words.every((word, k) => line[i + k] !== undefined && same(line[i + k], word))));
const familiesOf = (words) => FAMILIES.filter(({ called }) => called.some((name) => { const parts = name.split('_'); return parts.length === words.length && parts.every((part, i) => same(part, words[i])); }));

/** Whether these texts mention anything of what the person avoids. */
function mentionsAny(texts, avoid) {
  if (!avoid?.length) return false;
  const lines = texts.filter(Boolean).map(wordsIn);
  const tokens = lines.flat();
  const hasOf = (families) => families.some(({ has }) => has.some((name) => (name.includes('_') ? inRow(lines, name.split('_')) : tokens.some((token) => says(token, name)))));
  // "Nuts and dairy" is two things.
  const things = avoid.flatMap((typed) => String(typed || '').split(/[,;/&+]|\band\b|\bor\b/i));
  return things.some((typed) => {
    const said = wordsIn(typed);
    const kept = said.filter((word) => !FILLERS.has(word));
    const thing = kept.length ? kept : said;
    if (!thing.length) return false;
    // Words without spaces between them can only be found inside the text.
    if (/[^\u0000-\u024f]/.test(thing.join(''))) return lines.some((line) => line.join(' ').includes(thing.join(' ')));
    const families = familiesOf(thing);
    // The very words they said: one also as part of another ("corn" in "popcorn"), several one after the other.
    if (thing.length === 1) return hasOf(families) || tokens.some((token) => saysTyped(token, thing[0]));
    return hasOf(families.length ? families : thing.flatMap((word) => familiesOf([word]))) || inRow(lines, thing);
  });
}

module.exports = { mentionsAny };
