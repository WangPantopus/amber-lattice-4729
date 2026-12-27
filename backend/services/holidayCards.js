/**
 * Christmas cards (launch key `holiday_cards`, founder decisions 2026-10-30). A person picks one of the season's
 * pictures, writes a short note on its back and chooses when it arrives; it goes to one person, found by name or, for
 * someone not on Pantopus, by email (the escrow letter path). One card a day per sender.
 *
 * A card is a letter in an envelope (type `letter`) whose card lives in `mail_extracted.card` (only the server writes
 * it) and whose note lives only in the letter's private stored copy (MailObject), never in Mail.content, so lists,
 * search, notices and older app versions never show it. A card sealed until Christmas morning keeps its note on the
 * server until then (isSealed): the routes that read a letter's stored copy give a sealed card a short note instead.
 *
 * The pictures come in collections. The website serves every picture (/holiday-cards/<design id>.jpg); the phone apps
 * carry the first 17 and load the rest from the website. Each app prints the caption, the year and the postmark.
 */
const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const cardOccasions = require('./cardOccasions');
const { cardImprovementsOn, cardEverydayOn } = require('../utils/featureFlags');

const CARD_TAG = 'holiday_card';
const MESSAGE_LIMIT = 300;
const SUBJECT = 'A Christmas card';
// A reply to a card ("Write back", memories contract section 2; launch key card_replies): its own category and tag, never
// the card's, so it never uses the day's card or a stamp and never counts as a card. Its subject is what builds that
// don't know replies show (a plain letter with its note).
const REPLY_TAG = 'holiday_card_reply';
const REPLY_SUBJECT = 'A reply to a Christmas card';
const SEALED_NOTE = 'This Christmas card is sealed until Christmas morning.';

// The season: Christmas 2026. Sending closes when December 31 ends where the sender lives.
const SEASON = { holiday: 'christmas', year: 2026, tag: 'christmas_2026', closes_on: '2026-12-31' };
const MORNING_HOUR = 7;

/** A picture's design id by its number ("christmas-2026-07"). */
const designIdOf = (number) => `christmas-2026-${String(number).padStart(2, '0')}`;

// The collections "Pick a card" shows, in this order, each with its pictures (by number) in grid order (founder,
// 2026-10-31; Christmas with Santa 2026-11-07; the nativity pictures 2026-11-08, renamed Christmas with Jesus Christ
// and moved to the front the same day; 22 more of the founder's pictures of Jesus's life after them, 2026-11-21). On
// 2026-11-21 the founder also approved 16 more pictures (90-105), a ninth collection, Christmas in the City, and this
// order: Christmas with Jesus Christ first, then from cards anyone can send to anyone, to family, to one particular
// person (card shelves SPEC A2). A picture can move to another collection; its number stays. The collection's id stays
// first-christmas: nothing but this list reads it.
// Each also has what the card shelves draw (docs/product/card-shelves-2026-11-21, SPEC A3; the layout itself is launch
// key card_shelves, but these are sent whatever it says and older apps ignore them): `short`, its name in the website's
// row; `slug`, its public name in a link (/cards/collection/<slug>); `pick`, the number of the card that stands for it in
// "One from each collection" (one of its own cards; since the founder's choices of November 22 it may be one of the
// first three, SPEC E1); and, for Christmas with Jesus Christ, its `parts` in story order, each a name and a range of
// numbers.
// On 2026-11-28 the founder added the museum paintings as three collections of their own and put them ahead of every
// collection there was ("Put all of the new museum cards ahead of all existing cards"): Christmas in the Great
// Paintings, Christmas in the Snow, Christmas Long Ago, then the nine above exactly as they were. Additions only.
// On 2026-11-30 the founder took out two of them and every card in them, Christmas at Grandma’s House (44–49) and
// Christmas with Friends (18–22, 26, 31): their pictures are RETIRED below, and ten collections are left.
const COLLECTIONS = [
  { id: 'great-paintings', name: 'Christmas in the Great Paintings', short: 'Great Paintings', slug: 'great-paintings',
    line: 'The Christmas story, as the masters painted it.',
    // The Giorgione (110) first, then the rest in their order: the founder's choice of November 29.
    numbers: [110, 106, 107, 108, 109, 111, 112, 113, 114, 115, 116], pick: 110 },
  { id: 'in-the-snow', name: 'Christmas in the Snow', short: 'The Snow', slug: 'the-snow',
    line: 'Winter, as the painters saw it.',
    numbers: [117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129], pick: 117 },
  { id: 'long-ago', name: 'Christmas Long Ago', short: 'Long Ago', slug: 'long-ago',
    line: 'Firesides and evenings at home.', numbers: [130, 131, 132, 133, 134, 135], pick: 130 },
  { id: 'first-christmas', name: 'Christmas with Jesus Christ', short: 'Jesus Christ', slug: 'jesus-christ',
    line: 'For the faithful, and anyone who loves the Christmas story.',
    numbers: [59, 60, 61, 62, 63, 64, 65, 66, 67,
      68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89],
    pick: 61,
    parts: [['The first Christmas', 59, 68], ['His life and teaching', 69, 80], ['The cross and the empty tomb', 81, 89]] },
  { id: 'with-santa', name: 'Christmas with Santa', short: 'Santa', slug: 'santa',
    line: 'For anyone who still believes, and anyone who used to.',
    numbers: [50, 51, 52, 53, 54, 55, 56, 57, 58, 90, 91, 92, 93, 94, 95], pick: 95 },
  { id: 'in-the-city', name: 'Christmas in the City', short: 'The City', slug: 'the-city',
    line: 'For anyone who dreams of the city at Christmas.', numbers: [96, 97, 98, 99, 100], pick: 99 },
  { id: 'as-a-kid', name: 'Christmas as a Kid', short: 'As a Kid', slug: 'as-a-kid',
    line: 'For families with kids, and anyone who misses being one.',
    numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 105], pick: 1 },
  { id: 'memories', name: 'Christmas Memories', short: 'Memories', slug: 'memories',
    line: 'For anyone who misses the little things.', numbers: [38, 39, 40, 41, 42, 43, 101, 102, 103, 104], pick: 101 },
  { id: 'love-stories', name: 'Christmas Love Stories', short: 'Love Stories', slug: 'love-stories',
    line: 'For the one you love, near or far.', numbers: [23, 24, 25, 27, 28, 29, 30], pick: 27 },
  { id: 'in-your-twenties', name: 'Christmas in Your Twenties', short: 'Your Twenties', slug: 'your-twenties',
    line: 'For first apartments, old roommates and long trips home.', numbers: [32, 33, 34, 35, 36, 37], pick: 37 },
].map(({ id, name, short, slug, line, numbers, pick, parts }) => {
  if (!numbers.includes(pick)) throw new Error(`Collection ${id}: its pick ${pick} must be one of its own cards`);
  return {
    id, name, short, slug, line, designs: numbers.map(designIdOf), pick: designIdOf(pick),
    ...(parts ? { parts: parts.map(([partName, from, to]) => ({
      name: partName, designs: numbers.filter((n) => n >= from && n <= to).map(designIdOf),
    })) } : {}),
  };
});
// The order "One from each collection" draws the collections' picks in (founder, November 22, SPEC E2): only that row;
// the shelves and every names row keep the collections' order above. Sent as `opening` in both card lists, so it can
// change again without an app build.
// The three collections of museum paintings come first here too (founder, 2026-11-28), then the order there was.
const OPENING = ['great-paintings', 'in-the-snow', 'long-ago',
  'first-christmas', 'memories', 'in-the-city', 'with-santa', 'as-a-kid', 'love-stories', 'in-your-twenties'];
if (OPENING.length !== COLLECTIONS.length || !COLLECTIONS.every((c) => OPENING.includes(c.id))) {
  throw new Error('OPENING must name every collection once');
}
const COLLECTION_OF_DESIGN = new Map(COLLECTIONS.flatMap((c) => c.designs.map((design) => [design, c.id])));
// The pictures taken out of Pantopus (founder, 2026-11-30: "delete and take down" Christmas at Grandma’s House and
// Christmas with Friends, and both categories). Nobody can find, pick, browse or search them: they are in no collection
// and not in DESIGNS, so not in either card list, the public pages, the sitemap, the AI's cards or the share films.
// Cards already sent with them still draw, open, get a reply and travel as before, so each keeps its record (by id and
// number, designById) and its pictures on the website, and its number is never given to another picture.
// RETIRED_COLLECTION_SLUGS: the public names the two collections had (/cards/collection/<slug>), which the website
// sends to /cards, as it does the retired pictures' own pages (GET /cards/designs `retired`).
const RETIRED_NUMBERS = new Set([18, 19, 20, 21, 22, 26, 31, 44, 45, 46, 47, 48, 49]);
const RETIRED_COLLECTION_SLUGS = ['grandmas-house', 'friends'];
// Every other collection: nostalgia.
const MOOD_OF_COLLECTION = { 'great-paintings': 'reverence', 'first-christmas': 'reverence', 'with-santa': 'santa' };

