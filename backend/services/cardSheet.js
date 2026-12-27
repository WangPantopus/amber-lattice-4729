/**
 * The sheet: "What's it for?", the page every card starts from (pantopus.com/cards, then the apps; founder, December 23,
 * 2026; docs/product/card-sheet-2026-12-23). One row per occasion, all of them, in the order they stand in. GET
 * /api/mailbox/cards/designs sends it as `sheet`, so a new kind, a new day or a new search word needs no app build.
 *
 * An occasion is a stamp on the sheet once its card can be made: its `kind` has a row in services/cardOccasions (or it is
 * Christmas), and it has a `stamp` here. Until then it is in `later`: the search knows it, and answers with the card for
 * any occasion, `says` printed on it ("Happy graduation"). So building an occasion is its row there and a `stamp` here.
 *
 *   name      what it is called everywhere: under its stamp, in a search result, in the apps
 *   group     where it stands (GROUPS), while it can be sent: a day's cards come down when its days are over (founder, December
 *             23, 2026: "we take Christmas cards down after 12/31"). A `quiet` one is also never in Coming up, a reminder or Mail's row,
 *             and nobody is offered their own words on a stamp beside it
 *   days      its next days, soonest first. `day_words`: what to say of one that can fall on either of two. `season`: from
 *             and to, for one that has no single day
 *   lead      how many days ahead it stands in Coming up; none: never. `most`: a day most people keep, so for someone who
 *             types only "sister" it comes ahead of Birthday while it's near, and any other day right after
 *   words     what else people type for it, a comma between two. All the words of one have to be there ("new job"), so
 *             "good luck" isn't "good news". `not`: a word that means another occasion ("chinese" is not New Year)
 *   fits      who it's usually for (PEOPLE), for a search that names only a person
 *   mourns    somebody has died, and whoever is named may be the one who did ("my dad passed"): no name goes along from a search
 *   line      a few words for a large stamp
 *   picture   which of its page's pictures stands for it as a real card at the top of the sheet (the founder's "Real cards
 *             first", December 23, 2026: the near days and Birthday); none: the one its page opens on
 *
 * Nothing here is a person's: what someone types is matched on their own device and never sent.
 */
const { DateTime } = require('luxon');
const cardOccasions = require('./cardOccasions');
const holidayCards = require('./holidayCards');
const { areLaunchFeaturesEnabled } = require('../utils/featureFlags');

const GROUPS = [
  { id: 'any', name: 'Any day' },
  { id: 'care', name: 'With care' },
  { id: 'big', name: 'Big moments' },
  { id: 'year', name: 'Days of the year' },
];

