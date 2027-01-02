// ============================================================
// Pantopus C / Curl waving-octopus mark for Satori (the /api/og image routes).
//
// Canonical path copied verbatim from Pantopus C Logo Kit:
//   brand    Primary identity tile — white octopus on Pantopus Red (#F0323B)
//            rounded square (rx=225 on 1024x1024), matching Tile.svg.
//   reverse  White octopus silhouette for coloured/dark surfaces.
//
// Emitted as a base64 SVG data URI for <img src={markDataUri(size)} /> so Satori
// receives standard SVG attributes cleanly.
// ============================================================

const BRAND_RED = '#F0323B';
const WHITE = '#FFFFFF';

const OCTOPUS_PATH =
  'M23.5 64C12.5 29 33 1 61.5 1C91 1 109 30 95.5 58C110 53 123 47 123 36C123 29.5 116.5 28.7 114.5 34.5C112.5 40.3 105 39 105 32C105 23 112.4 16.5 121 16.5C132.5 16.5 139.5 25.5 139.5 38C139.5 55 127 68.64 109 78.5C100 83.43 100.5 98 84.5 98C77.4 98 71.6 93.7 69.5 87.3C64.5 103 44.5 104 38 88.5C19 98.5 -2.5 84.5 0.5 64C2.5 50 19 51.5 23.5 64ZM49.078 41.9C48.656 38.892 50.751 36.111 53.759 35.688C56.767 35.265 59.549 37.361 59.971 40.369L60.945 47.301C61.368 50.309 59.272 53.09 56.264 53.513C53.256 53.936 50.475 51.84 50.053 48.832ZM71.855 38.699C71.432 35.691 73.528 32.91 76.536 32.487C79.544 32.064 82.325 34.16 82.747 37.168L83.722 44.1C84.144 47.108 82.049 49.889 79.041 50.312C76.033 50.735 73.251 48.639 72.829 45.631Z';

export type MarkVariant = 'brand' | 'reverse';

/** The mark as an SVG string at `size` px. */
export function markSvg(size: number, variant: MarkVariant = 'brand'): string {
  if (variant === 'reverse') {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">` +
      `<g transform="translate(63.1102671 186.4961886) scale(6.6040843)">` +
      `<path fill-rule="evenodd" d="${OCTOPUS_PATH}" fill="${WHITE}"/>` +
      `</g></svg>`
    );
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">` +
    `<rect x="0" y="0" width="1024" height="1024" rx="225" fill="${BRAND_RED}"/>` +
    `<g transform="translate(197.777187 284.147332) scale(4.622859)">` +
    `<path fill-rule="evenodd" d="${OCTOPUS_PATH}" fill="${WHITE}"/>` +
    `</g></svg>`
  );
}

/** The mark as a data URI, ready for an <img src> inside an ImageResponse. */
export function markDataUri(size: number, variant: MarkVariant = 'brand'): string {
  return `data:image/svg+xml;base64,${btoa(markSvg(size, variant))}`;
}

/** Lockup metrics: gap is a third of the mark, wordmark 0.83 of it. */
export function lockup(markSize: number) {
  return { markSize, gap: Math.round(markSize / 3), wordmarkSize: Math.round(markSize * 0.83) };
}