// The pictures by number, with the caption printed under each, the colour of its paper, its height in px at 960 px wide
// (an app keeps a picture's shape while it loads it), its name on the public card pages (/cards/<slug>) and the colour of
// the cloth it lies on (launch key card_table). 1–17 are the founder's own (2026-10-30); 18–49 came in five groups on
// 2026-10-31; 50–58 are the founder's Santa pictures (2026-11-07), which have no border, so their paper is one cream.
// 59–67 are the founder's nativity pictures (2026-11-08), each with its whole King James verse printed under the
// painting, so the caption is the verse's reference (its book and numbers joined by a no-break space). 68–89 are 22 more
// of the founder's pictures, from Jesus's birth to the Great Commission (2026-11-21), made the same way; a passage of
// two or three verses has an en dash in its reference ("Matthew 4:10–11 (KJV)"). 90–105 are 16 more of the founder's
// paintings (2026-11-21), borderless like 50–58: six more of Santa, five of Christmas in the City (no shop, hotel, rink or
// city is named anywhere: not in a caption, a slug or a file name), four Memories and one As a Kid.
// 106 and up are the museum paintings, in MUSEUM_DESIGNS below, each row with its own number.
// A number is never reused: every app picks the card's stamp from it. Each picture's `mood` is the table it opens on
// (SPEC A4, 2026-11-21): candlelit for Christmas with Jesus Christ, Santa's for Christmas with Santa, snowy for every
// other; it comes from the collection, so a picture that moves takes its table with it. Apps that don't read it decide
// by number.
// The whole King James verse printed under each Christmas with Jesus Christ picture (59–89), by its public page, as the
// apps show it below the card in readable type ("Read the verse", design plan 6.2, 2026-11-09). The text is Project
// Gutenberg's KJV, ebook 10 (public domain in the US), word for word as printed on the picture, with two changes: a
// passage whose last verse runs on into the next ends with a full stop (Matthew 2:14, Matthew 5:44), and John 20:18
// reads "the Lord" as the founder gave it (Gutenberg prints "LORD" there). In a passage each verse starts with its own
// number, tied to its first word by a no-break space (the picture prints it small). Plain digits, not superscript ones:
// the iPhone's serif (New York) has only ¹ ² ³ of them, so the others would print in another font.
const VERSES = new Map([
  ['isaiah-9-6', 'For unto us a child is born, unto us a son is given: and the government shall be upon his shoulder: and his name shall be called Wonderful, Counsellor, The mighty God, The everlasting Father, The Prince of Peace.'],
  ['luke-2-7', 'And she brought forth her firstborn son, and wrapped him in swaddling clothes, and laid him in a manger; because there was no room for them in the inn.'],
  ['john-3-16', 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'],
  ['luke-2-10', 'And the angel said unto them, Fear not: for, behold, I bring you good tidings of great joy, which shall be to all people.'],
  ['luke-2-14', 'Glory to God in the highest, and on earth peace, good will toward men.'],
  ['matthew-2-2', 'Saying, Where is he that is born King of the Jews? for we have seen his star in the east, and are come to worship him.'],
  ['matthew-2-11', 'And when they were come into the house, they saw the young child with Mary his mother, and fell down, and worshipped him: and when they had opened their treasures, they presented unto him gifts; gold, and frankincense and myrrh.'],
  ['matthew-2-14', 'When he arose, he took the young child and his mother by night, and departed into Egypt.'],
  ['john-8-12', 'Then spake Jesus again unto them, saying, I am the light of the world: he that followeth me shall not walk in darkness, but shall have the light of life.'],
  ['luke-2-11', 'For unto you is born this day in the city of David a Saviour, which is Christ the Lord.'],
  ['matthew-3-17', 'And lo a voice from heaven, saying, This is my beloved Son, in whom I am well pleased.'],
  ['matthew-4-10-11', '10\u00a0Then saith Jesus unto him, Get thee hence, Satan: for it is written, Thou shalt worship the Lord thy God, and him only shalt thou serve. 11\u00a0Then the devil leaveth him, and, behold, angels came and ministered unto him.'],
  ['john-3-16-nicodemus', 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'],
  ['john-4-14', 'But whosoever drinketh of the water that I shall give him shall never thirst; but the water that I shall give him shall be in him a well of water springing up into everlasting life.'],
  ['matthew-5-44', 'But I say unto you, Love your enemies, bless them that curse you, do good to them that hate you, and pray for them which despitefully use you, and persecute you.'],
  ['mark-1-41', 'And Jesus, moved with compassion, put forth his hand, and touched him, and saith unto him, I will; be thou clean.'],
  ['mark-2-10-12', '10\u00a0But that ye may know that the Son of man hath power on earth to forgive sins, (he saith to the sick of the palsy,) 11\u00a0I say unto thee, Arise, and take up thy bed, and go thy way into thine house. 12\u00a0And immediately he arose, took up the bed, and went forth before them all; insomuch that they were all amazed, and glorified God, saying, We never saw it on this fashion.'],
  ['john-6-11', 'And Jesus took the loaves; and when he had given thanks, he distributed to the disciples, and the disciples to them that were set down; and likewise of the fishes as much as they would.'],
  ['matthew-14-30-31', '30\u00a0But when he saw the wind boisterous, he was afraid; and beginning to sink, he cried, saying, Lord, save me. 31\u00a0And immediately Jesus stretched forth his hand, and caught him, and said unto him, O thou of little faith, wherefore didst thou doubt?'],
  ['luke-15-20', 'And he arose, and came to his father. But when he was yet a great way off, his father saw him, and had compassion, and ran, and fell on his neck, and kissed him.'],
  ['mark-10-14-16', '14\u00a0But when Jesus saw it, he was much displeased, and said unto them, Suffer the little children to come unto me, and forbid them not: for of such is the kingdom of God. 15\u00a0Verily I say unto you, Whosoever shall not receive the kingdom of God as a little child, he shall not enter therein. 16\u00a0And he took them up in his arms, put his hands upon them, and blessed them.'],
  ['john-11-25-26', '25\u00a0Jesus said unto her, I am the resurrection, and the life: he that believeth in me, though he were dead, yet shall he live: 26\u00a0And whosoever liveth and believeth in me shall never die. Believest thou this?'],
  ['john-13-14-15', '14\u00a0If I then, your Lord and Master, have washed your feet; ye also ought to wash one another’s feet. 15\u00a0For I have given you an example, that ye should do as I have done to you.'],
  ['luke-22-19-20', '19\u00a0And he took bread, and gave thanks, and brake it, and gave unto them, saying, This is my body which is given for you: this do in remembrance of me. 20\u00a0Likewise also the cup after supper, saying, This cup is the new testament in my blood, which is shed for you.'],
  ['luke-22-42', 'Saying, Father, if thou be willing, remove this cup from me: nevertheless not my will, but thine, be done.'],
  ['1-peter-2-24', 'Who his own self bare our sins in his own body on the tree, that we, being dead to sins, should live unto righteousness: by whose stripes ye were healed.'],
  ['john-19-30', 'When Jesus therefore had received the vinegar, he said, It is finished: and he bowed his head, and gave up the ghost.'],
  ['matthew-28-6', 'He is not here: for he is risen, as he said. Come, see the place where the Lord lay.'],
  ['john-20-18', 'Mary Magdalene came and told the disciples that she had seen the Lord, and that he had spoken these things unto her.'],
  ['john-21-17', 'He saith unto him the third time, Simon, son of Jonas, lovest thou me? Peter was grieved because he said unto him the third time, Lovest thou me? And he said unto him, Lord, thou knowest all things; thou knowest that I love thee. Jesus saith unto him, Feed my sheep.'],
  ['matthew-28-18-20', '18\u00a0And Jesus came and spake unto them, saying, All power is given unto me in heaven and in earth. 19\u00a0Go ye therefore, and teach all nations, baptizing them in the name of the Father, and of the Son, and of the Holy Ghost: 20\u00a0Teaching them to observe all things whatsoever I have commanded you: and, lo, I am with you alway, even unto the end of the world. Amen.'],
]);
// The museum paintings (founder, 2026-11-28): 106–116 Christmas in the Great Paintings, 117–129 Christmas in the Snow
// (127–129, three Monets, came a day after the rest), 130–135 Christmas Long Ago. Each is a work its museum releases
// openly (the website's pictures come with the record: docs/product/card-art-sources.md), cropped or matted and never
// drawn over, so nothing is printed on it: its caption is the line under it, and `credit` (the artist, the date, the
// museum, in one line) is what the apps may show beside the caption; it is never printed on the card, in an email or
// in a notice. One cream paper like 50–58, 960 × 1024. Each row gives its own number, so a number can be kept for a
// picture that is not in yet without renumbering any other.
const MUSEUM_DESIGNS = [
  [106, 'Hail, thou that art highly favoured.', 'hail-thou-that-art-highly-favoured', '#704b51', 'Sandro Botticelli · c. 1490 · The Metropolitan Museum of Art'],
  [107, 'Unto us a child is born.', 'unto-us-a-child-is-born', '#6e4b30', 'Gerard David · early 1480s · The Metropolitan Museum of Art'],
  [108, 'And laid him in a manger.', 'and-laid-him-in-a-manger', '#704b51', 'Gerard David · c. 1485–90 · Cleveland Museum of Art'],
  [109, 'No room for them in the inn.', 'no-room-for-them-in-the-inn', '#3b4c6e', 'Albrecht Dürer · 1504 · Cleveland Museum of Art'],
  [110, 'Let us now go even unto Bethlehem.', 'let-us-now-go-even-unto-bethlehem', '#2c4071', 'Giorgione · 1505/1510 · National Gallery of Art'],
  [111, 'The light shineth in darkness.', 'the-light-shineth-in-darkness', '#2c4071', 'El Greco · c. 1605–10 · The Metropolitan Museum of Art'],
  [112, 'We have seen his star in the east.', 'we-have-seen-his-star-in-the-east', '#6e4b30', 'Sandro Botticelli · c. 1478/1482 · National Gallery of Art'],
  [113, 'They fell down, and worshipped him.', 'they-fell-down-and-worshipped-him', '#704b51', 'Fra Angelico and Fra Filippo Lippi · c. 1440/1460 · National Gallery of Art'],
  [114, 'Gold, and frankincense, and myrrh.', 'gold-and-frankincense-and-myrrh', '#6e4b30', 'Giovanni Battista Tiepolo · late 1750s · The Metropolitan Museum of Art'],
  [115, 'Arise, and take the young child.', 'arise-and-take-the-young-child', '#2c4071', 'Gerard David · c. 1510 · National Gallery of Art'],
  [116, 'And departed into Egypt.', 'and-departed-into-egypt', '#704b51', 'Giovanni Battista Tiepolo · c. 1767–70 · The Metropolitan Museum of Art'],
  [117, 'I saw you through the window.', 'i-saw-you-through-the-window', '#704b51', 'Claude Monet · c. 1868–73 · Cleveland Museum of Art'],
  [118, 'The whole town’s on the ice.', 'the-whole-towns-on-the-ice', '#3b4c6e', 'Hendrick Avercamp · c. 1608 · Rijksmuseum'],
  [119, 'Skates on. Let’s go.', 'skates-on-lets-go', '#3b4c6e', 'Adam van Breen · 1611 · National Gallery of Art'],
  [120, 'Good morning from the city.', 'good-morning-from-the-city', '#3b4c6e', 'Camille Pissarro · 1897 · The Metropolitan Museum of Art'],
  [121, 'Snow’s falling downtown.', 'snows-falling-downtown', '#6e4b30', 'Robert Henri · 1902 · National Gallery of Art'],
  [122, 'I swept the steps for you.', 'i-swept-the-steps-for-you', '#704b51', 'Childe Hassam · 1890s · Cleveland Museum of Art'],
  [123, 'It’s so quiet here in the snow.', 'its-so-quiet-here-in-the-snow', '#3b4c6e', 'John Henry Twachtman · c. 1890/1900 · National Gallery of Art'],
  [124, 'First snow. Thought of you.', 'first-snow-thought-of-you', '#3b4c6e', 'Alfred Sisley · 1878 · National Gallery of Art'],
  [125, 'Home across the snow.', 'home-across-the-snow', '#2c4071', 'George Henry Durrie · c. 1858 · National Gallery of Art'],
  [126, 'Quiet snow, warm wishes.', 'quiet-snow-warm-wishes', '#2c4071', 'Utagawa Hiroshige · c. 1833–34 · The Metropolitan Museum of Art'],
  [127, 'The last light on the snow.', 'the-last-light-on-the-snow', '#704b51', 'Claude Monet · 1890–91 · Art Institute of Chicago'],
  [128, 'A quiet winter afternoon.', 'a-quiet-winter-afternoon', '#2c4071', 'Claude Monet · 1890–91 · Art Institute of Chicago'],
  [129, 'Snowed in, and thinking of you.', 'snowed-in-and-thinking-of-you', '#3b4c6e', 'Claude Monet · 1895 · Art Institute of Chicago'],
  [130, 'Once more around the tree.', 'once-more-around-the-tree', '#2c4071', 'Viggo Johansen · 1891 · The Hirschsprung Collection, Copenhagen'],
  [131, 'The house is finally quiet.', 'the-house-is-finally-quiet', '#6e4b30', 'Carl Larsson · 1895 · Nationalmuseum, Stockholm'],
  [132, 'Saved you the cosy corner.', 'saved-you-the-cosy-corner', '#6e4b30', 'Carl Larsson · 1895 · Nationalmuseum, Stockholm'],
  [133, 'Those slow days after Christmas.', 'those-slow-days-after-christmas', '#704b51', 'Carl Larsson · Nationalmuseum, Stockholm'],
  [134, 'A cold morning, a warm house.', 'a-cold-morning-a-warm-house', '#3b4c6e', 'Currier & Ives · c. 1863 · Library of Congress'],
  [135, 'Everyone’s out on the pond.', 'everyones-out-on-the-pond', '#3b4c6e', 'Currier & Ives · 1862 · Library of Congress'],
].map(([number, caption, slug, table, credit]) => [number, caption, '#f7f0e2', 1024, slug, table, credit]);
// Every picture there has been, retired ones too, by number: DESIGNS below is the ones anyone can pick.
const ALL_DESIGNS = [
  ['Home for Christmas.', '#f7eee0', 1054, 'home-for-christmas', '#2c4071'],
  ['One more run?', '#f7efe1', 1054, 'one-more-run', '#3b4c6e'],
  ['Don’t open until Christmas.', '#f4eee0', 1034, 'dont-open-until-christmas', '#6e4b30'],
  ['Remember making your wish list?', '#fcf5e7', 1054, 'remember-making-your-wish-list', '#6e4b30'],
  ['We saved you a window seat.', '#fbf2e2', 1035, 'we-saved-you-a-window-seat', '#3b4c6e'],
  ['Shake it once for me.', '#f4ede2', 1032, 'shake-it-once-for-me', '#6e4b30'],
  ['Remember Christmas at the mall?', '#f8f0e3', 1058, 'remember-christmas-at-the-mall', '#6e4b30'],
  ['Come finish our snowman.', '#f9f1e3', 1045, 'come-finish-our-snowman', '#3b4c6e'],
  ['Look outside. It’s snowing.', '#f6ede0', 1062, 'look-outside-its-snowing', '#3b4c6e'],
  ['One more Christmas movie.', '#f8f0e0', 1040, 'one-more-christmas-movie', '#6e4b30'],
  ['We found our tree.', '#f9f3e7', 1027, 'we-found-our-tree', '#3b4c6e'],
  ['Your cocoa’s getting cold.', '#f5eee0', 1052, 'your-cocoas-getting-cold', '#2c4071'],
  ['A little Christmas from home.', '#f8f1e0', 1065, 'a-little-christmas-from-home', '#6e4b30'],
  ['Wish you were here.', '#f9f6ed', 1046, 'wish-you-were-here', '#6e4b30'],
  ['Snowy wishes, just for you.', '#f8f0e3', 1052, 'snowy-wishes-just-for-you', '#3b4c6e'],
  ['Saved you the good cookies.', '#f4efe4', 1042, 'saved-you-the-good-cookies', '#6e4b30'],
  ['See you after Christmas.', '#fbf3e4', 1054, 'see-you-after-christmas', '#3b4c6e'],
  ['Same friends. New memories.', '#f2eee2', 1024, 'same-friends-new-memories', '#6e4b30'],
  ['No fancy plans. Just us.', '#f3efe5', 982, 'no-fancy-plans-just-us', '#6e4b30'],
  ['Come over. There’s always room.', '#f1ede2', 1014, 'come-over-theres-always-room', '#6e4b30'],
  ['Let’s take the long way home.', '#f7f3ea', 1019, 'lets-take-the-long-way-home', '#3b4c6e'],
  ['We saved your usual seat.', '#f5f0e6', 990, 'we-saved-your-usual-seat', '#704b51'],
  ['Our little place. Our Christmas.', '#f9f1e3', 994, 'our-little-place-our-christmas', '#6e4b30'],
  ['Another Christmas. Still you.', '#f9f1df', 968, 'another-christmas-still-you', '#6e4b30'],
  ['Until I can hold you again.', '#f8f0df', 987, 'until-i-can-hold-you-again', '#6e4b30'],
  ['One more movie, like always.', '#f7f0e3', 975, 'one-more-movie-like-always', '#6e4b30'],
  ['Christmas starts when you get here.', '#f7f2e8', 1019, 'christmas-starts-when-you-get-here', '#2c4071'],
  ['One more song, my love.', '#f7f0e5', 1019, 'one-more-song-my-love', '#6e4b30'],
  ['My favorite place is beside you.', '#faf1e1', 1066, 'my-favorite-place-is-beside-you', '#3b4c6e'],
  ['All I wanted was you.', '#f6eee0', 1004, 'all-i-wanted-was-you', '#6e4b30'],
  ['Good friends. Questionable wrapping skills.', '#f5efe2', 971, 'good-friends-questionable-wrapping-skills', '#6e4b30'],
  ['Save me a place at home.', '#f2eadf', 1034, 'save-me-a-place-at-home', '#704b51'],
  ['Our kind of Christmas Eve.', '#f1e7d8', 999, 'our-kind-of-christmas-eve', '#6e4b30'],
  ['Books closed. Christmas starts now.', '#f5ede1', 999, 'books-closed-christmas-starts-now', '#3b4c6e'],
  ['Small gifts. Good company.', '#f2ece1', 999, 'small-gifts-good-company', '#6e4b30'],
  ['We’ll make it fit.', '#f0e8d6', 1057, 'well-make-it-fit', '#2c4071'],
  ['Different cities. Same old us.', '#f4ecdc', 999, 'different-cities-same-old-us', '#6e4b30'],
  ['Saved you something sweet.', '#f7f0e3', 1014, 'saved-you-something-sweet', '#6e4b30'],
  ['A little Christmas, sent your way.', '#f6eddd', 1040, 'a-little-christmas-sent-your-way', '#6e4b30'],
  ['Follow the lights home.', '#f7eede', 1041, 'follow-the-lights-home', '#2c4071'],
  ['Press play. Stay awhile.', '#f8eee1', 1031, 'press-play-stay-awhile', '#6e4b30'],
  ['Wake up. It’s Christmas.', '#faf0e1', 996, 'wake-up-its-christmas', '#6e4b30'],
  ['Come in. The movie’s starting.', '#f4e7d3', 1046, 'come-in-the-movies-starting', '#6e4b30'],
  ['Your turn to stir.', '#faf3e5', 993, 'your-turn-to-stir', '#6e4b30'],
  ['You can have one now.', '#f5f1e7', 997, 'you-can-have-one-now', '#704b51'],
  ['Take this for tomorrow.', '#f9f2e6', 997, 'take-this-for-tomorrow', '#6e4b30'],
  ['You made this one.', '#f6f2e9', 986, 'you-made-this-one', '#6e4b30'],
  ['One more piece before bed.', '#f4f0e6', 1034, 'one-more-piece-before-bed', '#6e4b30'],
  ['Your bed’s already made.', '#f6eddd', 994, 'your-beds-already-made', '#6e4b30'],
  ['You made the nice list.', '#f7f0e2', 1022, 'you-made-the-nice-list', '#6e4b30'],
  ['I put in a good word for you.', '#f7f0e2', 1022, 'i-put-in-a-good-word-for-you', '#6e4b30'],
  ['Just making sure it works.', '#f7f0e2', 1022, 'just-making-sure-it-works', '#6e4b30'],
  ['He got your letter.', '#f7f0e2', 1022, 'he-got-your-letter', '#6e4b30'],
  ['Some things never get old.', '#f7f0e2', 1022, 'some-things-never-get-old', '#2c4071'],
  ['On his way to you.', '#f7f0e2', 1022, 'on-his-way-to-you', '#3b4c6e'],
  ['Saved the best house for last.', '#f7f0e2', 1022, 'saved-the-best-house-for-last', '#2c4071'],
  ['Shh. He’s here.', '#f7f0e2', 1022, 'shh-hes-here', '#6e4b30'],
  ['Put your feet up. It’s Christmas.', '#f7f0e2', 1022, 'put-your-feet-up-its-christmas', '#704b51'],
  ['Isaiah\u00a09:6 (KJV)', '#f7f0e2', 1022, 'isaiah-9-6', '#6e4b30'],
  ['Luke\u00a02:7 (KJV)', '#f7f0e2', 1022, 'luke-2-7', '#6e4b30'],
  ['John\u00a03:16 (KJV)', '#f7f0e2', 1022, 'john-3-16', '#704b51'],
  ['Luke\u00a02:10 (KJV)', '#f7f0e2', 1022, 'luke-2-10', '#2c4071'],
  ['Luke\u00a02:14 (KJV)', '#f7f0e2', 1022, 'luke-2-14', '#6e4b30'],
  ['Matthew\u00a02:2 (KJV)', '#f7f0e2', 1022, 'matthew-2-2', '#2c4071'],
  ['Matthew\u00a02:11 (KJV)', '#f7f0e2', 1022, 'matthew-2-11', '#704b51'],
  ['Matthew\u00a02:14 (KJV)', '#f7f0e2', 1022, 'matthew-2-14', '#2c4071'],
  ['John\u00a08:12 (KJV)', '#f7f0e2', 1022, 'john-8-12', '#6e4b30'],
  ['Luke\u00a02:11 (KJV)', '#f7f0e2', 1022, 'luke-2-11', '#6e4b30'],
  ['Matthew\u00a03:17 (KJV)', '#f7f0e2', 1022, 'matthew-3-17', '#704b51'],
  ['Matthew\u00a04:10–11 (KJV)', '#f7f0e2', 1022, 'matthew-4-10-11', '#6e4b30'],
  ['John\u00a03:16 (KJV)', '#f7f0e2', 1022, 'john-3-16-nicodemus', '#2c4071'],
  ['John\u00a04:14 (KJV)', '#f7f0e2', 1022, 'john-4-14', '#6e4b30'],
  ['Matthew\u00a05:44 (KJV)', '#f7f0e2', 1022, 'matthew-5-44', '#704b51'],
  ['Mark\u00a01:41 (KJV)', '#f7f0e2', 1022, 'mark-1-41', '#6e4b30'],
  ['Mark\u00a02:10–12 (KJV)', '#f7f0e2', 1022, 'mark-2-10-12', '#6e4b30'],
  ['John\u00a06:11 (KJV)', '#f7f0e2', 1022, 'john-6-11', '#704b51'],
  ['Matthew\u00a014:30–31 (KJV)', '#f7f0e2', 1022, 'matthew-14-30-31', '#2c4071'],
  ['Luke\u00a015:20 (KJV)', '#f7f0e2', 1022, 'luke-15-20', '#6e4b30'],
  ['Mark\u00a010:14–16 (KJV)', '#f7f0e2', 1022, 'mark-10-14-16', '#6e4b30'],
  ['John\u00a011:25–26 (KJV)', '#f7f0e2', 1022, 'john-11-25-26', '#6e4b30'],
  ['John\u00a013:14–15 (KJV)', '#f7f0e2', 1022, 'john-13-14-15', '#6e4b30'],
  ['Luke\u00a022:19–20 (KJV)', '#f7f0e2', 1022, 'luke-22-19-20', '#6e4b30'],
  ['Luke\u00a022:42 (KJV)', '#f7f0e2', 1022, 'luke-22-42', '#2c4071'],
  ['1\u00a0Peter\u00a02:24 (KJV)', '#f7f0e2', 1022, '1-peter-2-24', '#2c4071'],
  ['John\u00a019:30 (KJV)', '#f7f0e2', 1022, 'john-19-30', '#2c4071'],
  ['Matthew\u00a028:6 (KJV)', '#f7f0e2', 1022, 'matthew-28-6', '#6e4b30'],
  ['John\u00a020:18 (KJV)', '#f7f0e2', 1022, 'john-20-18', '#704b51'],
  ['John\u00a021:17 (KJV)', '#f7f0e2', 1022, 'john-21-17', '#6e4b30'],
  ['Matthew\u00a028:18–20 (KJV)', '#f7f0e2', 1022, 'matthew-28-18-20', '#704b51'],
  ['Bundle up. It’s a long night.', '#f7f0e2', 1022, 'bundle-up-its-a-long-night', '#6e4b30'],
  ['Save some for the reindeer.', '#f7f0e2', 1022, 'save-some-for-the-reindeer', '#6e4b30'],
  ['One more lap, then it’s yours.', '#f7f0e2', 1022, 'one-more-lap-then-its-yours', '#6e4b30'],
  ['For everyone working tonight.', '#f7f0e2', 1022, 'for-everyone-working-tonight', '#704b51'],
  ['He won’t tell if you don’t.', '#f7f0e2', 1022, 'he-wont-tell-if-you-dont', '#6e4b30'],
  ['And away he goes.', '#f7f0e2', 1022, 'and-away-he-goes', '#2c4071'],
  ['Christmas Eve in the city.', '#f7f0e2', 1022, 'christmas-eve-in-the-city', '#704b51'],
  ['The whole city’s lit up.', '#f7f0e2', 1022, 'the-whole-citys-lit-up', '#2c4071'],
  ['Remember the windows downtown?', '#f7f0e2', 1022, 'remember-the-windows-downtown', '#6e4b30'],
  ['Meet me under the tree.', '#f7f0e2', 1022, 'meet-me-under-the-tree', '#2c4071'],
  ['Skate with me till the lights come on.', '#f7f0e2', 1022, 'skate-with-me-till-the-lights-come-on', '#3b4c6e'],
  ['The whole street’s lit up for you.', '#f7f0e2', 1022, 'the-whole-streets-lit-up-for-you', '#2c4071'],
  ['The porch light’s on.', '#f7f0e2', 1022, 'the-porch-lights-on', '#704b51'],
  ['Follow our footprints home.', '#f7f0e2', 1022, 'follow-our-footprints-home', '#3b4c6e'],
  ['I had help with the wrapping.', '#f7f0e2', 1022, 'i-had-help-with-the-wrapping', '#6e4b30'],
  ['Come to the window. It’s starting.', '#f7f0e2', 1022, 'come-to-the-window-its-starting', '#3b4c6e'],
].map((row, index) => [index + 1, ...row]).concat(MUSEUM_DESIGNS).map(([number, caption, paper, height, slug, table, credit]) => {
  const id = designIdOf(number);
  return {
    id, number, caption, paper, collection: COLLECTION_OF_DESIGN.get(id) || null, height, slug, table,
    mood: MOOD_OF_COLLECTION[COLLECTION_OF_DESIGN.get(id)] || 'nostalgia',
    // Only the verse pictures carry it; apps read it when present (older apps ignore it).
    ...(VERSES.has(slug) ? { verse: VERSES.get(slug) } : {}),
    // Only the museum paintings carry it (older apps ignore it).
    ...(credit ? { credit } : {}),
  };
});
// The pictures anyone can pick (Pick a card, the public pages, the AI), and the retired ones only sent cards use.
const DESIGNS = ALL_DESIGNS.filter((design) => !RETIRED_NUMBERS.has(design.number));
const RETIRED_DESIGNS = ALL_DESIGNS.filter((design) => RETIRED_NUMBERS.has(design.number));
// Every picture a card can be drawn from, by id: a card already sent with a retired picture still finds it.
const DESIGN_BY_ID = new Map(ALL_DESIGNS.map((design) => [design.id, design]));
// The list is in number order with no number twice (a retired number stays taken), every picture anyone can pick is in
// one collection, a retired one in none, and every collection's pictures are ones anyone can pick (so a number kept
// for a later picture, or a retired one, can't be in a collection by mistake).
if (DESIGN_BY_ID.size !== ALL_DESIGNS.length || ALL_DESIGNS.some((design, i) => i > 0 && design.number <= ALL_DESIGNS[i - 1].number)) {
  throw new Error('DESIGNS must be in number order, each number once');
}
if (RETIRED_DESIGNS.length !== RETIRED_NUMBERS.size || RETIRED_DESIGNS.some((design) => design.collection)) {
  throw new Error('Every retired picture is one there was, and in no collection');
}
if (DESIGNS.some((design) => !design.collection)
  || [...COLLECTION_OF_DESIGN.keys()].some((id) => !DESIGN_BY_ID.has(id) || RETIRED_NUMBERS.has(DESIGN_BY_ID.get(id).number))) {
  throw new Error('Every card is in one collection, and every collection names only cards there are');
}

// The photo card (the card round of November 28, Wave 4; docs/product/card-improvements-2026-11-28): the sender's own
// photo is the card's front, in one of three frames, with a line of their own under it. It is a design of its own and
// is NOT in DESIGNS: it is never on Pick a card's shelves, a public page, a share picture or a video, and it never
// travels. The website serves one stock picture at its address, which lists, the mantel and apps from before it draw;
// its caption is what they print under it. The photo is the card's own photo (services/holidayCardMedia) and the
// frame and caption live in the card's private stored copy (frontOf), never in the Mail row.
// `height` is the stock picture's at 960 px wide, as every design's is (christmas-2026-photo.jpg is 960 × 1056).
const PHOTO_CARD = Object.freeze({
  id: 'christmas-2026-photo', number: null, caption: 'Merry Christmas', paper: '#f7f0e2', collection: null, height: 1056,
  slug: null, table: '#1c2233', mood: 'nostalgia',
});
const PHOTO_CARD_FRAMES = ['heirloom', 'midnight', 'arch'];
// The decorated styles (founder, 2026-11-30), only ever on the photo card: each prints its own greeting or verse and
// the year, and the sender's line becomes the family line; the apps draw them (styles.json, served art). A style
// travels in `front.style` beside `front.frame`, which is always one of the three: the style's own fallback `frame`,
// which apps that don't know the style draw instead. `mood` is the table it opens on (written on the Mail row at send
// when it isn't nostalgia; cardView). An id is never reused or renamed: stored cards keep it. GET /cards lists them in
// the studio's order (`styles`); Joy, Noel and Peace are the one Gilded Word's three words.
const PHOTO_CARD_STYLES = [
  ['moonlit', 'midnight', 'nostalgia'],
  ['linen', 'midnight', 'nostalgia'],
  ['joy', 'heirloom', 'nostalgia'],
  ['noel', 'heirloom', 'nostalgia'],
  ['peace', 'heirloom', 'nostalgia'],
  ['wreath', 'heirloom', 'nostalgia'],
  ['garland', 'arch', 'nostalgia'],
  ['holly', 'heirloom', 'nostalgia'],
  ['snowfall', 'midnight', 'nostalgia'],
  ['lights', 'heirloom', 'nostalgia'],
  ['plaid', 'heirloom', 'nostalgia'],
  ['john316', 'heirloom', 'reverence'],
  ['adore', 'midnight', 'reverence'],
  ['luke211', 'heirloom', 'reverence'],
  ['isaiah96', 'midnight', 'reverence'],
  ['glory', 'heirloom', 'reverence'],
  ['emmanuel', 'heirloom', 'reverence'],
  ['joyworld', 'heirloom', 'reverence'],
  ['silent', 'midnight', 'reverence'],
].map(([id, frame, mood]) => Object.freeze({ id, frame, mood }));
const PHOTO_CARD_STYLE_BY_ID = new Map(PHOTO_CARD_STYLES.map((style) => [style.id, style]));
const TABLE_MOODS = ['reverence', 'santa', 'nostalgia'];
if (PHOTO_CARD_STYLE_BY_ID.size !== PHOTO_CARD_STYLES.length || PHOTO_CARD_STYLES.some((style) => PHOTO_CARD_FRAMES.includes(style.id)
  || !PHOTO_CARD_FRAMES.includes(style.frame) || !TABLE_MOODS.includes(style.mood) || !/^[a-z0-9-]{1,40}$/.test(style.id))) {
  throw new Error('PHOTO_CARD_STYLES: each id once, none a frame, each with one of the frames and one of the moods');
}
const PHOTO_CARD_CAPTION_LIMIT = 42;
// The shapes a photo card's photo is cropped to on the device (width to height); the server checks the stored
// photo is one of them, within PHOTO_CARD_SHAPE_SLACK.
const PHOTO_CARD_SHAPES = [{ id: 'portrait', w: 4, h: 5 }, { id: 'square', w: 1, h: 1 }, { id: 'landscape', w: 4, h: 3 }];
const PHOTO_CARD_SHAPE_SLACK = 0.02;
// The year-round photo card (founder, December 13, 2026; docs/product/card-improvements-2026-11-28/
// server-everyday-photo-fields.md): the same card, the sender's own photo in one of the three plain frames with a line
// of their own, for any day of the year. A design of its own, never `christmas-2026-photo` and never in DESIGNS: it
// has no decorated style, lies on the cream envelope, and is told apart on a read by the new fields kindFields adds,
// as a thank-you card is. It can be sent from January 1, 2027 where the sender lives, with no end, behind
// CARD_EVERYDAY. Like the Christmas one it never travels and has no public page, share picture or video; it stands on
// no mantel. The website serves one stock picture at its address (photo-card.jpg, 960 × 1056) for lists and for apps
// from before it; `caption` is what they print under it.
const EVERYDAY_PHOTO_CARD = Object.freeze({
  id: 'photo-card', number: null, caption: 'A note for you', paper: '#f7f0e2', collection: null, height: 1056,
  slug: null, table: '#3b4c6e', mood: 'nostalgia',
});
const EVERYDAY_PHOTO = Object.freeze({ kind: 'photo', name: 'photo card', plural: 'photo cards', envelope: 'cream',
  entry: 'Send a photo card', subject: 'A photo card', replySubject: 'A reply to a photo card', tag: 'photo_card',
  opens_on: '2027-01-01', closes_on: null });
const isEverydayPhotoDesign = (id) => String(id || '') === EVERYDAY_PHOTO_CARD.id;
/** Whether this design's front is the sender's own photo: the Christmas photo card, or the year-round one. */
const isPhotoCardDesign = (id) => String(id || '') === PHOTO_CARD.id || isEverydayPhotoDesign(id);
/** What GET /cards tells the apps of the photo card (`photo_card`). */
const photoCardControls = () => ({ design: PHOTO_CARD.id, frames: PHOTO_CARD_FRAMES, default_frame: PHOTO_CARD_FRAMES[0],
  caption_limit: PHOTO_CARD_CAPTION_LIMIT, shapes: PHOTO_CARD_SHAPES,
  // The decorated styles' ids, in the studio's order, after the three frames. Apps from before them never read it.
  styles: PHOTO_CARD_STYLES.map((style) => style.id) });
/** Whether a photo this wide and high is one of the photo card's shapes. */
function photoCardShape(width, height) {
  const ratio = Number(width) / Number(height);
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  return PHOTO_CARD_SHAPES.find((shape) => Math.abs(ratio / (shape.w / shape.h) - 1) <= PHOTO_CARD_SHAPE_SLACK) || null;
}
/**
 * A photo card's front as a send gives it ({ frame, style, caption }): with a `style`, one of PHOTO_CARD_STYLES and the
 * frame the style's own, whatever frame was sent (none is needed); without one, the frame one of the three. The caption
 * optional, on one line, spaces folded and trimmed, at most PHOTO_CARD_CAPTION_LIMIT letters. { front: { frame, caption } }
 * or { front: { frame, style, caption } } (caption '' for none), or { refusal: 'CARD_FRONT_STYLE_UNKNOWN' |
 * 'CARD_FRONT_FRAME_UNKNOWN' | 'CARD_FRONT_CAPTION_TOO_LONG' }.
 */
function cleanFront(raw, { plain = false } = {}) {
  const asked = typeof raw?.style === 'string' && raw.style ? raw.style : null;
  // `plain` (the year-round photo card): the three frames alone, so any style is one it doesn't have.
  const style = asked && !plain ? PHOTO_CARD_STYLE_BY_ID.get(asked) : null;
  if (asked && !style) return { refusal: 'CARD_FRONT_STYLE_UNKNOWN' };
  const frame = style ? style.frame : (typeof raw?.frame === 'string' ? raw.frame : '');
  if (!PHOTO_CARD_FRAMES.includes(frame)) return { refusal: 'CARD_FRONT_FRAME_UNKNOWN' };
  // eslint-disable-next-line no-control-regex
  const caption = typeof raw.caption === 'string' ? raw.caption.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if ([...caption].length > PHOTO_CARD_CAPTION_LIMIT) return { refusal: 'CARD_FRONT_CAPTION_TOO_LONG' };
  return { front: { frame, ...(style ? { style: style.id } : {}), caption } };
}
/** The table a photo card's front opens on when it isn't the photo card's own (nostalgia): a style's; else null. */
function photoCardMood(front) {
  const mood = PHOTO_CARD_STYLE_BY_ID.get(String(front?.style || ''))?.mood;
  return mood && mood !== PHOTO_CARD.mood ? mood : null;
}

// "Pick a card" prints a verse card's whole verse under the card, and the Android app makes every card of a collection
// small enough to leave room for the longest verse in it. So the list "Pick a card" reads (GET /api/mailbox/cards)
// carries that text only for a verse no longer than Matthew 2:11, the longest of 59–67: no card shows smaller there than
// before 68–89 came (design review, 2026-11-21). A longer passage shows its reference under the card and is read on the
// picture. An opened card's "Read the verse" (cardView) and the public card pages still carry every verse whole.
const PICK_A_CARD_VERSE_MAX = VERSES.get('matthew-2-11').length;
function pickACardDesign(design) {
  const listed = { ...design, credit: listedCredit(design) };
  if (!design.verse || design.verse.length <= PICK_A_CARD_VERSE_MAX) return listed;
  const { verse, ...rest } = listed;
  return rest;
}

// Where a person chooses a picture, it says who or what made it, in the line every app already shows beside a museum
// painting: the artist, the date and the museum, or that the picture was made with AI (people noticed, and nothing said
// so; December 21, 2026). Not on a card someone was sent, which keeps only a painting's own credit (cardView).
const MADE_WITH_AI = 'Picture made with AI';
function listedCredit(design) {
  return design.credit || MADE_WITH_AI;
}

// When a card comes: with the next morning's mail, the next morning sealed until Christmas, or on Christmas morning.
// A card to someone not on Pantopus comes when they open the email (`now`), sealed until Christmas or not.
const PERSON_ARRIVALS = ['next_morning', 'sealed_christmas', 'christmas_morning'];
const EMAIL_ARRIVALS = ['now', 'sealed_christmas'];
// A person's choices while the card round of November 28, 2026 is on (GET /cards arrivals.person_all): Right away
// too, second, after the morning mail. Apps from before it read PERSON_ARRIVALS and never see it.
const PERSON_ARRIVALS_ALL = ['next_morning', 'now', 'sealed_christmas', 'christmas_morning'];
// Every choice a card by email has for apps that word them all (founder, November 15): the three a person has, its email
// going at the sender's 7 a.m. (the person's time zone isn't known), and Right away. Older apps get EMAIL_ARRIVALS.
const EMAIL_ARRIVALS_ALL = ['next_morning', 'sealed_christmas', 'christmas_morning', 'now'];

// ---- Thank-you cards (the card round, Wave 5; docs/product/card-improvements-2026-11-28/CONTRACT-wave5.md) ----
// Twelve of the founder's pictures in two collections of their own, after every Christmas collection: the Christmas
// thank-you cards (December 26 to January 15 where the sender lives) and the year-round ones (from January 1, no end,
// behind CARD_EVERYDAY). A thank-you card is a card like any other on the wire (the same tag, routes, stamps, photo,
// voice, list, email, link, replies); it is told apart by its design and by the new fields kindFields adds to a read.
// They are NOT in DESIGNS or COLLECTIONS: every field an app from before this reads stays Christmas alone and says
// what it says today, so for those apps cards still end on December 31. A thank-you card never travels, has no share
// video and stands on no mantel. The founder's twelve pictures are square (960 high at 960 px wide). On 2026-11-28
// the founder added fifteen museum paintings (13–27), first in each collection, ahead of the eight and the four.
const THANK_YOU = Object.freeze({ kind: 'thank_you', name: 'thank-you card', plural: 'thank-you cards', envelope: 'cream',
  entry: 'Send a thank-you card', subject: 'A thank-you card', replySubject: 'A reply to a thank-you card', tag: 'thank_you' });
const CHRISTMAS_WORDS = Object.freeze({ name: 'Christmas card', plural: 'Christmas cards' });
const thankYouIdOf = (number) => `thank-you-${String(number).padStart(2, '0')}`;
const THANK_YOU_COLLECTIONS = [
  { id: 'thank-you-christmas', name: 'Thank You', short: 'Thank You', slug: 'thank-you-christmas',
    line: 'For the gift, the dinner, the welcome.', numbers: [13, 14, 15, 16, 17, 18, 19, 1, 2, 3, 4, 5, 6, 7, 8], pick: 1,
    opens_on: '2026-12-26', closes_on: '2027-01-15', everyday: false },
  { id: 'thank-you', name: 'Thank You', short: 'Thank You', slug: 'thank-you',
    line: 'For any kindness, any time of year.', numbers: [20, 21, 22, 23, 24, 25, 26, 27, 9, 10, 11, 12], pick: 12,
    opens_on: '2027-01-01', closes_on: null, everyday: true },
].map(({ numbers, pick, ...collection }) => {
  if (!numbers.includes(pick)) throw new Error(`Collection ${collection.id}: its pick ${pick} must be one of its own cards`);
  return { ...collection, designs: numbers.map(thankYouIdOf), pick: thankYouIdOf(pick) };
});
const THANK_YOU_DESIGNS = [
  ['It was just what I wanted.', 'it-was-just-what-i-wanted', '#704b51'],
  ['Thank you for having us.', 'thank-you-for-having-us', '#6e4b30'],
  ['Thank you for the warmest welcome.', 'thank-you-for-the-warmest-welcome', '#2c4071'],
  ['Here’s to you. Thank you.', 'heres-to-you-thank-you', '#704b51'],
  ['Thinking of your kindness.', 'thinking-of-your-kindness', '#3b4c6e'],
  ['Thank you for a beautiful dinner.', 'thank-you-for-a-beautiful-dinner', '#6e4b30'],
  ['A little note to say thank you.', 'a-little-note-to-say-thank-you', '#6e4b30'],
  ['Thank you. It’s already a favorite.', 'thank-you-its-already-a-favorite', '#704b51'],
  ['Thank you for a lovely afternoon.', 'thank-you-for-a-lovely-afternoon', '#3b4c6e'],
  ['Thanks for the company.', 'thanks-for-the-company', '#6e4b30'],
  ['Thank you. It didn’t last the day.', 'thank-you-it-didnt-last-the-day', '#6e4b30'],
  ['Thank you for being next door.', 'thank-you-for-being-next-door', '#2c4071'],
  // 13–27: the museum paintings (founder, 2026-11-28), 960 × 1024 like the Christmas ones, each with its `credit`.
  ['Thank you for the tea, and the talk.', 'thank-you-for-the-tea-and-the-talk', '#3b4c6e', 'Mary Cassatt · 1890–91 · National Gallery of Art'],
  ['Thank you. We ate every bit.', 'thank-you-we-ate-every-bit', '#6e4b30', 'Luis Meléndez · c. 1770 · National Gallery of Art'],
  ['A small thank-you on a cold day.', 'a-small-thank-you-on-a-cold-day', '#3b4c6e', 'Ohara Koson · 1900–1930 · Rijksmuseum'],
  ['Thank you for thinking of me.', 'thank-you-for-thinking-of-me', '#704b51', 'Anna Ancher · 1909 · SMK, National Gallery of Denmark'],
  ['Thank you for a beautiful table.', 'thank-you-for-a-beautiful-table', '#6e4b30', 'Henri Fantin-Latour · 1866 · The Metropolitan Museum of Art'],
  ['Thank you. You shouldn’t have.', 'thank-you-you-shouldnt-have', '#704b51', 'Ambrosius Bosschaert · 1606 · Cleveland Museum of Art'],
  ['Thank you for letting me help.', 'thank-you-for-letting-me-help', '#6e4b30', 'Carl Larsson · Nationalmuseum, Stockholm'],
  ['Thank you, with all my heart.', 'thank-you-with-all-my-heart', '#6e4b30', 'Vincent van Gogh · 1890 · The Metropolitan Museum of Art'],
  ['Thank you. You made my week.', 'thank-you-you-made-my-week', '#2c4071', 'Vincent van Gogh · 1890 · The Metropolitan Museum of Art'],
  ['Thank you. These are for you.', 'thank-you-these-are-for-you', '#704b51', 'Ambrosius Bosschaert the Elder · 1621 · National Gallery of Art'],
  ['Thank you for the quiet hour.', 'thank-you-for-the-quiet-hour', '#3b4c6e', 'Claude Monet · 1899 · National Gallery of Art'],
  ['Thank you for the day in your garden.', 'thank-you-for-the-day-in-your-garden', '#6e4b30', 'Claude Monet · 1873 · National Gallery of Art'],
  ['Thank you. They’re still blooming.', 'thank-you-theyre-still-blooming', '#2c4071', 'Claude Monet · 1880 · National Gallery of Art'],
  ['Thank you for the flowers.', 'thank-you-for-the-flowers', '#704b51', 'Claude Monet · 1864 · Cleveland Museum of Art'],
  ['Thank you for breakfast, and everything.', 'thank-you-for-breakfast-and-everything', '#6e4b30', 'Carl Larsson · 1895 · Nationalmuseum, Stockholm'],
].map(([caption, slug, table, credit], index) => {
  const id = thankYouIdOf(index + 1);
  return { id, number: null, caption, paper: '#f7f0e2',
    collection: THANK_YOU_COLLECTIONS.find((collection) => collection.designs.includes(id)).id,
    height: credit ? 1024 : 960, slug, table, mood: 'nostalgia', ...(credit ? { credit } : {}) };
});
const THANK_YOU_BY_ID = new Map(THANK_YOU_DESIGNS.map((design) => [design.id, design]));
const isThankYouDesign = (id) => THANK_YOU_BY_ID.has(String(id || ''));
/** Whether this piece (or its card) is a thank-you card. */
const isThankYou = (mail) => isThankYouDesign((mail?.mail_extracted?.card || mail)?.design);
/** A collection as the apps read it (the shape of COLLECTIONS, with the days it is open). */
const thankYouCollectionView = ({ everyday: _everyday, ...collection }) => collection;
/** The thank-you collections there are now: none while the round is off, the year-round one only with CARD_EVERYDAY. */
function thankYouCollections() {
  if (!cardImprovementsOn()) return [];
  return THANK_YOU_COLLECTIONS.filter((collection) => !collection.everyday || cardEverydayOn());
}
// A collection's days in this time zone: 'open', or 'before' / 'after' them.
function collectionWindow(collection, timeZone, now = new Date()) {
  const here = DateTime.fromJSDate(now, { zone: timeZone });
  if (here < DateTime.fromISO(collection.opens_on, { zone: timeZone }).startOf('day')) return 'before';
  if (collection.closes_on && here >= DateTime.fromISO(collection.closes_on, { zone: timeZone }).plus({ days: 1 }).startOf('day')) return 'after';
  return 'open';
}
/** The thank-you collections a person in this time zone can send from now. */
function thankYouOpen(timeZone, now = new Date()) {
  return thankYouCollections().filter((collection) => collectionWindow(collection, timeZone, now) === 'open');
}
/**
 * Whether a thank-you design can be sent from this time zone now: 'open'; 'closed' once its collection's days are
 * over; 'unknown' before they begin, while its collection doesn't exist (CARD_EVERYDAY, the round's switch), and for
 * anything that isn't a thank-you design: nothing about it is in any answer yet, so it is no design at all.
 */
function thankYouSendable(id, timeZone, now = new Date()) {
  const design = THANK_YOU_BY_ID.get(String(id || ''));
  const collection = design && thankYouCollections().find((c) => c.id === design.collection);
  if (!collection) return 'unknown';
  const window = collectionWindow(collection, timeZone, now);
  if (window === 'open') return 'open';
  return window === 'after' ? 'closed' : 'unknown';
}
/**
 * Whether the year-round photo card can be sent from this time zone now: from January 1, 2027 there, with no end,
 * while CARD_EVERYDAY is on (which counts only while the card round is on). Before that, and while the switch is off,
 * nothing about it is in any answer and its design is unknown to the send routes.
 */
function everydayPhotoOpen(timeZone, now = new Date()) {
  return cardEverydayOn() && collectionWindow(EVERYDAY_PHOTO, timeZone, now) === 'open';
}
/** Whether any card can be sent from this time zone now: a Christmas card, a thank-you card or the year-round photo card. */
function sendingOpen(timeZone, now = new Date()) {
  return seasonOpen(timeZone, now) || thankYouOpen(timeZone, now).length > 0 || everydayPhotoOpen(timeZone, now);
}
/** What a thank-you card sent in this year prints under its picture. */
const thankYouStrip = (year) => `THANK YOU, ${year}`;
/**
 * The kind a card is, with its words: its occasion's (services/cardOccasions), THANK_YOU, EVERYDAY_PHOTO, or null for a
 * Christmas card (which has no kind). The occasion a card says it is for comes first: a New Year card may carry a
 * painting the Christmas cards have too. A design id alone works for a picture only one kind has.
 */
const kindOf = (cardOrDesign) => {
  const id = cardOrDesign?.design || cardOrDesign;
  const occasion = cardOccasions.occasionOf(cardOrDesign?.occasion || cardOccasions.ownDesign(id)?.occasion);
  if (occasion) return occasion;
  return isThankYouDesign(id) ? THANK_YOU : isEverydayPhotoDesign(id) ? EVERYDAY_PHOTO : null;
};
// The strip: the short line a card prints under its picture, which the apps print as sent (front, back footer, link
// page, share picture). A card of a kind has one by default, from the year it was sent: "THANK YOU, 2027" on a
// thank-you card, the year alone ("2027") on the year-round photo card, an occasion's own words and the year it is for
// ("HAPPY NEW YEAR, 2027", cardOccasions). A card may also carry one of its own
// (`mail_extracted.card.strip`, the server's alone), which then is what every read says: so a later change here can
// give a card another strip (an occasion's) and no app changes. A Christmas card without one has no `strip` on its
// reads and is drawn as ever.
const STRIP_LIMIT = 40;
// An occasion for any day ("HAPPY BIRTHDAY") has no year of its own to print.
const defaultStrip = (kind, year) => (kind === THANK_YOU ? thankYouStrip(year)
  : kind.strip ? (kind.year ? `${kind.strip}, ${year}` : kind.strip) : String(year));
function stripOf(card) {
  const own = typeof card?.strip === 'string' ? card.strip.replace(/\s+/g, ' ').trim() : '';
  if (own) return [...own].slice(0, STRIP_LIMIT).join('');
  const kind = kindOf(card);
  return kind ? defaultStrip(kind, card.year || SEASON.year) : null;
}
/**
 * GET /cards `photo_card_everyday`: what the apps need to offer the year-round photo card now, or null while it can't
 * be sent (everydayPhotoOpen). `only`: Christmas cards are closed, so this and the thank-you cards are all there is.
 */
function everydayPhotoControls(timeZone, now = new Date()) {
  if (!everydayPhotoOpen(timeZone, now)) return null;
  const { id, caption, paper, height, table, mood } = EVERYDAY_PHOTO_CARD;
  return {
    only: !seasonOpen(timeZone, now), entry: EVERYDAY_PHOTO.entry, name: EVERYDAY_PHOTO.name, plural: EVERYDAY_PHOTO.plural,
    design: id, caption, paper, height, table, mood,
    frames: PHOTO_CARD_FRAMES, default_frame: PHOTO_CARD_FRAMES[0], styles: [],
    caption_limit: PHOTO_CARD_CAPTION_LIMIT, shapes: PHOTO_CARD_SHAPES,
    strip: defaultStrip(EVERYDAY_PHOTO, DateTime.fromJSDate(now, { zone: timeZone }).year), envelope: EVERYDAY_PHOTO.envelope,
    opens_on: EVERYDAY_PHOTO.opens_on, closes_on: EVERYDAY_PHOTO.closes_on,
    // Nothing sealed, as thank-you cards. A link goes when its sender shares it.
    arrivals: { person: ['next_morning', 'now'], email: ['next_morning', 'now'], link: ['now'] },
  };
}
/** The public list's `photo_card_everyday` (GET /cards/designs): there while CARD_EVERYDAY is on, `open` by `timeZone`. */
function everydayPhotoPublic(timeZone, now = new Date()) {
  if (!cardEverydayOn()) return null;
  return { design: EVERYDAY_PHOTO_CARD.id, entry: EVERYDAY_PHOTO.entry, name: EVERYDAY_PHOTO.name, plural: EVERYDAY_PHOTO.plural,
    caption: EVERYDAY_PHOTO_CARD.caption, envelope: EVERYDAY_PHOTO.envelope,
    opens_on: EVERYDAY_PHOTO.opens_on, closes_on: EVERYDAY_PHOTO.closes_on, open: everydayPhotoOpen(timeZone, now) };
}
/**
 * GET /cards `thank_you`: what the apps need to offer a thank-you card now, or null while none can be sent. `only`:
 * Christmas cards are closed, so the entry reads `entry` and Pick a card shows these collections alone.
 */
function thankYouControls(timeZone, now = new Date()) {
  const open = thankYouOpen(timeZone, now);
  if (!open.length) return null;
  const ids = new Set(open.flatMap((collection) => collection.designs));
  return {
    only: !seasonOpen(timeZone, now), entry: THANK_YOU.entry, name: THANK_YOU.name, plural: THANK_YOU.plural,
    strip: thankYouStrip(DateTime.fromJSDate(now, { zone: timeZone }).year), envelope: THANK_YOU.envelope,
    // The last day one can be sent here; null while a collection with no end is open.
    closes_on: open.some((collection) => !collection.closes_on) ? null
      : open.map((collection) => collection.closes_on).sort().pop(),
    collections: open.map(thankYouCollectionView),
    designs: THANK_YOU_DESIGNS.filter((design) => ids.has(design.id)).map((design) => ({ ...design, credit: listedCredit(design) })),
    // Nothing sealed: thank-you cards open after Christmas morning. A link goes when its sender shares it.
    arrivals: { person: ['next_morning', 'now'], email: ['next_morning', 'now'], link: ['now'] },
  };
}
/** The public list's `thank_you` (GET /cards/designs): every collection there is, with whether it is open by `timeZone`. */
function thankYouPublic(timeZone, now = new Date()) {
  const collections = thankYouCollections();
  if (!collections.length) return null;
  const ids = new Set(collections.flatMap((collection) => collection.designs));
  return {
    collections: collections.map((collection) => ({ ...thankYouCollectionView(collection),
      open: collectionWindow(collection, timeZone, now) === 'open' })),
    designs: THANK_YOU_DESIGNS.filter((design) => ids.has(design.id)).map((design) => ({ ...design, credit: listedCredit(design) })),
  };
}
/**
 * What a read of a thank-you card adds to tell it from a Christmas card (which has none of these): what it is, what
 * to call it, what to print under its picture (with the year it was sent) and the envelope it lies on. `short`: only
 * what it is and its name, for the rows that list cards.
 */
function kindFields(card, { short = false } = {}) {
  const kind = kindOf(card);
  // The year-round photo card is one too ("photo", "photo card", the year alone, the cream envelope). A Christmas card
  // has no kind; it has a `strip` only if it carries one of its own (stripOf), which none does today.
  if (!kind) return !short && stripOf(card) ? { strip: stripOf(card) } : {};
  return { kind: kind.kind, name: cardOccasions.ownDesign(card?.design)?.name || kind.name,
    ...(short ? {} : { strip: stripOf(card), envelope: kind.envelope }) };
}
/** What to call this card, one and several: "Christmas card(s)", "thank-you card(s)" or "photo card(s)" (a design id works too). */
const cardWords = (cardOrDesign) => kindOf(cardOrDesign) || CHRISTMAS_WORDS;
/** A card's subject as its piece carries it, and the subject of a reply to it. */
const subjectOf = (cardOrDesign) => kindOf(cardOrDesign)?.subject || SUBJECT;
const replySubjectOf = (cardOrDesign) => kindOf(cardOrDesign)?.replySubject || REPLY_SUBJECT;
/** The tag beside CARD_TAG on a card's row: the season's on a Christmas card, its kind's on any other. */
const tagOf = (cardOrDesign) => kindOf(cardOrDesign)?.tag || SEASON.tag;
/** The collection a design is from, among the Christmas ones and the thank-you ones (for "Help me write it"). */
const collectionOf = (design) => COLLECTIONS.find((c) => c.id === design?.collection)
  || THANK_YOU_COLLECTIONS.find((c) => c.id === design?.collection) || null;

/** Any picture a Christmas card can be drawn from, a retired one too (cards already sent with it), by its id. */
function designById(id) {
  return DESIGN_BY_ID.get(String(id || '')) || null;
}
/** A picture anyone can pick now (a new card, the AI's cards, a link into Pick a card): never a retired one. */
function pickableDesign(id) {
  const design = designById(id);
  return design && !RETIRED_NUMBERS.has(design.number) ? design : null;
}
/**
 * The design a stored card is drawn from: one of the season's pictures, or the photo card. Reading a card uses this
 * one, whatever the round's switch says, so a photo card already sent stays readable; designById stays the catalog
 * alone, for everything a photo card never has (a public page, a share picture, a video, an email picture, a journey).
 */
function designOf(id) {
  if (isEverydayPhotoDesign(id)) return EVERYDAY_PHOTO_CARD;
  return isPhotoCardDesign(id) ? PHOTO_CARD : pictureDesign(id);
}
/**
 * A design whose own picture may show before a card is opened (its email's picture, its link's page): a catalog card,
 * a thank-you card or one of an occasion's own. Never the photo card, whose front is the sender's own photo.
 */
function pictureDesign(id) {
  return THANK_YOU_BY_ID.get(String(id || '')) || cardOccasions.ownDesign(id) || designById(id);
}

// ---- Cards for other days than Christmas (services/cardOccasions: the rows, their days and their words) ----

/** One of an occasion's pictures, with the line it prints there; null when this occasion doesn't have it. */
function occasionDesign(occasion, id) {
  const row = occasion?.designs.find((design) => design.id === String(id || ''));
  const design = row && pictureDesign(row.id);
  return design ? { ...design, caption: row.caption, ...(row.new_year ? { new_year: row.new_year } : {}), ...(row.sealed_day ? { sealed_day: row.sealed_day } : {}) } : null;
}
/**
 * An occasion's card with its sender's own picture on the front (services/guestCardPhoto): the year-round photo card's
 * design, on the table this occasion's cards lie on. The line under the picture is its sender's, so it has none here.
 */
const ownPictureDesign = (occasion) => ({ ...EVERYDAY_PHOTO_CARD, caption: null,
  table: pictureDesign(occasion?.designs[0]?.id)?.table || EVERYDAY_PHOTO_CARD.table });
/**
 * The public list's `occasions` (GET /cards/designs): each with its pictures, and whether it can be sent by `timeZone`.
 * `photo`: its front can also be the sender's own picture, and how one is made.
 */
function occasionsPublic(timeZone, now = new Date(), { photo = false } = {}) {
  return cardOccasions.occasions().map((occasion) => {
    const { kind, slug, name, plural, entry, envelope, opens_on, closes_on, sealed_day, sealed_hour } = occasion;
    const year = occasion.year || DateTime.fromJSDate(now, { zone: timeZone }).year;
    return { kind, slug, name, plural, entry, envelope, year, strip: defaultStrip(occasion, year), opens_on, closes_on, sealed_day, sealed_hour,
      // How many days ahead its sender may choose the day it opens, and whether it can carry their new address.
      ...(occasion.pick_days ? { pick_days: occasion.pick_days } : {}), ...(occasion.address ? { address: true } : {}),
      // How many letters its sender may say what it's for in, written under the picture in place of its line.
      ...(occasion.own_words ? { own_words: occasion.own_words } : {}),
      open: cardOccasions.sendingWindow(occasion, timeZone, now) === 'open',
      ...(photo && occasion.photo !== false ? { photo: { design: EVERYDAY_PHOTO_CARD.id, paper: EVERYDAY_PHOTO_CARD.paper, table: ownPictureDesign(occasion).table, mood: EVERYDAY_PHOTO_CARD.mood,
        frames: PHOTO_CARD_FRAMES, default_frame: PHOTO_CARD_FRAMES[0], styles: [], caption_limit: PHOTO_CARD_CAPTION_LIMIT, shapes: PHOTO_CARD_SHAPES } } : {}),
      designs: occasion.designs.map((row) => occasionDesign(occasion, row.id))
        .map((design) => ({ id: design.id, number: design.number, caption: design.caption, paper: design.paper, table: design.table, mood: design.mood, credit: listedCredit(design),
          ...(design.sealed_day ? { sealed_day: design.sealed_day } : {}) })) };
  });
}
/** A card that opens on the website alone, on its link's page: an occasion's. It can't be saved to a mailbox. */
const isWebOnly = (mail) => Boolean(mail?.mail_extracted?.card?.occasion);

function isCard(mail) {
  return Boolean(mail?.mail_extracted?.card?.design);
}

/** Whether this piece is a reply to a card (its server-written `card_reply` names the card). */
function isReply(mail) {
  return Boolean(mail?.mail_extracted?.card_reply?.card_id);
}

/** A UUID (version 5, variant 8, as the gig-completion File ids) from these parts, the same parts always the same. */
function uuidOf(parts) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

/**
 * The row id of the one reply a card can have (memories contract section 6): made from the card's id alone, so the
 * database refuses a second reply to the same card, whatever request it came from.
 */
function replyRowId(cardId) {
  return uuidOf(['holiday_card_reply_v1', String(cardId).toLowerCase()]);
}

/** What a reply asked for, as one digest: the card it answers, its note and its signature. */
function replyDigest({ cardId, message, signature = null }) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(['holiday_card_reply_v1', String(cardId).toLowerCase(), message, ...(signature ? [signature] : [])]))
    .digest('hex');
}

