// ============================================================
// The red envelopes of Lunar New Year (December 23, 2026; docs/product/red-envelope-2026-12-23): whose New Year each is for,
// and the blessings that can stand at the head of what's written inside. Each blessing is kept whole, its letters with how it
// is said and what it means, so a Cantonese reading never lands beside other words. They are pictures
// (scripts/draw-red-envelopes.mjs): every phone shows the same strokes. The ids are the server's (cardOccasions `blessings`).
//
// Rules of the custom, for whoever changes a word: it never says there is no money in it; nobody is told it was opened; a
// name is never written in red; nothing comes in fours; it isn't offered from a child to an elder; no white or black for
// Chinese and Vietnamese families, and white for Korean ones.
// ============================================================

export type NewYear = 'chinese' | 'tet' | 'seollal' | 'lunar';
export type Script = 'hant' | 'hans';
export type Blessing = {
  id: string;
  /** What it says, and in which language (for a screen reader). */
  words: string;
  lang: string;
  /** In English; absent when it is English. */
  means?: string;
  /** How it's said, for someone who can't read it: each with the name of the language where there are two. */
  said?: { name?: string; text: string }[];
};

/** Each envelope: whose New Year it is for, and the paper it's made of (its lining and its slip are of the same). */
export const RED_FACES: Record<string, { newYear: NewYear; paper: 'red' | 'white' }> = {
  'lunar-fu': { newYear: 'chinese', paper: 'red' },
  'lunar-fish': { newYear: 'chinese', paper: 'red' },
  'lunar-mai': { newYear: 'tet', paper: 'red' },
  'lunar-seollal': { newYear: 'seollal', paper: 'white' },
  'lunar-goat': { newYear: 'lunar', paper: 'red' },
};
const DEFAULT_FACE = RED_FACES['lunar-goat'];
export const faceOf = (design: string) => RED_FACES[design] ?? DEFAULT_FACE;

const CHINESE: [id: string, hant: string, hans: string, means: string, mandarin: string, cantonese: string][] = [
  ['year', '新年快樂', '新年快乐', 'Happy New Year', 'xīnnián kuàilè', 'sun nin fai lok'],
  ['fortune', '恭喜發財', '恭喜发财', 'Wishing you prosperity', 'gōngxǐ fācái', 'gong hei fat choy'],
  ['health', '身體健康', '身体健康', 'Good health', 'shēntǐ jiànkāng', 'sun tai gin hong'],
  ['peace', '平安喜樂', '平安喜乐', 'Peace and joy', 'píng’ān xǐlè', 'ping on hei lok'],
  ['school', '學業進步', '学业进步', 'Do well in school', 'xuéyè jìnbù', 'hok yip jun bo'],
  ['wishes', '萬事如意', '万事如意', 'May it all go your way', 'wànshì rúyì', 'maan si yu yi'],
];
const chinese = (script: Script): Blessing[] => CHINESE.map(([id, hant, hans, means, mandarin, cantonese]) => ({
  id: `${script}-${id}`, words: script === 'hant' ? hant : hans, lang: script === 'hant' ? 'zh-Hant' : 'zh-Hans', means,
  said: [{ name: 'Mandarin', text: mandarin }, { name: 'Cantonese', text: cantonese }],
}));
const TET: Blessing[] = [
  { id: 'vi-year', words: 'Chúc mừng năm mới', lang: 'vi', means: 'Happy New Year' },
  { id: 'vi-prosper', words: 'An khang thịnh vượng', lang: 'vi', means: 'Health and prosperity' },
  { id: 'vi-health', words: 'Sức khỏe dồi dào', lang: 'vi', means: 'Good health' },
  { id: 'vi-wishes', words: 'Vạn sự như ý', lang: 'vi', means: 'May it all go your way' },
  { id: 'vi-grow', words: 'Hay ăn chóng lớn', lang: 'vi', means: 'Eat well, grow fast' },
];
const SEOLLAL: Blessing[] = [
  { id: 'ko-year', words: '새해 복 많이 받으세요', lang: 'ko', means: 'Many blessings in the new year', said: [{ text: 'saehae bok mani badeuseyo' }] },
  { id: 'ko-health', words: '새해에도 건강하세요', lang: 'ko', means: 'Good health in the new year', said: [{ text: 'saehaeedo geonganghaseyo' }] },
  { id: 'ko-good', words: '좋은 일만 가득하세요', lang: 'ko', means: 'Nothing but good things', said: [{ text: 'joeun ilman gadeukhaseyo' }] },
];
const LUNAR: Blessing[] = [
  { id: 'en-year', words: 'Happy Lunar New Year', lang: 'en' },
  { id: 'en-health', words: 'Health and happiness', lang: 'en' },
  { id: 'en-home', words: 'Peace at home', lang: 'en' },
];
/** The blessings for this New Year, in the letters asked for where there are two kinds. */
export const blessingsFor = (newYear: NewYear, script: Script = 'hant'): Blessing[] =>
  (newYear === 'chinese' ? chinese(script) : newYear === 'tet' ? TET : newYear === 'seollal' ? SEOLLAL : LUNAR);
const ALL = new Map([...chinese('hant'), ...chinese('hans'), ...TET, ...SEOLLAL, ...LUNAR].map((one) => [one.id, one]));
/** A blessing by its id, or null for one this build doesn't know. */
export const blessingOf = (id: string | null | undefined): Blessing | null => (id && ALL.get(id)) || null;

const ART = '/holiday-cards/red/';
export const redArt = (name: string) => `${ART}${name}.webp`;
export const sayingArt = (id: string) => redArt(`say-${id}`);

/** What to wish on the morning, by whose New Year it is. */
export const wishOf = (newYear: NewYear): string => ({ chinese: 'Happy New Year', tet: 'Happy Tết', seollal: 'Happy Seollal', lunar: 'Happy Lunar New Year' })[newYear];

// The new moon that brings the year in, and the time from one to the next.
const NEW_MOON = Date.UTC(2027, 1, 6, 15, 56);
const MONTH_MS = 29.530588 * 86_400_000;
/** Tonight's moon: 0 new, 0.5 full, on to 1. The year begins with a new one, so it is never in the sky the night before. */
export const moonAge = (now: number): number => (((now - NEW_MOON) % MONTH_MS) + MONTH_MS) % MONTH_MS / MONTH_MS;
/** The lit part of a moon of this radius about 0 0, as a path; '' when there is next to none. */
export function moonPath(age: number, r: number): string {
  const lit = (1 - Math.cos(age * 2 * Math.PI)) / 2;
  if (lit < 0.025) return '';
  const growing = age < 0.5;
  const x = Math.abs(Math.cos(age * 2 * Math.PI)) * r;
  // The outer edge on the lit side (right while it grows), then back along the line between light and dark.
  return `M0 ${-r}A${r} ${r} 0 0 ${growing ? 1 : 0} 0 ${r}A${x.toFixed(2)} ${r} 0 0 ${(lit > 0.5) === growing ? 1 : 0} 0 ${-r}Z`;
}
