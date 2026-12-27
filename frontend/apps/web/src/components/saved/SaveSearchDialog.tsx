'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Trash2 } from 'lucide-react';
import ModalShell from '@/components/ui/ModalShell';
import { toast } from '@/components/ui/toast-store';
import { savedChanged, savedHref } from './saved';

// "Save this search", the same for items (Marketplace) and tasks: the button beside the filters and the dialog it opens.

export interface SearchPlace {
  latitude: number;
  longitude: number;
  /** "Camas, WA"; null for wherever the browser says you are. */
  label: string | null;
}

/** A search as it is saved now, of either kind. */
export interface KeptSearch {
  id: string;
  miles: number | null;
  tells: boolean;
  latitude: number | null;
  longitude: number | null;
}

/** Words as two searches are compared: spaces and capitals make no other search. */
export const sameText = (text?: string | null) => (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function SaveSearchButton({ saved, onClick, testId }: { saved: boolean; onClick: () => void; testId: string }) {
  const Icon = saved ? BookmarkCheck : Bookmark;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      data-testid={testId}
      className={`inline-flex flex-shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
        saved
          ? 'border-primary-600 bg-primary-50 text-primary-700 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-300 dark:hover:bg-primary-900/50'
          : 'border-app-border bg-app-surface text-primary-600 hover:bg-app-hover dark:text-primary-400'
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {saved ? 'Search saved' : 'Save this search'}
    </button>
  );
}

const MILE_DEGREES = 1 / 69;

/** How far to look, and whether to tell of new ones; for a search saved before, Delete too. */
export default function SaveSearchDialog({ words, note, saved, place, distances: offered, lookingWithin, things, searchesKey, onSave, onDelete, onClose }: {
  /** What it looks for: “bike” · Furniture · Free */
  words: string;
  /** What the page shows now that a saved search can't keep. */
  note?: string;
  saved: KeptSearch | null;
  place: SearchPlace;
  distances: readonly number[];
  /** How far the page looks now, in miles. */
  lookingWithin: number;
  things: 'items' | 'tasks';
  /** The list of saved searches the page reads. */
  searchesKey: QueryKey;
  onSave: (miles: number, tells: boolean) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const nameId = useId();
  const [miles, setMiles] = useState(() =>
    saved?.miles || (offered.find((distance) => distance >= lookingWithin) ?? offered[offered.length - 1]));
  const [tells, setTells] = useState(saved?.tells ?? true);
  const [busy, setBusy] = useState(false);

  const elsewhere = saved?.latitude != null && saved.longitude != null
    && (Math.abs(saved.latitude - place.latitude) > MILE_DEGREES || Math.abs(saved.longitude - place.longitude) > MILE_DEGREES);

  const changed = () => {
    void client.invalidateQueries({ queryKey: searchesKey });
    savedChanged(client);
    onClose();
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSave(miles, tells);
      toast.success(tells ? 'Search saved. We’ll tell you when a match is posted.' : 'Search saved.', 6000, {
        label: 'View', onClick: () => router.push(savedHref('searches')),
      });
      changed();
    } catch (err) {
      toast.error((err as { statusCode?: number }).statusCode === 400 && err instanceof Error ? err.message : 'Couldn’t save this search. Try again.');
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      await onDelete(saved.id);
      toast.info('Search and its alerts deleted.');
      changed();
    } catch {
      toast.error('Couldn’t delete this search. Try again.');
      setBusy(false);
    }
  };

  const distances = offered.includes(miles) ? offered : [...offered, miles].sort((a, b) => a - b);
  return (
    <ModalShell
      open
      onClose={onClose}
      onCancel={onClose}
      cancelLabel="Cancel"
      title={saved ? 'Saved search' : 'Save this search'}
      subtitle={words}
      submitLabel={saved ? 'Save changes' : 'Save search'}
      onSubmit={() => void save()}
      submitting={busy}
      maxWidth="max-w-md"
    >
      <fieldset>
        <legend className="text-sm font-semibold text-app-text">How far to look</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {distances.map((distance) => (
            <label key={distance} className="cursor-pointer">
              <input type="radio" name="saved-search-distance" value={distance} checked={miles === distance} onChange={() => setMiles(distance)} className="peer sr-only" />
              <span className="block rounded-full border border-app-border bg-app-surface px-3.5 py-2 text-sm font-medium text-app-text-strong transition hover:bg-app-hover peer-checked:border-primary-600 peer-checked:bg-primary-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2">
                {distance} mi
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-app-text-secondary">
          Within {miles} {miles === 1 ? 'mile' : 'miles'} of {place.label ?? 'where you are now'}.{elsewhere ? ' It looks around another area now; saving moves it here.' : ''}
        </p>
      </fieldset>
      {note && <p className="mt-3 text-sm text-app-text-secondary">{note}</p>}
      <div className="mt-5 flex items-center justify-between gap-4 border-t border-app-border-subtle pt-4">
        <div className="min-w-0">
          <p id={nameId} className="text-sm font-semibold text-app-text">Tell me about new {things}</p>
          <p className="mt-0.5 text-sm text-app-text-secondary">A notification when somebody posts a match in this distance.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tells}
          aria-labelledby={nameId}
          onClick={() => setTells(!tells)}
          className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${tells ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-600'}`}
        >
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${tells ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      {saved && (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Delete this search
        </button>
      )}
    </ModalShell>
  );
}