/**
 * The row id of the card one send stores (POST /api/mailbox/cards with a `request_id`): the same sender and request ID
 * always give the same id, so the database refuses a second card for one send, however it's repeated. Formatted as the
 * gig-completion File ids are (services/s3Service).
 */
function requestRowId(senderId, requestId) {
  return uuidOf(['holiday_card_v1', String(senderId), String(requestId).toLowerCase()]);
}

/**
 * A card sent by link (launch key card_table): the token its link carries, made from its id and the server's secret (the
 * same one as services/mailEnclosures, under its own label), so its sender can ask for the link again while the Mail row
 * keeps only the token's hash. Empty when the server has no secret.
 */
function cardLinkToken(mailId, label = 'card-link') {
  const secret = process.env.MAIL_ENCLOSURE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!secret) return '';
  return crypto.createHmac('sha256', secret).update(`pantopus:${label}:v1:${mailId}`).digest('base64url');
}

/**
 * A card by email's token, made the same way under its own label, so a retry of its email (services/cardEmail) carries
 * the same link as the first try. Empty when the server has no secret.
 */
function cardEmailToken(mailId) {
  return cardLinkToken(mailId, 'card-email');
}

// ---- A card by email's email (services/cardEmail) ----
// The Mail row of a card by email keeps where its email is in mail_extracted.card.email: { state, tries, at, sent_at,
// send_at }. `state` is 'scheduled' until `send_at` (its 7 a.m. or Christmas morning), 'sending' while a try runs, 'sent'
// once the mail server took it, 'failed' after a try didn't go. Cards sent before this was kept have none and are read as
// emailed. A link goes to no address, so it has none.
const EMAIL_TRIES = 5;
const EMAIL_GIVE_UP_MS = 60 * 60 * 1000;

