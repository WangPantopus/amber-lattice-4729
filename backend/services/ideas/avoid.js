'use strict';

/**
 * What somebody avoids, against what a menu says (docs/product/autopilot-v2/14-ordering-contract.md, sections 2 and 4.3).
 *
 * It only ever leaves a dish out because the dish mentions the thing, or something of its family: "shellfish" leaves out crab
 * cakes. It never makes a dish safe, and nothing may say so: a menu doesn't list everything. When in doubt it leaves out.
 */

// What people call a family, and what its members are called on menus.
const FAMILIES = [
  { called: ['shellfish', 'seafood', 'crustacean', 'mollusk'], has: 'shrimp prawn crab lobster clam oyster mussel scallop crawfish crayfish calamari squid octopus langoustine ceviche cioppino' },
  { called: ['fish', 'seafood'], has: 'fish salmon tuna halibut trout tilapia anchovy sardine lox poke ahi mahi cod sashimi nigiri ceviche caviar' },
  { called: ['nut', 'tree nut'], has: 'nut peanut almond walnut pecan cashew pistachio hazelnut macadamia praline nutella satay marzipan frangipane pesto baklava trail nougat gianduja granola' },
  { called: ['peanut'], has: 'peanut satay nut trail' },
  { called: ['dairy', 'lactose', 'milk'], has: 'milk cheese cream creamy butter buttery yogurt latte cappuccino macchiato cortado mocha mozzarella cheddar parmesan feta ricotta brie gouda paneer queso quesadilla custard ganache gelato alfredo pizza ranch whey ghee' },
  { called: ['cheese'], has: 'cheese mozzarella cheddar parmesan feta ricotta brie gouda paneer queso quesadilla pizza lasagna' },
  { called: ['gluten', 'wheat', 'bread', 'flour'], has: 'gluten wheat bread bun bagel toast pasta noodle sandwich burger pizza cake cookie croissant muffin flour ramen udon pancake waffle cereal barley rye seitan cracker pretzel dumpling pita pie pastry biscuit brownie donut doughnut panini couscous ziti spaghetti macaroni lasagna ravioli gnocchi penne linguine fettuccine scone tart baguette ciabatta focaccia wrap gyoza wonton crepe strudel malt beer' },
  { called: ['meat'], has: 'meat beef pork chicken turkey ham bacon sausage lamb steak burger pepperoni salami prosciutto duck chorizo carnitas brisket pastrami veal ribs wings gyro carne bolognese pancetta hot-dog' },
  { called: ['beef', 'red meat'], has: 'beef burger steak brisket meatball meatloaf pastrami carne bolognese' },
  { called: ['pork'], has: 'pork ham bacon sausage pepperoni salami prosciutto chorizo carnitas pancetta ribs' },
  { called: ['egg'], has: 'egg omelet omelette frittata quiche mayo mayonnaise aioli meringue benedict eggnog custard' },
  { called: ['soy', 'soya'], has: 'soy tofu edamame miso tempeh tamari teriyaki' },
  { called: ['sesame'], has: 'sesame tahini hummus halva' },
  { called: ['alcohol'], has: 'alcohol wine beer cider cocktail whiskey bourbon vodka rum tequila sangria mimosa' },
].map(({ called, has }) => ({ called, has: has.split(' ') }));
// Said around it: "nut allergy", "allergic to nuts", "no dairy", "dairy free".
const FILLERS = new Set(['allergy', 'allergies', 'allergic', 'to', 'no', 'free', 'any', 'anything', 'with', 'all', 'products', 'product', 'the', 'please', 'without', 'from']);
// Short names that are also the start or the end of other words: "donut", "eggplant", "hamburger", "crumb".
const WHOLE = new Set(['nut', 'egg', 'ham', 'rum', 'cod', 'bun', 'rye', 'ahi', 'lox', 'pie', 'soy', 'tart', 'trail', 'wrap', 'malt', 'hot', 'milk', 'ribs']);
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

/** Whether these texts mention anything of what the person avoids. */
function mentionsAny(texts, avoid) {
  if (!avoid?.length) return false;
  const lines = texts.filter(Boolean).map(wordsIn);
  const tokens = lines.flat();
  return avoid.some((typed) => {
    const said = wordsIn(typed);
    const kept = said.filter((word) => !FILLERS.has(word));
    const thing = kept.length ? kept : said;
    if (!thing.length) return false;
    // Words without spaces between them can only be found inside the text.
    if (/[^\u0000-\u024f]/.test(thing.join(''))) return lines.some((line) => line.join(' ').includes(thing.join(' ')));
    const phrase = thing.map((word) => [...forms(word)]);
    const named = FAMILIES.filter(({ called }) => called.some((name) => { const parts = name.split(' '); return parts.length === phrase.length && parts.every((part, i) => phrase[i].includes(part)); }));
    if (named.some(({ has }) => has.some((name) => tokens.some((token) => says(token, name))))) return true;
    // The very words they said: one also as part of another ("corn" in "popcorn"), several one after the other.
    if (thing.length === 1) return tokens.some((token) => saysTyped(token, thing[0]));
    return lines.some((line) => line.some((_, i) => thing.every((word, k) => line[i + k] !== undefined && same(line[i + k], word))));
  });
}

module.exports = { mentionsAny };