const KINDS = [
  // Birthday first in every season: more than half of all cards sold are birthday cards.
  { kind: 'birthday', name: 'Birthday', group: 'any', stamp: 'stamp-cake.webp', line: 'They blow out a candle to open it', picture: 'thank-you-27', says: 'Happy birthday',
    words: 'bday, b-day, birthdays, born, cake, hbd, belated, turning, turns, years old, sweet sixteen, cumpleaños, 16, 18, 21, 30, 40, 50, 60, 70, 80, 90, 100', fits: 'mom dad parents partner friend sibling kid grand neighbor work teacher' },
  { kind: 'thanks', name: 'Thank you', group: 'any', stamp: 'stamp-jam.webp', line: 'Say what it was for', says: 'Thank you',
    words: 'thanks, thank, thankyou, thank yous, grateful, gratitude, appreciation, appreciate, gracias', fits: 'mom dad parents partner friend sibling grand neighbor work teacher' },
  { kind: 'just_because', name: 'Just because', group: 'any', says: 'Just because',
    words: 'no reason, anytime, cheer up', fits: 'mom dad parents partner friend sibling kid grand neighbor' },
  { kind: 'sorry', name: 'I’m sorry', group: 'any', says: 'I’m sorry', quiet: true,
    words: 'sorry, apology, apologize, apologies, apologise, forgive, forgive me, forgiveness, regret', fits: 'partner friend sibling neighbor' },
  { kind: 'moved', name: 'We’ve moved', group: 'any', stamp: 'stamp-house.webp', line: 'With your new address, if you like', says: 'We’ve moved',
    words: 'moved, moving, move, new address, change address, address, relocated, relocation, new house, new home, new apartment', not: 'neighbor, neighbour, neighbors, neighbours, welcome, first', fits: 'friend neighbor work' },
  // Someone else's: a friend's first house, whoever moved in next door.
  { kind: 'welcome', name: 'New home', group: 'any', says: 'Welcome home',
    words: 'welcome, welcome home, housewarming, new neighbor, new neighbour, new neighbors, new neighbours, neighbor moved, neighbors moved, new house, new apartment, new place, first home, first house, bought house, bought home, homeowner', fits: 'neighbor friend sibling kid work' },
  // Whatever isn't here, in its sender's own words: always the last of these.
  { kind: 'any_occasion', name: 'Something else', group: 'any', stamp: 'stamp-pencil.webp', line: 'Put your own words on it', words: 'other, custom, own words, my own, blank, any occasion' },

  { kind: 'sympathy', name: 'Sympathy', group: 'care', stamp: 'stamp-candle.webp', line: 'A quiet picture, and your own words', quiet: true, mourns: true,
    words: 'condolence, condolences, sorry loss, loss, lost, losing, lost baby, losing baby, died, dies, dead, death, death anniversary, deceased, dying, passed away, passing, funeral, memorial service, celebration of life, shiva, memory, remembering, rest in peace, rip, rainbow bridge, grief, grieving, mourning, bereavement, bereaved, miscarriage, stillbirth, stillborn, suicide, overdose, widow, widower, pésame', fits: 'mom dad friend sibling neighbor work grand' },
  { kind: 'get_well', name: 'Get well', group: 'care', says: 'Get well soon',
    words: 'get well soon, feel better, sick, ill, illness, hospital, surgery, operation, recovery, recovering, recover, cancer, chemo, flu, injury, injured, broken leg, broken arm, accident', fits: 'mom dad partner friend sibling kid grand neighbor work teacher' },
  { kind: 'thinking_of_you', name: 'Thinking of you', group: 'care', says: 'Thinking of you',
    words: 'thinking, encouragement, encourage, support, hang in there, divorce, divorced, breakup, broke up, lonely, hard time, anxiety, depression, depressed, laid off, fired, lost job, caregiver, hospice, terminal, rehab, deployed, deployment', fits: 'mom dad friend sibling kid grand neighbor work' },
  { kind: 'memorial_day', name: 'Memorial Day', group: 'care', quiet: true, mourns: true, says: 'We remember', days: ['2027-05-31', '2028-05-29'],
    words: 'memorial, fallen, gold star, remembrance' },

  { kind: 'engagement', name: 'Engagement', group: 'big', says: 'You’re engaged',
    words: 'engaged, proposal, proposed, said yes, engagement party', fits: 'friend sibling kid work' },
  { kind: 'wedding', name: 'Wedding', group: 'big', says: 'On your wedding day',
    words: 'married, marriage, getting married, marry, bride, groom, newlyweds, bridal shower, boda', fits: 'friend sibling kid work' },
  { kind: 'anniversary', name: 'Anniversary', group: 'big', says: 'Happy anniversary',
    words: 'anniversaries, years together, years married, aniversario', fits: 'mom dad parents partner friend sibling grand' },
  { kind: 'baby_shower', name: 'Baby shower', group: 'big', says: 'A baby is coming',
    words: 'expecting, pregnant, pregnancy, sprinkle, due date', fits: 'friend sibling kid work' },
  { kind: 'new_baby', name: 'New baby', group: 'big', says: 'Welcome, little one',
    words: 'baby, newborn, baby boy, baby girl, adoption, adopted, twins, new parents, new mom, new dad, new grandchild', fits: 'friend sibling kid neighbor work' },
  { kind: 'graduation', name: 'Graduation', group: 'big', says: 'Happy graduation', season: [['2027-05-01', '2027-06-20'], ['2028-05-01', '2028-06-20']],
    words: 'graduate, graduating, graduated, graduates, grad, diploma, degree, commencement, class of, graduación', fits: 'kid sibling friend' },
  { kind: 'retirement', name: 'Retirement', group: 'big', says: 'Happy retirement',
    words: 'retire, retiring, retired, retires', fits: 'mom dad work teacher friend' },
  { kind: 'congratulations', name: 'Congratulations', group: 'big', says: 'Congratulations',
    words: 'congratulation, congrats, well done, new job, promotion, promoted, proud, achievement, award, passed exam, passed test, good news, citizenship, new citizen', fits: 'friend sibling kid work neighbor' },

  { kind: 'new_year', name: 'New Year', group: 'year', stamp: 'stamp-fireworks.webp', line: 'It opens at midnight, where they are', says: 'Happy New Year', days: ['2027-01-01', '2028-01-01'], lead: 14, most: true,
    words: 'new years, new years eve, nye, 2027, midnight', not: 'chinese, lunar, korean, vietnamese, jewish, persian, islamic, tet, rosh, nowruz', fits: 'friend work neighbor' },
  { kind: 'lunar_new_year', name: 'Lunar New Year', group: 'year', stamp: 'stamp-goat.webp', line: 'A red envelope, under the pillow until that morning', says: 'Happy Lunar New Year', days: ['2027-02-06', '2028-01-26'], lead: 24,
    words: 'lunar, chinese new year, korean new year, vietnamese new year, red envelope, red envelopes, red packet, red packets, hongbao, hong bao, lai see, laisee, li xi, ang pao, angpao, sebaetdon, lucky money, tết, seollal, spring festival, cny, year of the goat, year of the sheep, year of the ram', fits: 'mom dad kid grand friend' },
  { kind: 'valentines', name: 'Valentine’s Day', group: 'year', stamp: 'stamp-heart.webp', line: 'Sealed with a kiss until that morning', says: 'With love', days: ['2027-02-14', '2028-02-14'], lead: 30, most: true,
    words: 'valentine, valentines, vday, v-day, love, love you, romantic, be mine, galentine, galentines, san valentín', fits: 'partner kid friend' },
  { kind: 'eid', name: 'Eid', group: 'year', says: 'Eid Mubarak', days: ['2027-03-10', '2028-02-27'], lead: 14, day_words: { '2027-03-10': 'Mar 9 or 10', '2028-02-27': 'Feb 26 or 27' },
    words: 'eid mubarak, eid al fitr, eid ul fitr', fits: 'friend neighbor work' },
  { kind: 'st_patricks', name: 'St. Patrick’s Day', group: 'year', says: 'Happy St. Patrick’s Day', days: ['2027-03-17', '2028-03-17'], lead: 10,
    words: 'patrick, patricks, saint patrick, st patty, st pattys, paddys, irish, shamrock', fits: 'friend' },
  { kind: 'easter', name: 'Easter', group: 'year', says: 'Happy Easter', days: ['2027-03-28', '2028-04-16'], lead: 21, most: true,
    words: 'easter bunny, bunny, he is risen, pascua', fits: 'mom dad parents kid grand friend' },
  { kind: 'april_fools', name: 'April Fools’ Day', group: 'year', says: 'April Fools', days: ['2027-04-01', '2028-04-01'], lead: 5,
    words: 'april fools, april fool, fools, prank, joke', fits: 'friend sibling kid work' },
  { kind: 'passover', name: 'Passover', group: 'year', says: 'Happy Passover', days: ['2027-04-21', '2028-04-10'], lead: 14,
    words: 'pesach, seder, matzah', fits: 'mom dad friend grand' },
  { kind: 'mothers_day', name: 'Mother’s Day', group: 'year', says: 'Happy Mother’s Day', days: ['2027-05-09', '2028-05-14'], lead: 28, most: true,
    words: 'mothers, día de las madres', not: 'husband, boyfriend, fiance, partner, spouse, grandpa, grandfather, abuelo, uncle', fits: 'mom partner grand' },
  { kind: 'childrens_day', name: 'Children’s Day', group: 'year', says: 'Happy Children’s Day', days: ['2027-06-13', '2028-06-11'], lead: 7,
    words: 'childrens, kids day, día del niño', fits: 'kid' },
  { kind: 'juneteenth', name: 'Juneteenth', group: 'year', says: 'Happy Juneteenth', days: ['2027-06-19', '2028-06-19'], lead: 10,
    words: 'june 19, june nineteenth, freedom day', fits: 'friend' },
  { kind: 'fathers_day', name: 'Father’s Day', group: 'year', says: 'Happy Father’s Day', days: ['2027-06-20', '2028-06-18'], lead: 28, most: true,
    words: 'fathers, día del padre', not: 'wife, girlfriend, fiancee, partner, spouse, grandma, grandmother, nana, granny, abuela, aunt', fits: 'dad partner grand' },
  { kind: 'fourth_of_july', name: 'Fourth of July', group: 'year', says: 'Happy Fourth of July', days: ['2027-07-04', '2028-07-04'], lead: 10, most: true,
    words: 'july 4, july 4th, 4th july, 4th, fourth, independence day, independence', fits: 'friend neighbor' },
  { kind: 'labor_day', name: 'Labor Day', group: 'year', says: 'Happy Labor Day', days: ['2027-09-06', '2028-09-04'], lead: 7,
    words: 'labor, labour day', fits: 'work dad mom' },
  { kind: 'rosh_hashanah', name: 'Rosh Hashanah', group: 'year', says: 'Shanah Tovah', days: ['2027-10-01', '2028-09-20'], lead: 14,
    words: 'jewish new year, shanah tovah, shana tova', fits: 'mom dad friend grand' },
  { kind: 'diwali', name: 'Diwali', group: 'year', says: 'Happy Diwali', days: ['2027-10-29', '2028-10-17'], lead: 14, day_words: { '2027-10-29': 'Oct 28 or 29' },
    words: 'deepavali, festival lights', fits: 'friend neighbor work' },
  { kind: 'halloween', name: 'Halloween', group: 'year', says: 'Happy Halloween', days: ['2027-10-31', '2028-10-31'], lead: 21, most: true,
    words: 'spooky, trick treat, pumpkin, ghost, costume', fits: 'kid friend neighbor' },
  { kind: 'veterans_day', name: 'Veterans Day', group: 'year', says: 'Thank you for serving', days: ['2027-11-11', '2028-11-11'], lead: 10,
    words: 'veteran, veterans, vet, military, served, your service, army, navy, marine, marines, air force', fits: 'dad grand friend' },
  { kind: 'thanksgiving', name: 'Thanksgiving', group: 'year', says: 'Happy Thanksgiving', days: ['2027-11-25', '2028-11-23'], lead: 21, most: true,
    words: 'turkey day, turkey, friendsgiving', fits: 'mom dad parents friend grand neighbor' },
  { kind: 'hanukkah', name: 'Hanukkah', group: 'year', says: 'Happy Hanukkah', days: ['2027-12-24', '2028-12-12'], lead: 14,
    words: 'chanukah, hannukah, chanukkah, menorah, dreidel', fits: 'friend kid grand' },
  { kind: 'christmas', name: 'Christmas', group: 'year', stamp: 'stamp-christmas.webp', line: 'Pick one, write on the back and seal it', picture: 'christmas-2026-110', says: 'Merry Christmas', days: ['2026-12-25', '2027-12-25'], lead: 45, most: true,
    words: 'merry christmas, xmas, x-mas, christmas eve, holiday, holidays, season greetings, seasons greetings, santa, navidad, noel, nativity', fits: 'mom dad parents partner friend sibling kid grand neighbor work teacher' },
  { kind: 'kwanzaa', name: 'Kwanzaa', group: 'year', says: 'Happy Kwanzaa', days: ['2026-12-26', '2027-12-26'], lead: 14,
    words: 'kinara', fits: 'friend' },
];