/** Where a card's email is: null (it went, or the card has no email record), 'retrying', or 'failed'. */
function emailTrouble(mail, now = new Date()) {
  const email = mail?.mail_extracted?.card?.email;
  if (!email || email.state === 'sent' || email.state === 'scheduled' || !mail.escrow_status) return null;
  // Its first try runs as it's sent (or as it's due); a card still sending a while later lost its try, which the job
  // picks up.
  if (email.state === 'sending' && !(Number(email.tries) > 0)
    && now.getTime() - Date.parse(email.at || mail.created_at) < 10 * 60 * 1000) return null;
  // Given up an hour after the email was due (as it was sealed, or its 7 a.m.), even if the job isn't running.
  const old = now.getTime() - Date.parse(email.send_at || mail.created_at) >= EMAIL_GIVE_UP_MS;
  return Number(email.tries) >= EMAIL_TRIES || old ? 'failed' : 'retrying';
}

/**
 * The picture at the top of a card's email and of its look (services/emailService cardWaitingEmailContent), as a path
 * on the website: the front the sender picked, lying on its open envelope (the picture's link preview, 1200x630 JPEG,
 * which every mail client draws), or the sealed envelope for a card sealed until Christmas (founder, November 16: the
 * stock picture may show before they join; never the note, signature, own photo or voice). A design this server doesn't
 * know gets the sealed envelope too. Answers { path, alt, caption }.
 */
