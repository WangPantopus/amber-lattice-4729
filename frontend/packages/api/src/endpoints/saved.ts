import { get, post, put, del } from '../client';

// ============ SAVED ============
// Everything a person saved, whatever it is (backend/routes/saved.js). Only ever their own.

export type SavedKind =
  | 'post' | 'plan' | 'task' | 'item' | 'product' | 'business' | 'offer' | 'place' | 'steps' | 'card' | 'task_search' | 'item_search';
export type SavedCategoryKey =
  | 'posts' | 'plans' | 'tasks' | 'items' | 'products' | 'businesses' | 'offers' | 'places' | 'guide' | 'searches';

export interface SavedCategory {
  key: SavedCategoryKey;
  label: string;
  count: number;
}

export interface SavedItem {
  key: string;
  kind: SavedKind;
  id: string;
  category: SavedCategoryKey;
  saved_at: string;
  /** What it is, in a word: "Task", "Field card". */
  label: string;
  /** False for a thing that is gone, or that this person can't open any more: `title` says so and nothing else is sent. */
  available: boolean;
  /** Sold, cancelled, ended or used. */
  over: boolean;
  /** A business the person follows: taking it off stops that. */
  following?: boolean;
  title: string;
  subtitle: string | null;
  /** "Sold", "Cancelled", "Ended"; null while there is nothing to say. */
  status: string | null;
  image_url: string | null;
  /** Where it opens on the web; null when it opens nowhere. */
  link: string | null;
  /** False for a household's coupon, which nobody takes off for the others. */
  removable: boolean;
}

export interface SavedPage {
  items: SavedItem[];
  next_cursor: string | null;
  /** Everything saved, whichever category was asked for. */
  total: number;
  /** The categories with something in them. */
  categories: SavedCategory[];
}

export async function list(params: { category?: SavedCategoryKey; cursor?: string; limit?: number; q?: string } = {}): Promise<SavedPage> {
  return get<SavedPage>('/api/saved', params);
}

/** Takes one off. `undo` puts it back where it was, for ten minutes. */
export async function remove(kind: SavedKind, id: string): Promise<{ removed: boolean; undo: string | null }> {
  return del(`/api/saved/${kind}/${encodeURIComponent(id)}`);
}

export async function undo(token: string): Promise<{ restored: boolean }> {
  return post('/api/saved/undo', { undo: token });
}

export async function savePlan(planId: string): Promise<{ saved: boolean }> {
  return put(`/api/saved/plan/${encodeURIComponent(planId)}`);
}

/** Saves one product or service of a business. */
export async function saveProduct(itemId: string): Promise<{ saved: boolean }> {
  return put(`/api/saved/product/${encodeURIComponent(itemId)}`);
}

/** Which of a business's products and services the person saved, for its page. */
export async function productsAt(businessId: string): Promise<{ ids: string[] }> {
  return get('/api/saved/products', { business_id: businessId });
}
