// The decorated photo-card styles' lettering (photo-styles contract, section 1): Pinyon Script and Cormorant Garamond
// (variable weight, roman and italic), both SIL OFL 1.1. Self-hosted with the site by next/font (no Google Fonts request
// from the page), never preloaded, and imported only by the styles' own lazy chunk, so no other route loads them.

import { Cormorant_Garamond, Pinyon_Script } from 'next/font/google';

const script = Pinyon_Script({ weight: '400', subsets: ['latin'], display: 'swap', preload: false });
const serif = Cormorant_Garamond({ subsets: ['latin'], style: ['normal', 'italic'], display: 'swap', preload: false });

/** styles.json's font keys to CSS families; `pen` is the cards' existing hand (cardFont.ts). */
export const STYLE_FONTS = {
  script: script.style.fontFamily,
  serif: `${serif.style.fontFamily}, 'Iowan Old Style', Georgia, serif`,
} as const;
