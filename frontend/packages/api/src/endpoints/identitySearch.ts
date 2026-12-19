import { get } from '../client';
import type { ProfileDiscoverySearchResponse } from '@pantopus/types';
import type { ItemSearchResult } from './businesses';

export type ProfileDiscoverySearchScope = 'all' | 'local_profiles' | 'public_profiles';

export interface ProfileSearchResponse extends ProfileDiscoverySearchResponse {
  /** Six at most, when asked for; absent from an older server. All of them: businesses.searchItemsNearby. */
  items?: ItemSearchResult[];
  items_total?: number;
}

export async function searchProfiles(params: {
  q: string;
  scope?: ProfileDiscoverySearchScope;
  limit?: number;
  /** Also things to buy or book nearby (Phase C1), around `lat`/`lon`, or the person's home without them. */
  include_items?: 1;
  lat?: number;
  lon?: number;
}): Promise<ProfileSearchResponse> {
  return get('/api/identity/search', params);
}
