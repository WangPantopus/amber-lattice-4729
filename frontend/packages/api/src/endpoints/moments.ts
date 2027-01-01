import { del, get, post, put } from '../client';

const root = '/api/moments';
const item = (id: string) => `${root}/${encodeURIComponent(id)}`;
export type Kind = 'text' | 'photo' | 'video';
export type Background = 'teal' | 'sky' | 'green' | 'amber' | 'rose' | 'slate';
export type Hours = 1 | 6 | 24 | 48;
export type Audience = 'nearby' | 'connections';
export interface Point {
  latitude: number;
  longitude: number;
}
export interface Box {
  south: number;
  north: number;
  west: number;
  east: number;
  zoom: number;
}
export interface Author {
  id: string;
  name: string;
  first_name: string;
  avatar_url: string | null;
  initials: string;
  verified: boolean;
  kind: 'person' | 'business' | 'pantopus';
  /** Public business handle (`kind === 'business'`) for `/b/:username` navigation. */
  username?: string | null;
  /** Posted under a made-up name: `id` and `name` are the made-up name's, never the account's. */
  made_up_name?: boolean;
}
export interface Brief {
  id: string;
  kind: Kind;
  created_at: string;
  expires_at: string;
  seen: boolean;
}
export interface Ring {
  id: string;
  author: Author;
  moments: Brief[];
  mine: boolean;
  newest_at: string;
  place_label: string | null;
  no_location?: boolean;
  latitude?: number;
  longitude?: number;
  unseen_count: number;
  live_until?: string | null;
  altitude_ft?: number | null;
  flying?: boolean;
  floating?: boolean;
  preview?: { moment_id: string; kind: Kind; thumb_url: string | null; background: Background | null } | null;
}
interface Weather {
  temp_f: number;
  kind: string;
  label: string;
}
export type BusinessMomentActionType = 'plan' | 'pay_link' | 'catalog_item' | 'booking' | 'coupon' | 'message' | 'order_item';
export interface BusinessMomentAction {
  type: BusinessMomentActionType;
  id: string | null;
  label: string;
  cta: string;
  status: 'active' | 'ended' | 'sold_out';
  href: string | null;
  /** With `order_item` (Wave D): what goes in the bag. Null once it can't be ordered. */
  item?: {
    id: string;
    name: string;
    price_cents: number | null;
    price_text: string | null;
    image_url: string | null;
    has_modifiers: boolean;
    in_stock: boolean;
    business_id: string;
    business_username: string;
  } | null;
}
export interface BusinessMomentDailyCap {
  used: number;
  limit: number;
  remaining: number;
  resets_at: string | null;
}
export interface BusinessMomentLocationOption {
  id: string;
  label: string;
  is_primary: boolean;
  location_type: string;
  address: string;
  place_ref: string | null;
  latitude: number;
  longitude: number;
  daily_cap: BusinessMomentDailyCap;
}
export interface BusinessMomentOption {
  id: string;
  name: string;
  username: string | null;
  avatar_url: string | null;
  verified: boolean;
  locations: BusinessMomentLocationOption[];
}
export interface BusinessMomentActionChoices {
  plans: { id: string; label: string; event_date: string | null }[];
  pay_links: { id: string; total_cents: number; label: string }[];
  catalog_items: { id: string; name: string; price_cents: number | null; label: string }[];
  bookings: { id: string; name: string; default_duration: number; label: string }[];
  /** The business's mail coupons still running ("20% OFF · Winter tune-up"). Absent from older servers. */
  coupons?: { id: string; label: string; ends_at: string | null }[];
  /** Items people can order for pickup (Wave D). Absent until the business turns ordering on, and from older servers. */
  order_items?: { id: string; name: string; price_cents: number | null; label: string; in_stock?: boolean }[];
}
export interface BusinessPlacePreview {
  post_as: 'business';
  place_label: string;
  area_label: string;
  at_home: false;
  can_show_height: false;
  adult_confirmed: boolean;
  business: {
    id: string;
    name: string;
    username: string | null;
    location_id: string;
    location_label: string;
    place_ref: string | null;
    latitude: number;
    longitude: number;
    within_live_radius: boolean;
    daily_cap: BusinessMomentDailyCap;
  };
  allowed_hours: (6 | 24)[];
  available_action_types: BusinessMomentActionType[];
  action_choices: BusinessMomentActionChoices;
  weather?: Weather | null;
}