function emailPicture({ design, sealed }) {
  // The year-round photo card: its stock picture on the open cream envelope, never the sender's photo and never the
  // red sealed envelope (nothing about it is sealed). No caption: the picture is not this card's own front.
  if (isEverydayPhotoDesign(design)) {
    return { path: `/holiday-cards/share/${EVERYDAY_PHOTO_CARD.id}-link.jpg`, alt: 'A photo card on a cream envelope', caption: null };
  }
  const picked = sealed ? null : pictureDesign(design);
  if (!picked) return { path: '/holiday-cards/share/sealed-link.jpg', alt: 'A sealed red envelope with a gold wax seal', caption: null };
  const called = isThankYouDesign(picked.id) ? 'A thank-you card' : 'A Christmas card';
  return { path: `/holiday-cards/share/${picked.id}-link.jpg`, alt: `${called}: ${picked.caption}`, caption: picked.caption };
}

/** Whether a card's email went out (or it never kept a record, before this was kept). */
function emailWent(mail) {
  const email = mail?.mail_extracted?.card?.email;
  return !email || email.state === 'sent';
}

/** Whether this card went out as a link: it waits like a card by email, for whoever opens it first. */
function isByLink(mail) {
  return Boolean(mail?.mail_extracted?.card?.by_link);
}

