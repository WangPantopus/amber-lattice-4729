import { SHARE_SIZE, SHARE_TYPE, shareImage } from '../_lib/shareImage';

export const alt = 'The Earth at night, under the words “Get it done by someone nearby.”';
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;

export default function TwitterImage() {
  return shareImage({ eyebrow: 'Gigs', lines: ['Get it done by', 'someone nearby.'], note: 'Post a job, compare bids, pay when it’s done.' });
}
