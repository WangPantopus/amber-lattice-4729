import { SHARE_SIZE, SHARE_TYPE, shareImage } from '../_lib/shareImage';

export const alt = 'Pantopus for local businesses: verified pages backed by public records.';
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;

export default function TwitterImage() {
  return shareImage({
    eyebrow: 'Businesses',
    lines: ['Verified local', 'businesses.'],
    note: 'Free public pages, official licenses, bonds & invoicing.',
  });
}