/** What a send asked for, as one digest: the same request ID with other content asks for another card. */
function requestDigest({ design, message, arrival, toUserId, toEmail, signature = null, media = null, travel = false, toName = null, front = null, occasion = null, sealed = false, opensDay = null, address = null, ownWords = null, blessing = null }) {
  // A signed card's strokes count too, and a card's own photo and voice (their ids and the photo's description),
  // whether it travels (card_travel), and the name on a link's envelope; a card without them has the digest it always had.
  const parts = [design, message, arrival, toUserId || null, toEmail || null, ...(signature ? [signature] : []),
    ...(media ? [{ media }] : []), ...(travel ? [{ travel: true }] : []), ...(toName ? [{ to_name: toName }] : []),
    // A photo card's frame and line; a card without them has the digest it always had. An occasion's card, its
    // occasion, whether it's sealed until the day, the day its sender chose, the new address on it and what it says it's for.
    ...(front ? [{ front }] : []),
    ...(occasion ? [{ occasion, sealed, ...(opensDay ? { opensDay } : {}), ...(address ? { address } : {}), ...(ownWords ? { ownWords } : {}), ...(blessing ? { blessing } : {}) }] : [])];
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * When this card's seal lifts (an ISO string), or null when it has none. One sealed until a day (`sealed_day`, an
 * occasion's) opens on that day at its hour (`sealed_hour`; midnight on a card from before there was one) where its reader
 * is, so with their time zone it is that moment; without one, its sender's (`sealed_until`), as for every other card.
 */
function sealLifts(card, timeZone = null) {
  return (card?.sealed_day && timeZone && cardOccasions.dayOpens(card.sealed_day, timeZone, card.sealed_hour || 0)) || card?.sealed_until || null;
}

/** Whether this card is still sealed for a reader in this time zone: its note stays on the server until it lifts. */
function isSealed(mail, now = new Date(), timeZone = null) {
  const until = sealLifts(mail?.mail_extracted?.card, timeZone);
  return Boolean(until) && Date.parse(until) > now.getTime();
}

// The sender's own signature beside FROM (design plan 8.2, launch key card_table): their name signed with a finger,
// kept as a few pen strokes in a 400 × 100 box (x to the right, y down, whole numbers; each stroke [x, y, x, y, ...],
// a dot is one point). It is stored with the note in the card's private copy, never in the Mail row, so like the note
// it waits while the card is sealed. Never logged, and never put in a share picture's name or a public page. Apps
// that don't read it set the first name in the pen, as before.
const SIGNATURE_BOX = { w: 400, h: 100 };
const SIGNATURE_MAX_BYTES = 2048;
const SIGNATURE_MAX_STROKES = 40;

/**
 * A signature as a send gives it, checked: { signature } (null when there is none), or { refusal: code } when it
 * can't be kept: CARD_SIGNATURE_INVALID (not strokes in the box) or CARD_SIGNATURE_TOO_LONG (over 2 KB as stored).
 */
function cleanSignature(raw) {
  if (raw === undefined || raw === null) return { signature: null };
  const invalid = { refusal: 'CARD_SIGNATURE_INVALID' };
  if (typeof raw !== 'object' || raw.w !== SIGNATURE_BOX.w || raw.h !== SIGNATURE_BOX.h) return invalid;
  const { strokes } = raw;
  if (!Array.isArray(strokes) || !strokes.length || strokes.length > SIGNATURE_MAX_STROKES) return invalid;
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length % 2) return invalid;
    for (let i = 0; i < stroke.length; i += 1) {
      const v = stroke[i];
      if (!Number.isInteger(v) || v < 0 || v > (i % 2 ? SIGNATURE_BOX.h : SIGNATURE_BOX.w)) return invalid;
    }
  }
  const signature = { w: SIGNATURE_BOX.w, h: SIGNATURE_BOX.h, strokes: strokes.map((stroke) => [...stroke]) };
  if (Buffer.byteLength(JSON.stringify(signature)) > SIGNATURE_MAX_BYTES) return { refusal: 'CARD_SIGNATURE_TOO_LONG' };
  return { signature };
}

/** The new address a "We've moved" card's private stored copy keeps (cardOccasions `address`), or null: never in the Mail row. */
function newAddressOf(payload) {
  const address = payload?.body?.payload?.new_address;
  return typeof address === 'string' && address ? address : null;
}

/** What a card for any occasion is for, in its sender's words (cardOccasions `own_words`), or null: kept as the address is. */
function ownWordsOf(payload) {
  const words = payload?.body?.payload?.own_words;
  return typeof words === 'string' && words ? words : null;
}

/** The blessing at the head of a red envelope's note, by its id (cardOccasions `blessings`), or null: kept as the words are. */
function blessingOf(payload) {
  const blessing = payload?.body?.payload?.blessing;
  return typeof blessing === 'string' && blessing ? blessing : null;
}

/** The signature kept in a card's private stored copy (the payload mailObjects.readPayload answers), or null. */
function signatureOf(payload) {
  const signature = payload?.body?.payload?.signature;
  return signature && Array.isArray(signature.strokes) ? signature : null;
}

/**
 * The photo and voice a card's private stored copy keeps (holiday_card_memories, services/holidayCardMedia): beside the
 * note and the signature, never in the Mail row, so a sealed card shows nothing of them. { photo, voice } or null.
 */
function mediaOf(payload) {
  const media = payload?.body?.payload?.media;
  if (!media || !(media.photo || media.voice)) return null;
  // A photo card's frame and caption ride with its photo to mediaView, which every reader of a card's photo calls.
  const front = frontOf(payload);
  return front ? { ...media, front } : media;
}

// How long after joining an account counts as new for the cards that brought it (GET /cards/waiting, `welcome`).
const JOINED_FOR_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * Whether this reader joined for this card (piece.card.joined_for; the card round, Wave 4.1): they are who it went to,
 * it reached them from an email or a link, and their account is under 14 days old. While such a card is on screen the
 * apps hold the notices that explain the rest of Pantopus. False when it can't be read: the notices then show as ever.
 */
async function joinedFor(mail, readerId, now = new Date()) {
  if (!cardImprovementsOn() || !isCard(mail) || mail.escrow_status !== 'claimed') return false;
  if (!readerId || String(mail.recipient_user_id) !== String(readerId)) return false;
  const { data, error } = await supabaseAdmin.from('User').select('created_at').eq('id', readerId).maybeSingle();
  if (error) return false;
  const joined = Date.parse(data?.created_at);
  return Number.isFinite(joined) && now.getTime() - joined < JOINED_FOR_MS;
}

/**
 * "Send a thank-you card" on a Christmas card someone received (piece.card.send_thank_you; the card round, Wave 5):
 * { label, to: { user_id, name } }, the card's sender to choose in the send flow, or null. Only for the person the
 * card went to, once it has arrived and its seal has lifted, while its sender is a person still on Pantopus and the
 * reader can send a thank-you card now by their own clock (from December 26). Never on a thank-you card itself.
 * Null when it can't be read: the action is then just not offered.
 */
async function sendThankYou(mail, readerId, now = new Date()) {
  if (!cardImprovementsOn() || !isCard(mail) || kindOf(mail.mail_extracted.card) || !mail.sender_user_id || mail.sender_entity_id) return null;
  if (!readerId || String(mail.recipient_user_id) !== String(readerId)) return null;
  if (!(Date.parse(mail.delivered_at) <= now.getTime()) || isSealed(mail, now)) return null;
  try {
    // Required here: both read the database through services this module doesn't otherwise need.
    // eslint-disable-next-line global-require
    const mailDelivery = require('./mailDelivery');
    const zone = (await mailDelivery.personTimeZone(readerId)) || mailDelivery.FALLBACK_TIME_ZONE;
    if (!thankYouOpen(zone, now).length) return null;
    const { data: sender, error } = await supabaseAdmin.from('User').select('id, account_type').eq('id', mail.sender_user_id).maybeSingle();
    if (error || !sender || sender.account_type === 'business') return null;
    // eslint-disable-next-line global-require
    const people = await require('./chatPeople').loadChatPeople([mail.sender_user_id], { because: 'signedMail' });
    return { label: THANK_YOU.entry,
      to: { user_id: mail.sender_user_id, name: people.get(String(mail.sender_user_id))?.displayName || mail.sender_display || null } };
  } catch (_) {
    return null;
  }
}

/**
 * A photo card's front as its private stored copy keeps it ({ frame, caption }, and `style` when it has one while the
 * card round is on: off, every read is as before the styles, the style's fallback frame alone), beside the note; else
 * null.
 */
function frontOf(payload) {
  const front = payload?.body?.payload?.front;
  if (!front || !PHOTO_CARD_FRAMES.includes(front.frame)) return null;
  const style = cardImprovementsOn() && PHOTO_CARD_STYLE_BY_ID.has(String(front.style || '')) ? front.style : null;
  return { frame: front.frame, ...(style ? { style } : {}), caption: typeof front.caption === 'string' ? front.caption : '' };
}

/** A sealed card as the letter readers return it: the short note instead of its own, and no stored copy. */
function sealedView(mail) {
  const { object_payload: _payload, object: _object, card_signature: _signature, card_media: _media,
    card_photo_covered: _covered, ...rest } = mail;
  return { ...rest, content: SEALED_NOTE, content_format: 'plain_text', content_text: SEALED_NOTE, attachments: [] };
}

/** 7:00 a.m. on Christmas morning in this time zone. */
function christmasMorning(timeZone) {
  return DateTime.fromObject({ year: SEASON.year, month: 12, day: 25, hour: MORNING_HOUR }, { zone: timeZone }).toJSDate();
}

/** Whether cards can still be sent from this time zone: until December 31 ends there. */
function seasonOpen(timeZone, now = new Date()) {
  const end = DateTime.fromISO(SEASON.closes_on, { zone: timeZone }).plus({ days: 1 }).startOf('day');
  return DateTime.fromJSDate(now, { zone: timeZone }) < end;
}

/** The start of today in this time zone (the daily card resets at midnight where the sender lives). */
function dayStart(timeZone, now = new Date()) {
  return DateTime.fromJSDate(now, { zone: timeZone }).startOf('day').toJSDate();
}

/** Whole days from one day to a later one, as YYYY-MM-DD ("2026-12-11" to "2026-12-25" is 14). */
function daysBetween(fromDay, toDay) {
  return Math.round(DateTime.fromISO(toDay, { zone: 'utc' }).diff(DateTime.fromISO(fromDay, { zone: 'utc' }), 'days').days);
}

/**
 * The arrivals open now. A person's: the sealed and Christmas-morning choices only while the next morning round in
 * their time zone comes before Christmas morning. An email's: sealed only before Christmas morning where the sender is.
 */
function arrivalsFor({ byEmail, all = false, timeZone, now = new Date(), nextRound }) {
  const christmas = christmasMorning(timeZone).getTime();
  // On Christmas Day itself, from its morning mail to midnight, a card goes at once unless the sender says otherwise: the next
  // morning mail is a day late.
  const christmasDay = now.getTime() >= christmas && now.getTime() < christmas + 17 * 3600 * 1000;
  const afterwards = christmasDay ? ['now', 'next_morning'] : ['next_morning', 'now'];
  if (byEmail && all) return now.getTime() < christmas ? EMAIL_ARRIVALS_ALL : afterwards;
  if (byEmail) return now.getTime() < christmas ? EMAIL_ARRIVALS : ['now'];
  const beforeChristmas = nextRound(timeZone, now).getTime() < christmas;
  // `all` for a person (the card round): Right away as well, for as long as cards are sent.
  if (all) return beforeChristmas ? PERSON_ARRIVALS_ALL : afterwards;
  return beforeChristmas ? PERSON_ARRIVALS : ['next_morning'];
}

/**
 * When a card to a person comes and opens, and until when the sender can take it back (the carrier's next pickup,
 * the next 7 a.m. in their time zone). Answers ISO strings; `opens_at` is null unless it's sealed.
 */
function personDelivery({ arrival, timeZone, now = new Date(), nextRound }) {
  // Right away (the card round): it is in their mailbox now, so there is no pickup to take it back before.
  if (arrival === 'now') return { delivered_at: now.toISOString(), sealed_until: null, take_back_until: null };
  const pickup = nextRound(timeZone, now);
  const christmas = christmasMorning(timeZone);
  if (arrival === 'christmas_morning') {
    return { delivered_at: christmas.toISOString(), sealed_until: null, take_back_until: pickup.toISOString() };
  }
  return {
    delivered_at: pickup.toISOString(),
    sealed_until: arrival === 'sealed_christmas' ? christmas.toISOString() : null,
    take_back_until: pickup.toISOString(),
  };
}

