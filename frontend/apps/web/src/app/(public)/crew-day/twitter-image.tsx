import { SHARE_SIZE, SHARE_TYPE, shareImage } from '../_lib/shareImage';

export const alt = 'The Earth at night, under the words “One crew, one trip, your whole street.”';
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;

export default function TwitterImage() {
  return shareImage({ eyebrow: 'Crew Day', lines: ['One crew, one trip,', 'your whole street.'], note: 'Your own price first. Pay after the work is done.' });
}
