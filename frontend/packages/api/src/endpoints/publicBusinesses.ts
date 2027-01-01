// ============================================================
// THE PUBLIC DIRECTORY of businesses on Pantopus (Phase A), behind the launch key business_directory: every call answers 404
// DIRECTORY_OFF while it is off. backend/routes/publicBusinesses.js. Published pages only; a business has a `point` only
// when customers come to it.
// ============================================================

import { get } from '../client';

export interface DirectoryCategory { /** Safe in an address: "home-services". */ key: string; label: string; count: number }

export interface DirectoryBusiness {
  username: string;
  name: string;
  logo_url: string | null;
  tagline: string | null;
  categories: string[];
  city: string;
  state: string | null;
  /** 'service_area' and 'home_based' have no point: "Serves Portland, OR". */
  kind: 'storefront' | 'service_area' | 'home_based';
  point: { latitude: number; longitude: number } | null;
  verified: boolean;
  average_rating: number | null;
  review_count: number;
  paid_review_count: number;
  /** Null: not known, so say nothing. */
  is_open_now: boolean | null;
  is_new: boolean;
  /** /pay/b/<username> takes payments now. */
  pay_here: boolean;
  /** /book/<slug> is open. */
  booking_slug: string | null;
  url: string;
}

export interface DirectoryPage {
  businesses: DirectoryBusiness[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
  categories: DirectoryCategory[];
}

/** south, west, north, east */
export type DirectoryBox = [number, number, number, number];

export interface DirectoryQuery {
  category?: string; city?: string; state?: string; q?: string; bbox?: DirectoryBox; open_now?: boolean; bookable?: boolean; page?: number; page_size?: number;
}

const asQuery = ({ bbox, open_now: openNow, bookable, ...rest }: DirectoryQuery) => ({
  ...rest, bbox: bbox?.join(','), open_now: openNow ? 1 : undefined, bookable: bookable ? 1 : undefined,
});

export const getDirectory = (query: DirectoryQuery = {}) => get<DirectoryPage>('/api/public/businesses/directory', asQuery(query));

export interface DirectoryPin {
  username: string; name: string; latitude: number; longitude: number; category: string | null; verified: boolean;
  is_open_now: boolean | null; average_rating: number | null; review_count: number;
}
export const getMap = (query: { bbox: DirectoryBox; category?: string; open_now?: boolean }) =>
  get<{ pins: DirectoryPin[]; truncated: boolean }>('/api/public/businesses/map', asQuery(query));

export interface DirectoryPlace { city: string; state: string; slug: string; count: number; categories: DirectoryCategory[] }
export const getPlaces = () => get<{ places: DirectoryPlace[] }>('/api/public/businesses/sitemap-entries');