// Who a card is for: the words that name them, and what they're usually sent, most often first. `name`: the word is what
// they're called, so it can go on the envelope ("Mom"); any other is said as "your sister".
const PEOPLE = [
  { id: 'mom', words: 'mom, mother, mum, mama, mommy, stepmom', name: 'mom, mum, mama, mommy', usual: 'birthday mothers_day thanks just_because get_well thinking_of_you' },
  { id: 'dad', words: 'dad, father, daddy, papa, pop, stepdad', name: 'dad, daddy, papa, pop', usual: 'birthday fathers_day thanks just_because get_well thinking_of_you' },
  { id: 'parents', words: 'parents, inlaws, family', usual: 'anniversary thanks just_because birthday' },
  { id: 'partner', words: 'wife, husband, partner, spouse, boyfriend, girlfriend, fiance, fiancee', usual: 'birthday valentines anniversary mothers_day fathers_day just_because thanks sorry' },
  { id: 'friend', words: 'friend, friends, bestie, bff, roommate', usual: 'birthday thanks just_because thinking_of_you get_well congratulations' },
  { id: 'sibling', words: 'sister, brother, sibling, siblings, sis, bro, twin', usual: 'birthday just_because congratulations wedding new_baby thinking_of_you thanks' },
  { id: 'kid', words: 'son, daughter, kid, kids, child, niece, nephew, grandson, granddaughter, grandchild', usual: 'birthday congratulations graduation just_because valentines childrens_day' },
  { id: 'grand', words: 'grandma, grandpa, grandmother, grandfather, nana, granny, abuela, abuelo, grandparents, aunt, uncle', name: 'grandma, grandpa, nana, granny, abuela, abuelo', usual: 'birthday mothers_day fathers_day thanks thinking_of_you just_because get_well' },
  { id: 'neighbor', words: 'neighbor, neighbour, neighbors, neighbours', usual: 'thanks birthday welcome get_well thinking_of_you just_because sympathy' },
  { id: 'work', words: 'coworker, coworkers, colleague, colleagues, boss, manager, team, client', usual: 'birthday thanks congratulations retirement get_well sympathy' },
  { id: 'teacher', words: 'teacher, professor, coach, tutor, nurse, doctor', usual: 'thanks birthday congratulations get_well retirement' },
];
// Words that say nothing of the occasion.
const FILLER = 'a an the for to my our your his her him their them of and or card cards ecard ecards e greeting greetings send sending write make need want is it its i im we have has who that this just get got getting some someone somebody s day happy free online from with on in at law';