/**
 * When a card by email's email goes, by the sender's clock (`timeZone`; the other person's isn't known until they join):
 * at their next 7 a.m. (next_morning), at 7 a.m. on Christmas morning (christmas_morning), or now (now, and
 * sealed_christmas, whose card stays sealed until Christmas morning). Answers ISO strings; `sealed_until` is null unless
 * it's sealed. The card can be opened once they join with that address and its seal, if any, lifts.
 */
function emailDelivery({ arrival, timeZone, now = new Date(), nextRound }) {
  if (arrival === 'next_morning') return { send_at: nextRound(timeZone, now).toISOString(), sealed_until: null };
  if (arrival === 'christmas_morning') return { send_at: christmasMorning(timeZone).toISOString(), sealed_until: null };
  return { send_at: now.toISOString(),
    sealed_until: arrival === 'sealed_christmas' ? christmasMorning(timeZone).toISOString() : null };
}

// The name a sender writes on a link's envelope ("Mom", "The Patel family"; the card round): spaces folded and
// trimmed, at most TO_NAME_LIMIT letters. { name } ('' for none) or { refusal: 'CARD_TO_NAME_TOO_LONG' }.
const TO_NAME_LIMIT = 40;
function cleanToName(raw) {
  // eslint-disable-next-line no-control-regex
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return [...name].length > TO_NAME_LIMIT ? { refusal: 'CARD_TO_NAME_TOO_LONG' } : { name };
}

// ---- A card sent before signing up (featureFlags cardGuestSendEnabled) ----
// A visitor makes it on a card's public page and signs it with a name they type. It is a card by link like any other,
// with no sender account (`sender_user_id` null, `card.guest`): Pantopus emails and texts nobody for it, and its sender
// shares the link. Its link is short (pantopus.com/c/<code>); the row keeps only the code's hash, as for every link.
const GUEST_CODE_LENGTH = 12;
// No letters or digits that read alike (0 O, 1 I l), so a code can be read out or typed.
const GUEST_CODE_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const GUEST_CODE = new RegExp(`^[${GUEST_CODE_LETTERS}]{${GUEST_CODE_LENGTH}}$`);

/** The code in a guest card's link, made from its id and the server's secret (57^12 of them). Empty without a secret. */
function guestLinkCode(mailId) {
  const made = cardLinkToken(mailId, 'card-guest-link');
  if (!made) return '';
  let left = BigInt(`0x${Buffer.from(made, 'base64url').toString('hex')}`);
  const base = BigInt(GUEST_CODE_LETTERS.length);
  let code = '';
  while (code.length < GUEST_CODE_LENGTH) {
    code += GUEST_CODE_LETTERS[Number(left % base)];
    left /= base;
  }
  return code;
}
const isGuestCode = (value) => typeof value === 'string' && GUEST_CODE.test(value);

/** What shows a guest card is its sender's: kept only in the browser that made it, to take it back. */
const guestKeepToken = (mailId) => cardLinkToken(mailId, 'card-guest-keep');

/** A card made before signing up, whoever has it now. */
const isGuestCard = (mail) => mail?.mail_extracted?.card?.guest === true;

