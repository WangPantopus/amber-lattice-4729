// ============================================================
// Single-source share-image URL versioning for /api/og/home and /api/og/page.
//
// /api/og/home advertises a one-year immutable Cache-Control header, so any copy
// or brand-mark update must emit a new URL revision across Open Graph, Twitter
// and fallback metadata while keeping older unversioned URLs valid.
//
// Keying the revision directly to both the homepage card copy and the rendered
// brand mark SVG (`markSvg` from app/api/og/_mark.ts) guarantees that merging
// #8685 (brand rollout) automatically rolls the revision without modifying #8685
// or duplicating vector assets here.
// ============================================================

import { markSvg } from '@/app/api/og/_mark';

export const HOME_OG_HEADLINE_LINES = ['Real people.', 'Real places.', 'Get things done.'] as const;
export const HOME_OG_SUBTITLE =
  'Find help, shop nearby, make plans and keep track of what needs doing at home.';
export const HOME_OG_ALT =
  'Earth at night with city lights and the words “Real people. Real places. Get things done.”';

/** Deterministic 8-char FNV-1a hex digest (runtime-agnostic across Edge, Node and client). */
function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const BRAND_MARK_FINGERPRINT = markSvg(44, 'brand');
const HOME_COPY_FINGERPRINT = `${HOME_OG_HEADLINE_LINES.join('|')}|${HOME_OG_SUBTITLE}`;

/** Revision token for /api/og/home: changes whenever homepage share copy or the brand mark changes. */
export const HOME_OG_REVISION = shortHash(`home-og-v2|${HOME_COPY_FINGERPRINT}|${BRAND_MARK_FINGERPRINT}`);

/** Revision token for /api/og/page: changes whenever the shared brand mark changes. */
export const PAGE_OG_REVISION = shortHash(`page-og-v1|${BRAND_MARK_FINGERPRINT}`);

/** Versioned homepage share card URL for Open Graph, Twitter and fallback metadata. */
export const HOME_OG_IMAGE_URL = `/api/og/home?v=${HOME_OG_REVISION}`;

/** Versioned public page share card URL (/api/og/page?path=<path>&v=<rev>). */
export function pageOgImageUrl(path: string): string {
  return `/api/og/page?path=${encodeURIComponent(path)}&v=${PAGE_OG_REVISION}`;
}
