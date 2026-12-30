import { headers } from 'next/headers';
import { SHOP_STATE_HEADER, type ShopState } from './shopPublic';

/** What src/proxy.ts heard about this page's business a moment ago; undefined when it didn't ask. */
export async function shopStateAsked(): Promise<ShopState | undefined> {
  const state = (await headers()).get(SHOP_STATE_HEADER);
  return state === 'public' || state === 'gone' || state === 'unknown' ? state : undefined;
}