// Characters that show nothing, or turn the text after them around. The names typed on a guest card go into its link's
// preview, so its words keep none of them (the joiner inside an emoji family stays), and words nobody can see are none.
const UNSEEN = /[\u200b\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
function seenText(text) {
  const seen = typeof text === 'string' ? text.replace(UNSEEN, '') : '';
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(seen) ? seen : '';
}

// Nobody stands behind the words on a guest card, so it can't carry a way to reach anyone: a web or email address, or
// a phone number. Endings that are also words ("Miss you.Me too") count only with a path after them.
const GUEST_REACH = [
  /https?:|www\./i,
  /[^\s@]@[^\s@]+\.[a-z]{2,}/i,
  /[a-z0-9-]\.(?:com|net|org|io|info|biz|app|dev|xyz|icu|cc|ly|gl|gg|ru|cn|tk|ml|ga|cf|uk|ca|de)(?![a-z0-9])/i,
  /[a-z0-9-]\.[a-z]{2,12}\/\S/i,
  /\d{9,}/,
  /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/,
];
const guestCanReach = (text) => GUEST_REACH.some((pattern) => pattern.test(String(text || '')));

/** When a card by email's email is set to go, while it waits for that time (services/cardEmail), else null. */
function emailSendAt(mail) {
  const email = mail?.mail_extracted?.card?.email;
  return mail?.escrow_status === 'pending' && email?.state === 'scheduled' && email.send_at ? email.send_at : null;
}

/**
 * The card as the apps read it on a piece (mailPiece.present), or null when the piece isn't a card. `timeZone`: its
 * reader's, for a card that opens at midnight where they are (sealLifts).
 */
function cardView(mail, now = new Date(), timeZone = null) {
  if (!isCard(mail)) return null;
  const card = mail.mail_extracted.card;
  const design = card.occasion && isPhotoCardDesign(card.design) ? ownPictureDesign(cardOccasions.occasionOf(card.occasion)) : designOf(card.design);
  const sealed = isSealed(mail, now, timeZone);
  return {
    design: card.design,
    number: design?.number ?? null,
    caption: card.caption || design?.caption || null,
    // A museum painting's artist, date and museum, for beside the caption; no other card has it.
    ...(design?.credit ? { credit: design.credit } : {}),
    paper: design?.paper || '#f7f0e2',
    // The picture's height at 960 px wide, so an app keeps its shape while it loads it.
    height: design?.height ?? null,
    // The card's public page (/cards/<slug>) and the colour of the cloth it lies on (launch key card_table).
    slug: design?.slug || null,
    table: design?.table || null,
    // The table it opens on: reverence, santa or nostalgia (apps without it decide by number). A photo card in a style
    // that opens on another table keeps that table's name on its row (photoCardMood), sealed or not, read while the card
    // round is on.
    mood: (cardImprovementsOn() && isPhotoCardDesign(card.design) && TABLE_MOODS.includes(card.mood) && card.mood)
      || design?.mood || null,
    holiday: card.holiday || SEASON.holiday,
    year: card.year || SEASON.year,
    // A thank-you card: what it is, its name, the line under its picture and its envelope. A Christmas card has none.
    ...kindFields(card),
    arrival: card.arrival || null,
    sealed_until: sealLifts(card, timeZone),
    sealed,
    // The whole verse printed on a nativity picture ("Read the verse"); like the picture, not before a seal lifts.
    verse: (!sealed && design?.verse) || null,
    // The sender's signature (8.2), when the reader read the card's stored copy: v2's object_payload, or the
    // card_signature GET /api/mailbox/:id sets. Like the note, not before a seal lifts; null: set the typed name.
    signature: (!sealed && (mail.card_signature || signatureOf(mail.object_payload))) || null,
    // A photo card (PHOTO_CARD): its frame and the sender's line, where the stored copy was read and its seal has
    // lifted (mediaView); null otherwise, and the apps draw the stock picture. A catalog card has no `front`.
    ...(isPhotoCardDesign(card.design) ? { front: null } : {}),
    ...mediaView(mail, sealed),
    // A photo card's front for a list and the mantel (holidayCardMedia.frontThumbs; the drawer list sets
    // card_front_thumb while the card round is on). Absent otherwise.
    ...(mail.card_front_thumb ? { front_thumb: mail.card_front_thumb } : {}),
    // The reader joined for this card (joinedFor; the routes that read one piece set card_joined_for). Absent otherwise.
    ...(mail.card_joined_for ? { joined_for: true } : {}),
    // "Send a thank-you card" for this Christmas card (sendThankYou, set the same way). Absent otherwise.
    ...(mail.card_send_thank_you ? { send_thank_you: mail.card_send_thank_you } : {}),
    // A card that travels (card_travel), as its reader may see it: the route reads it (services/cardTravel readerView).
    ...(mail.card_travel ? { travel: mail.card_travel } : {}),
  };
}

/**
 * A reply as the apps read it on a piece (`piece.card_reply`, memories contract section 5; `piece.card` stays null, so a
 * build that knows cards but not replies shows a plain letter with its note): the card it answers and that card's
 * picture, so it draws on the same paper, and the replier's signature when the reader read its stored copy. Note only
 * in this build: no photo or voice. Null when the piece isn't a reply.
 */
function replyView(mail) {
  if (!isReply(mail)) return null;
  const reply = mail.mail_extracted.card_reply;
  const design = designOf(reply.design);
  return {
    card_id: reply.card_id,
    design: reply.design || null,
    number: design?.number ?? null,
    caption: design?.caption || null,
    ...(design?.credit ? { credit: design.credit } : {}),
    paper: design?.paper || '#f7f0e2',
    height: design?.height ?? null,
    slug: design?.slug || null,
    table: design?.table || null,
    mood: design?.mood || null,
    year: reply.year || SEASON.year,
    // A reply to a thank-you card or a photo card says so (a reply to a Christmas card has neither), and what that card
    // prints under its picture: the reply is drawn on it where the card itself is gone.
    ...kindFields({ design: reply.design }, { short: true }),
    ...(stripOf(reply) ? { strip: stripOf(reply) } : {}),
    signature: mail.card_signature || signatureOf(mail.object_payload) || null,
    photo: null,
    voice: null,
  };
}

/**
 * A card's photo and voice on a piece (contract section 5), when the reader read its stored copy (v2's object_payload,
 * or the card_media GET /api/mailbox/:id sets): like the note, nothing of them before a seal lifts. A photo is covered
 * for the reader unless the route found them the sender's connection (card_photo_covered false; section 10).
 */
function mediaView(mail, sealed) {
  const media = sealed ? null : (mail.card_media || mediaOf(mail.object_payload));
  const photo = media?.photo?.file_id ? media.photo : null;
  const voice = media?.voice?.file_id ? media.voice : null;
  // A Live Photo's moving part rides its photo (kind `live`, founder November 16): covered whenever the photo is.
  const live = photo && media?.live?.file_id ? media.live : null;
  return {
    photo: photo ? { file_id: photo.file_id, width: photo.width ?? null, height: photo.height ?? null, alt: photo.alt || null,
      covered: mail.card_photo_covered !== false,
      live: live ? { file_id: live.file_id, mime_type: live.mime_type || null, duration_ms: live.duration_ms ?? null } : null } : null,
    voice: voice ? { file_id: voice.file_id, duration_ms: voice.duration_ms ?? null } : null,
    // A photo card's front: the photo above is drawn in this frame (or this style, with the frame as its stand-in),
    // with this line under it.
    ...(photo && media.front ? { front: { frame: media.front.frame, ...(media.front.style ? { style: media.front.style } : {}),
      caption: media.front.caption || null } } : {}),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The next 7 a.m. comes within a day of sending a letter, an hour more when the clocks go back; one to spare. */
const ROUND_WITHIN_MS = 26 * 60 * 60 * 1000;
/** A morning postcard (services/pulse/postcards) is written in the hour before its round. */
const POSTCARD_WITHIN_MS = 2 * 60 * 60 * 1000;

/**
 * The delivery a piece was sent for: the one time everything its sender reads goes by (Sent, its page and trail, the
 * mailbox's flag, take-back, the assistant). `delivered_at` is the reader's: when the piece is in their own mailbox. The
 * two are the same for a card or a letter somebody claimed. A letter goes with the next 7 a.m. round after it was sent;
 * where the piece doesn't keep that time (postcards written before December 24, 2026) it is found by going back a day at a
 * time from the one it has.
 */
function usualDelivery(mail) {
  const kept = mail?.mail_extracted?.natural_delivered_at;
  const at = (kept && !Number.isNaN(Date.parse(kept)) ? kept : mail?.delivered_at) || null;
  if (!at || mail.escrow_status || isCard(mail) || !mail.created_at) return at;
  const within = String(mail.mail_extracted?.pantopus_letter || '').startsWith('morning:') ? POSTCARD_WITHIN_MS : ROUND_WITHIN_MS;
  const later = Date.parse(at) - Date.parse(mail.created_at);
  return later > within ? new Date(Date.parse(at) - Math.floor(later / DAY_MS) * DAY_MS).toISOString() : at;
}

/**
 * When the carrier picks up a card to a person: their next 7 a.m. after it was sent, which is also the last moment to
 * take it back. A morning or sealed card is delivered at its pickup; a Christmas-morning card waits for Dec 25.
 */
function pickupAt(mail) {
  return mail?.mail_extracted?.card?.take_back_until || usualDelivery(mail);
}

/**
 * What the sender sees of a card they sent (today's card and the answer to sending it). `toName` is the person's
 * name as they show it, or the masked email address.
 */
function sentSummary(mail, now = new Date()) {
  const card = mail?.mail_extracted?.card || {};
  const byEmail = Boolean(mail.escrow_status);
  let status;
  if (byEmail) status = mail.escrow_status === 'pending' ? 'waiting' : mail.escrow_status;
  else status = Date.parse(usualDelivery(mail)) > now.getTime() ? 'waiting' : 'delivered';
  const takeBackUntil = byEmail ? null : pickupAt(mail);
  const canTakeBack = byEmail
    ? mail.escrow_status === 'pending'
    : Boolean(takeBackUntil) && Date.parse(takeBackUntil) > now.getTime() && Date.parse(usualDelivery(mail)) > now.getTime();
  return {
    id: mail.id,
    design: card.design || null,
    // A thank-you card: what it is and what to call it (a Christmas card has neither).
    ...kindFields(card, { short: true }),
    to_name: card.to_name || null,
    by_email: byEmail,
    // By link it also counts as by email (older apps read it that way); newer apps say it in link words.
    ...(card.by_link ? { by_link: true } : {}),
    // It took no digital stamp (a card by link, routes/mailbox goesFreeByLink), so none comes back with it.
    ...(card.free_link ? { no_stamp: true } : {}),
    // By email, set to go at 7 a.m. or on Christmas morning: when (older apps read it as waiting for them).
    ...(emailSendAt(mail) ? { email_send_at: emailSendAt(mail) } : {}),
    arrival: card.arrival || null,
    arrives_at: byEmail ? null : usualDelivery(mail),
    // The day it reaches them by their clock (cards sent before this was kept: null; the apps read arrives_at).
    arrives_on: byEmail ? null : card.arrives_on || null,
    opens_at: card.sealed_until || null,
    take_back_until: takeBackUntil,
    can_take_back: canTakeBack,
    status,
    sent_at: mail.created_at || null,
    // A card that travels (card_travel): its journey, for "See its journey".
    ...(card.travel?.journey ? { travel: { journey: card.travel.journey } } : {}),
  };
}

// ---- Sent: personal letters and cards (GET /api/mailbox/sent, /sent/:id, and the Mailbox flag in v2 drawers) ----

/**
 * The letters and cards this person sent as themselves (not as a business) that weren't taken back: a card that was taken
 * back is gone, one by email is withdrawn. With `notDelivered` (Sent's opt-in ?include=not_delivered), also the cards a
 * block withdrew since they keep their picture (notDeliveredOf). A query to add filters and order to.
 */
function sentCards(userId, select, options, { notDelivered = false } = {}) {
  return supabaseAdmin.from('Mail').select(select, options)
    .eq('sender_user_id', userId)
    .eq('type', 'letter')
    .is('sender_entity_id', null)
    .or(`escrow_status.is.null,escrow_status.neq.withdrawn${notDelivered ? ',mail_extracted->card->withdrawn->>design.not.is.null' : ''}`);
}

/**
 * A card a block withdrew before it was delivered, as its withdrawn record keeps it (migration 20261110210000; memories
 * contract section 8): { design, to_name }, or null for anything else (a take-back, a letter, a card withdrawn before
 * the record kept its picture). Its sender's Sent says "Couldn't be delivered" and never why.
 */
function notDeliveredOf(mail) {
  const withdrawn = mail?.mail_extracted?.card?.withdrawn;
  return mail?.escrow_status === 'withdrawn' && withdrawn?.reason === 'blocked' && withdrawn.design
    ? { design: String(withdrawn.design), to_name: withdrawn.to_name || null } : null;
}

/**
 * Where a card someone sent is now, as their Sent shows it. To a person: `waiting` for the carrier's 7 a.m. pickup,
 * `picked_up` (a Christmas-morning card on its way) or `delivered`. By email: `email_waiting` until they open it,
 * `claimed` once they joined and have it, `expired` after its 90 days. Never whether they opened, kept or shredded it.
 */
function sentStatus(mail, now = new Date()) {
  const t = now.getTime();
  if (mail.escrow_status) {
    if (mail.escrow_status === 'claimed') return 'claimed';
    if (mail.escrow_status === 'expired' || Date.parse(mail.escrow_expires_at) <= t) return 'expired';
    return 'email_waiting';
  }
  if (Date.parse(usualDelivery(mail)) <= t) return 'delivered';
  return Date.parse(pickupAt(mail)) <= t ? 'picked_up' : 'waiting';
}

/** This instant's day (YYYY-MM-DD) by this clock, or null. */
function dayIn(at, timeZone) {
  return at ? DateTime.fromJSDate(new Date(at), { zone: timeZone }).toISODate() : null;
}

/** An instant as one ISO form ("2026-12-25T15:00:00.000Z"), whichever way it was stored, or null. */
function instant(at) {
  return at ? new Date(at).toISOString() : null;
}

/**
 * A card in its sender's Sent. `toName`: the name stored when it was sent, or by email the masked address until it's
 * claimed, then the name neighbors see the person by. `senderName`: the name on the envelope (the sender's Local Profile,
 * as the recipient sees it). `zone`: the clock their days are told by (theirs; the sender's own for a card by email
 * nobody has claimed). `toHousehold`: a letter to a Home itself, whose `toName` ("their household") is said whole, never
 * as a first name. Never the recipient's ids, address or time zone, nor anything they did with it. `frontThumb`: a photo
 * card's own front for its Sent row (holidayCardMedia.frontThumbs, while the card round is on), else null.
 */
function sentPiece(mail, { toName, toHousehold = false, senderName, zone, travel = null, frontThumb = null, now = new Date() }) {
  const notDelivered = notDeliveredOf(mail);
  if (notDelivered) {
    // Couldn't be delivered: its picture and the name it went to, nothing of when or why.
    // The record keeps no year: a card of a kind prints the one it was sent in, by the clock its days are told by.
    const sentYear = kindOf(notDelivered.design) ? Number((dayIn(mail.created_at, zone) || '').slice(0, 4)) : 0;
    const kept = { design: notDelivered.design, ...(sentYear ? { year: sentYear } : {}) };
    const view = cardView({ mail_extracted: { card: kept } }, now) || {};
    return {
      id: mail.id, kind: 'card', subject: subjectOf(notDelivered.design), sent_at: instant(mail.created_at), to_name: notDelivered.to_name || toName || null,
      to_household: false, by_email: false, arrival: null, status: 'not_delivered', arrives_at: null, arrives_on: null,
      opens_on: null, sealed: false, can_take_back: false, take_back_until: null,
      envelope: { from: senderName, postmarked_on: null },
      card: { design: view.design || null, number: view.number ?? null, caption: view.caption || null,
        ...(view.credit ? { credit: view.credit } : {}), paper: view.paper || null,
        year: view.year || null, height: view.height ?? null, slug: view.slug || null, table: view.table || null,
        mood: view.mood || null, verse: null, ...kindFields(kept) },
    };
  }
  const isHolidayCard = isCard(mail);
  const card = mail.mail_extracted?.card || {};
  const view = cardView(mail, now) || {};
  const byEmail = Boolean(mail.escrow_status);
  const status = sentStatus(mail, now);
  // A card whose email didn't go out while it waits: 'retrying' while the retry job keeps trying, then 'failed', with the
  // address they typed whole, so they can see a mistake in it (Email it again, or take it back and the stamp comes back).
  const trouble = isHolidayCard && status === 'email_waiting' ? emailTrouble(mail, now) : null;
  return {
    id: mail.id,
    kind: isHolidayCard ? 'card' : 'letter',
    subject: isHolidayCard ? subjectOf(card) : (mail.subject || mail.display_title || 'A letter'),
    sent_at: instant(mail.created_at),
    to_name: toName || null,
    to_household: Boolean(toHousehold),
    by_email: byEmail,
    ...(card.by_link ? { by_link: true } : {}),
    // It took no digital stamp, as in sentSummary.
    ...(card.free_link ? { no_stamp: true } : {}),
    ...(trouble ? { email_status: trouble, email_to: mail.escrow_recipient_contact || null } : {}),
    // Set to go at 7 a.m. or on Christmas morning, by the sender's clock: when. Older apps read it as waiting for them.
    ...(isHolidayCard && status === 'email_waiting' && emailSendAt(mail) ? { email_send_at: emailSendAt(mail) } : {}),
    arrival: card.arrival || null,
    status,
    arrives_at: byEmail ? null : instant(usualDelivery(mail)),
    arrives_on: byEmail ? null : card.arrives_on || dayIn(usualDelivery(mail), zone),
    opens_on: dayIn(card.sealed_until, zone),
    sealed: isSealed(mail, now),
    // The same rule as take-back: to a person until the pickup, by email until they open it.
    can_take_back: isHolidayCard && (status === 'waiting' || status === 'email_waiting'),
    take_back_until: byEmail || !isHolidayCard ? null : instant(pickupAt(mail)),
    // The envelope as it reaches them: postmarked once the carrier has it (by email, the day it was sent).
    envelope: { from: senderName, postmarked_on: status === 'waiting' ? null : dayIn(mail.created_at, zone) },
    card: { design: view.design || null, number: view.number ?? null, caption: view.caption || null,
      ...(view.credit ? { credit: view.credit } : {}), paper: view.paper || null,
      year: view.year || null, height: view.height ?? null, slug: view.slug || null, table: view.table || null,
      mood: view.mood || null,
      // The whole verse on a Christmas with Jesus Christ picture ("Read the verse"), not while it's sealed (cardView).
      verse: view.verse || null,
      // A thank-you card: what it is, its name, the line under its picture and its envelope (kindFields).
      ...kindFields(card),
      // A photo card: the sender's own photo in its frame, with their line (frontThumb). Absent otherwise.
      ...(frontThumb ? { front_thumb: frontThumb } : {}),
      // Its public link's id while the sender has made it public (PUT /api/mailbox/cards/:id/public); null: private.
      public_id: card.public?.id || null },
    // A reply they wrote (card_replies): the card it answers, and its own take-back, which goes through
    // POST /cards/:card_id/reply/take-back (the piece stays a letter, with can_take_back false, for builds that don't know
    // replies).
    ...(isReply(mail) ? { card_reply: { ...replyOnSent(mail), can_take_back: status === 'waiting',
      take_back_until: status === 'waiting' ? instant(pickupAt(mail)) : null } } : {}),
    // A card that travels (card_travel; services/cardTravel sentViews): its journey, and from this card on its towns,
    // miles and newest town ("5 towns · 2,692 miles. Now in Tampa, FL.").
    ...(travel ? { travel } : {}),
  };
}

/** A reply's card on its writer's Sent: replyView without the signature (Sent's detail reads it from the stored copy). */
function replyOnSent(mail) {
  const { signature: _signature, ...view } = replyView(mail);
  return view;
}

/**
 * A sent card's trail, in order: [{ step, at | on, done }], `at` an instant (shown by the sender's clock), `on` a day by
 * the recipient's (`zone`, as in sentPiece). A step not reached yet is not done. To a person: sealed → delivered, then
 * opens for a sealed card; a Christmas-morning card: sealed → picked_up → delivered. By email: sealed → emailed →
 * joined (at the claim) or returned (on the day its 90 days ended). By link, the same steps, each marked `by_link`.
 */
function sentTrail(mail, { zone, now = new Date() }) {
  if (notDeliveredOf(mail)) {
    return [{ step: 'sealed', at: instant(mail.created_at), done: true }, { step: 'not_delivered', done: true }];
  }
  const card = mail.mail_extracted?.card || {};
  const reached = (at) => Boolean(at) && Date.parse(at) <= now.getTime();
  const trail = [{ step: 'sealed', at: instant(mail.created_at), done: true }];
  if (mail.escrow_status) {
    // A link is "ready" as it's sealed. An email is done once the mail server took it (older cards: as they were sent).
    const email = card.by_link ? null : card.email;
    trail.push(email && email.state !== 'sent'
      ? { step: 'emailed', at: null, done: false }
      : { step: 'emailed', at: instant(email?.sent_at || mail.created_at), done: true });
    const status = sentStatus(mail, now);
    if (status === 'claimed') trail.push({ step: 'joined', at: instant(mail.delivered_at), done: true });
    else if (status === 'expired') trail.push({ step: 'returned', on: dayIn(mail.escrow_expires_at, zone), done: true });
    else trail.push({ step: 'joined', at: null, done: false });
    return card.by_link ? trail.map((step) => ({ ...step, by_link: true })) : trail;
  }
  if (card.arrival === 'christmas_morning') {
    trail.push({ step: 'picked_up', on: dayIn(pickupAt(mail), zone), done: reached(pickupAt(mail)) });
  }
  const arrives = usualDelivery(mail);
  trail.push({ step: 'delivered', on: card.arrives_on || dayIn(arrives, zone), done: reached(arrives) });
  if (card.arrival === 'sealed_christmas' && card.sealed_until) {
    trail.push({ step: 'opens', on: dayIn(card.sealed_until, zone), done: reached(card.sealed_until) });
  }
  return trail;
}

/**
 * The Mailbox's Sent line (GET /api/mailbox/v2/drawers `sent`): whether the person has sent a letter or card (not taken back),
 * and how many letters or cards to a person still wait for the 7 a.m. pickup (the mailbox's flag is up while any do), of
 * them `waiting_letters` letters, so the flag says what waits.
 */
async function sentLine(userId, now = new Date()) {
  const [any, coming] = await Promise.all([
    sentCards(userId, 'id').limit(1),
    sentCards(userId, 'id, created_at, delivered_at, escrow_status, mail_extracted').is('escrow_status', null)
      .gt('delivered_at', now.toISOString()),
  ]);
  if (any.error || coming.error) throw new Error((any.error || coming.error).message);
  const waiting = (coming.data || []).filter((mail) => sentStatus(mail, now) === 'waiting');
  return {
    any: Boolean(any.data?.length),
    waiting: waiting.length,
    waiting_letters: waiting.filter((mail) => !isCard(mail)).length,
  };
}

/**
 * Writes only these keys of a card's stored fields (Mail.mail_extracted.card), against the row as it is when the write
 * runs (mail_card_set_keys, migration 20261201063000): `unset` keys go, then `set` is merged in. A writer that read the
 * row and wrote the whole value back undid whatever changed in between (the card's email marked sent, a journey's
 * postmark), and an email marked 'sending' again was sent again. On a database that doesn't have the function yet the
 * value is read and written back, as before. Answers whether a card was written. Throws when it can't be.
 */
async function setCardKeys(mailId, { set = {}, unset = [] } = {}) {
  const { data, error } = await supabaseAdmin.rpc('mail_card_set_keys', { p_mail_id: mailId, p_set: set, p_unset: unset });
  if (!error) return data === true;
  if (!['PGRST202', '42883'].includes(error.code)) throw new Error(error.message);
  const { data: row, error: readError } = await supabaseAdmin.from('Mail').select('mail_extracted').eq('id', mailId).maybeSingle();
  if (readError) throw new Error(readError.message);
  const card = row?.mail_extracted?.card;
  if (!card) return false;
  const next = { ...card };
  for (const key of unset) delete next[key];
  const { error: writeError } = await supabaseAdmin.from('Mail')
    .update({ mail_extracted: { ...row.mail_extracted, card: { ...next, ...set } } }).eq('id', mailId);
  if (writeError) throw new Error(writeError.message);
  return true;
}

module.exports = {
  setCardKeys,
  REPLY_TAG, REPLY_SUBJECT, isReply, replyRowId, replyDigest, replyView, uuidOf,
  CARD_TAG, MESSAGE_LIMIT, SUBJECT, SEALED_NOTE, SEASON, COLLECTIONS, OPENING, DESIGNS, pickACardDesign, listedCredit, PERSON_ARRIVALS, EMAIL_ARRIVALS,
  EMAIL_ARRIVALS_ALL, PERSON_ARRIVALS_ALL, TO_NAME_LIMIT, cleanToName,
  guestLinkCode, isGuestCode, guestKeepToken, isGuestCard, seenText, guestCanReach,
  PHOTO_CARD, isPhotoCardDesign, photoCardControls, photoCardShape, cleanFront, photoCardMood, frontOf, designOf, joinedFor,
  THANK_YOU, isThankYouDesign, isThankYou, thankYouOpen, thankYouSendable, sendingOpen, thankYouControls, thankYouPublic,
  kindFields, cardWords, subjectOf, replySubjectOf, collectionOf, pictureDesign, sendThankYou,
  occasionDesign, occasionsPublic, ownPictureDesign, isWebOnly, sealLifts, newAddressOf, ownWordsOf, blessingOf,
  EVERYDAY_PHOTO_CARD, EVERYDAY_PHOTO, isEverydayPhotoDesign, everydayPhotoOpen, everydayPhotoControls, everydayPhotoPublic,
  kindOf, tagOf, stripOf,
  SIGNATURE_BOX, SIGNATURE_MAX_BYTES, cleanSignature, signatureOf, mediaOf, mediaView,
  designById, pickableDesign, RETIRED_DESIGNS, RETIRED_COLLECTION_SLUGS, isCard, isByLink, cardLinkToken, cardEmailToken, EMAIL_TRIES, emailTrouble, emailPicture, emailWent, emailSendAt, requestRowId, requestDigest, isSealed, sealedView, christmasMorning, seasonOpen, dayStart,
  daysBetween, arrivalsFor,
  personDelivery, emailDelivery, cardView, usualDelivery, pickupAt, sentSummary, sentCards, notDeliveredOf, sentStatus, sentPiece, sentTrail, sentLine,
};
