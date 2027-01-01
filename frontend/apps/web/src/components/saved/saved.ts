import type { QueryClient } from '@tanstack/react-query';
import { saved as savedApi } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

// Saved: everything a person saved, in one list (backend/routes/saved.js). What its screen, the Record tab's card and
// each Save button share.

export type SavedItem = savedApi.SavedItem;
export type SavedCategoryKey = savedApi.SavedCategoryKey;

/** The lists; one entry per category. */
export const SAVED_KEY = ['saved'] as const;
/** How many of each kind, on the Record tab. */
export const SAVED_COUNTS_KEY = ['saved-counts'] as const;

/** Something was saved or taken off somewhere: what shows it reads again. */
export function savedChanged(client: QueryClient) {
  void client.invalidateQueries({ queryKey: SAVED_KEY });
  void client.invalidateQueries({ queryKey: SAVED_COUNTS_KEY });
}

const CATEGORY_KEYS: readonly SavedCategoryKey[] = ['posts', 'plans', 'tasks', 'items', 'products', 'businesses', 'offers', 'places', 'guide', 'searches'];

export const isSavedCategory = (value: string | null | undefined): value is SavedCategoryKey =>
  CATEGORY_KEYS.includes(value as SavedCategoryKey);

export const savedHref = (category?: SavedCategoryKey | null) => (category ? `/app/saved?category=${category}` : '/app/saved');

const TOAST_MS = 6000;

/** After a Save button: "Saved." with the way to everything saved; "Removed from Saved." after the other way. */
export function savedToast(isSaved: boolean, open: (path: string) => void, category: SavedCategoryKey) {
  if (isSaved) toast.success('Saved.', TOAST_MS, { label: 'View', onClick: () => open(savedHref(category)) });
  else toast.info('Removed from Saved.');
}

const DAY = 24 * 60 * 60 * 1000;

/** The heading a save sits under, newest first: today, the last seven days, then its month. */
export function savedWhen(savedAt: string, now = new Date()): string {
  const at = new Date(savedAt);
  if (Number.isNaN(at.getTime())) return 'Earlier';
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at.getTime() >= midnight) return 'Today';
  if (at.getTime() >= midnight - 6 * DAY) return 'Last 7 days';
  return at.toLocaleDateString('en-US', { month: 'long', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** What the bookmark on a row does, by what it is: for a business it can be more than a bookmark. */
export function removeWords(item: SavedItem): string {
  if (item.following && item.available) return `Stop following ${item.title}`;
  if (item.kind === 'task_search' || item.kind === 'item_search') return `Delete the search ${item.title} and its alerts`;
  return item.available ? `Remove ${item.title} from Saved` : `Remove this ${item.label.toLowerCase()} from Saved`;
}

/** What it did, on the row that stays in its place until the page is left. */
export function removedWords(item: SavedItem): string {
  if (item.following && item.available) return `You don’t follow ${item.title} any more`;
  if (item.kind === 'task_search' || item.kind === 'item_search') return 'Search and its alerts deleted';
  return 'Removed from Saved';
}