// Cards nobody writes on: a search for one ("gift card", "business cards") isn't for these.
const OTHER_CARDS = 'gift business credit debit bank visa mastercard amex id identity sim memory sd punch loyalty rewards membership report score playing pokemon trading baseball sports yugioh green insurance medicare medicaid library transit bus metro index flash tarot postal phone calling graphics video key access medical vaccine social security';

const WORDS_LIMIT = cardOccasions.occasionOf('any_occasion').own_words;
if (KINDS.some((row) => [...(row.says || '')].length > WORDS_LIMIT)) throw new Error('What a card says must fit where its sender would write it');

// The sender's own picture in a frame, beside Birthday at the top: made on the page for any occasion.
const OWN_PICTURE = { kind: 'any_occasion', name: 'Your own picture', line: 'In a frame, any occasion' };

/** An occasion's picture as its own page has it: the one its row names, or the one its page opens on. */
const pictureOf = (row, occasion) => (occasion ? holidayCards.occasionDesign(occasion, row.picture || occasion.designs[0].id)
  : holidayCards.DESIGNS.find((design) => design.id === row.picture));
if (KINDS.some((row) => row.picture && !pictureOf(row, cardOccasions.occasionOf(row.kind)))) throw new Error('A picture on the sheet must be one its own page has');
/** What its real card is drawn with: { design }, and `note` where the picture has to say what made it. */
function realCard(row, occasion) {
  const design = pictureOf(row, occasion);
  return design ? { picture: { design: design.id, ...(design.credit ? {} : { note: holidayCards.listedCredit(design) }) } } : {};
}