export interface Moment extends Brief {
  author: Author;
  state: 'uploading' | 'checking' | 'held' | 'scheduled' | 'live' | 'ended';
  caption: string | null;
  text: string | null;
  background: Background | null;
  media_url: string | null;
  poster_url: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  latitude: number | null;
  longitude: number | null;
  place_label: string | null;
  no_location: boolean;
  show_area: boolean;
  floating?: boolean;
  area?: { radius_m: number } | null;
  audience: Audience;
  hours: Hours;
  earlier?: boolean;
  share_at?: string | null;
  taken_at?: string | null;
  taken_here?: boolean;
  live_until?: string | null;
  altitude_ft?: number | null;
  flying?: boolean;
  weather?: Weather | null;
  series?: { id: string; index: number; count: number } | null;
  my_reaction: string | null;
  viewer_count: number | null;
  reaction_counts: { emoji: string; count: number }[] | null;
  /** Wave B2: Business Moment storefront metadata & hydrated Action Chip. */
  business?: {
    id: string;
    location_id: string | null;
    place_ref: string | null;
    username?: string | null;
  } | null;
  action?: BusinessMomentAction | null;
}
export interface MapResult {
  rings: Ring[];
  unplaced: Ring[];
  scheduled?: Moment[];
  heights_on: boolean;
  float_on: boolean;
  sun?: { azimuth_deg: number; elevation_deg: number } | null;
}
export interface Place {
  key: string;
  label: string;
}
export interface Preview {
  area_label: string | null;
  place_label: string | null;
  places: Place[];
  at_home: boolean;
  can_show_height: boolean;
  adult_confirmed: boolean;
  has_connections?: boolean;
  pick_within_m: number;
  sky?: boolean;
  area?: (Point & { label: string; radius_m: number }) | null;
  place?: Place | null;
  can_pin?: boolean;
  share_later?: { key: string; label: string; at: string }[];
  weather?: Weather | null;
}
export type Location =
  | { source: 'none' }
  /** Words only: a town from `towns`, shown as its area. */
  | { source: 'town'; town_id: string }
  | (Point & { source: 'gps'; fix_at: string })
  | (Point & { source: 'capture'; taken_at: string });
export interface NewMoment {
  client_request_id: string;
  post_as?: 'personal' | 'pen_name' | 'business';
  business_user_id?: string;
  business_location_id?: string;
  action?: { type: BusinessMomentActionType; id?: string | null } | null;
  kind: Kind;
  hours: Hours;
  audience: Audience;
  location?: Location;
  text?: string;
  background?: Background;
  caption?: string;
  taken_at?: string;
  show_area?: boolean;
  place_key?: string;
  venue_id?: string;
  pin?: 'place';
  share_later?: string;
  taken_here?: boolean;
  show_weather?: boolean;
  altitude?: { meters: number; accuracy_m?: number | null; speed_mps?: number | null };
  series?: { id: string; count: number; index: number };
}
export interface VideoLimits {
  max_seconds: number;
  max_parts: number;
  max_bytes: number;
}
export interface Viewer {
  user: Author;
  viewed_at: string;
  reaction: string | null;
  replied: boolean;
}

export const readMap = (box: Box, signal?: AbortSignal) => get<MapResult>(root + '/map', box, { signal });
export const unseen = (box: Box, since?: string) =>
  get<{ count: number }>(root + '/unseen', { ...box, include_unplaced: true, since });
export const mine = (businessUserId?: string) =>
  get<{ moments: Moment[] }>(root + '/mine', businessUserId ? { business_user_id: businessUserId } : undefined);
export const businessOptions = () =>
  get<{ enabled: boolean; businesses: BusinessMomentOption[] }>(root + '/business-options');
export const previewBusiness = (
  body: {
    post_as: 'business';
    business_user_id: string;
    business_location_id: string;
    latitude?: number | null;
    longitude?: number | null;
    weather?: boolean;
  },
  signal?: AbortSignal,
) => post<BusinessPlacePreview>(root + '/place-preview', body, { signal });
export const recordActionTap = (id: string) =>
  post<{ ok: boolean; recorded: boolean }>(item(id) + '/action-tap', {});
export const people = (ids: string[]) => get<{ rings: Ring[] }>(root + '/people', { ids: ids.join(',') });
export const batch = (ids: string[]) => get<{ moments: Moment[] }>(root + '/batch', { ids: ids.join(',') });
export const read = (id: string, signal?: AbortSignal) =>
  get<{ moment: Moment }>(item(id), undefined, { signal });
export const view = (id: string) => post(item(id) + '/view', {});
export const viewers = (id: string) => get<{ count: number; viewers: Viewer[] }>(item(id) + '/viewers');
export const react = (id: string, emoji: string | null) =>
  put<{ my_reaction: string | null }>(item(id) + '/reaction', { emoji });
export const reply = (id: string, text: string) =>
  post<{ room_id: string; message_id: string }>(item(id) + '/reply', { text });
export const report = (id: string, reason: string, details?: string) =>
  post(item(id) + '/report', { reason, details });
export const remove = (id: string) => del(item(id));
export const mute = (id: string) => put(root + '/authors/' + encodeURIComponent(id) + '/mute', {});
export const unmute = (id: string) => del(root + '/authors/' + encodeURIComponent(id) + '/mute');
export const limits = () => get<{ video: VideoLimits; daily_limit: number }>(root + '/limits');
/** Up to 8 towns for a few letters or a ZIP code: where a Moment of words may go ({ source: 'town' }). */
export const towns = (q: string, signal?: AbortSignal) =>
  get<{ towns: { id: string; label: string }[] }>(root + '/towns', { q }, { signal });
export const preview = (point: Point | null, weather = false, signal?: AbortSignal) =>
  post<Preview>(root + '/place-preview', { ...point, weather }, { signal });
export const confirmAdult = () => post(root + '/adult-confirm', {});
export const create = (body: NewMoment, signal?: AbortSignal) =>
  post<{ moment: Moment }>(root, body, { signal });
export function upload(id: string, file: Blob, poster?: Blob, frames: Blob[] = [], signal?: AbortSignal) {
  const data = new FormData();
  data.append('file', file, file instanceof File ? file.name : 'moment');
  if (poster) data.append('poster', poster, 'poster.jpg');
  frames.forEach((frame, index) => data.append('frames[]', frame, `frame-${index}.jpg`));
  return post<{ moment: Moment }>(item(id) + '/media', data, {
    timeout: 180_000,
    signal,
  });
}
