import { SHARE_SIZE, SHARE_TYPE, shareImage } from '../_lib/shareImage';

export const alt = 'The Earth at night, under the words “Buy, sell and give things away nearby.”';
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;

export default function TwitterImage() {
  return shareImage({ eyebrow: 'Marketplace', lines: ['Buy, sell and give', 'things away nearby.'], note: 'Your card is charged once you have it.' });
}