/**
 * The public list's `sheet`: { groups, kinds, later, people, filler, other_cards, own_picture }, by `timeZone` for the day and for
 * whether a card can be made now (`open`). One whose days are over has no stamp on the sheet; the search still knows it, and
 * its page says when it's back. `photo`: a card can have its sender's own picture now.
 */
function cardSheet(timeZone, now = new Date(), { photo = false } = {}) {
  const made = new Map(cardOccasions.occasions().map((occasion) => [occasion.kind, occasion]));
  const today = DateTime.fromJSDate(now, { zone: timeZone }).toISODate();
  const dated = (days) => (days ? { days: days.filter((day) => day >= today) } : {});
  const stampOf = (row) => Boolean(row.stamp) && (made.has(row.kind) || row.kind === 'christmas');
  return {
    groups: GROUPS,
    kinds: KINDS.filter(stampOf).map(({ says: _says, days, ...row }) => {
      const occasion = made.get(row.kind);
      const until = (occasion || holidayCards.SEASON).closes_on;
      const { picture: _picture, ...shown } = row;
      return { ...shown, slug: occasion ? occasion.slug : 'christmas', ...realCard(row, occasion), ...dated(days),
        // The last day it can be sent, which may be after its own (a late Christmas card).
        ...(until && until >= today ? { until } : {}),
        open: occasion ? cardOccasions.sendingWindow(occasion, timeZone, now) === 'open' : holidayCards.seasonOpen(timeZone, now) };
    }),
    later: KINDS.filter((row) => !stampOf(row)).map(({ kind, name, says, words, not, quiet, mourns }) => (
      { kind, name, ...(says ? { says } : {}), words, ...(not ? { not } : {}), ...(quiet ? { quiet } : {}), ...(mourns ? { mourns } : {}) })),
    people: PEOPLE,
    filler: FILLER,
    other_cards: OTHER_CARDS,
    ...(photo && made.has(OWN_PICTURE.kind) ? { own_picture: OWN_PICTURE } : {}),
  };
}

/** The cards that can be made now, by Pacific time: { kind, slug, name }. None while cards without an account are off. */
function openCards(now = new Date()) {
  if (!areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_table']) || !cardOccasions.occasions().length) return [];
  return cardSheet('America/Los_Angeles', now).kinds.filter((row) => row.open).map(({ kind, slug, name }) => ({ kind, slug, name }));
}

module.exports = { KINDS, GROUPS, PEOPLE, cardSheet, openCards };
