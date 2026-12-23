'use client';

import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { PublicCatalogItem } from '@pantopus/api';

// A menu this long gets a search box of its own.
const LONG_MENU = 20;

/** The business's own groups, in the menu's order; none where it has fewer than two (or an older server names none). */
export function menuCategories(catalog: PublicCatalogItem[]): string[] {
  const names = [...new Set(catalog.map((item) => item.category_name?.trim()).filter((name): name is string => Boolean(name)))];
  return names.length > 1 ? names : [];
}

/** What of the menu is shown: one group, and the words searched for. */
export function useMenu(catalog: PublicCatalogItem[]) {
  const categories = useMemo(() => menuCategories(catalog), [catalog]);
  const [picked, setPicked] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const category = picked && categories.includes(picked) ? picked : null;
  const shown = useMemo(() => {
    const wanted = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return catalog.filter((item) => {
      if (category && item.category_name?.trim() !== category) return false;
      const said = `${item.name} ${item.description ?? ''} ${item.category_name ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
      return wanted.every((word) => said.includes(word));
    });
  }, [catalog, category, words]);
  return { categories, category, setCategory: setPicked, words, setWords, shown, searchable: catalog.length >= LONG_MENU };
}

export default function MenuFilters({ menu }: { menu: ReturnType<typeof useMenu> }) {
  if (menu.categories.length === 0 && !menu.searchable) return null;
  const chip = (on: boolean) => `h-9 shrink-0 rounded-full border px-4 text-sm font-semibold transition ${
    on ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`;
  return (
    <div className="space-y-3" data-testid="menu-filters">
      {menu.searchable && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
          <input type="search" value={menu.words} onChange={(e) => menu.setWords(e.target.value)} aria-label="Search these items" placeholder="Search these items"
            className="h-11 w-full rounded-xl border border-app-border bg-app-surface pl-9 pr-10 text-base text-app-text sm:text-sm [&::-webkit-search-cancel-button]:hidden" />
          {menu.words && (
            <button type="button" onClick={() => menu.setWords('')} aria-label="Clear the search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-app-text-secondary hover:bg-app-hover"><X className="h-4 w-4" aria-hidden /></button>
          )}
        </div>
      )}
      {menu.categories.length > 0 && (
        <div role="group" aria-label="Part of the menu" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          <button type="button" aria-pressed={!menu.category} onClick={() => menu.setCategory(null)} className={chip(!menu.category)}>All items</button>
          {menu.categories.map((name) => (
            <button key={name} type="button" aria-pressed={menu.category === name} onClick={() => menu.setCategory(name)} className={chip(menu.category === name)}>{name}</button>
          ))}
        </div>
      )}
    </div>
  );
}
