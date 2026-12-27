'use client';

// The card a section page draws where a section has no reading: its state, the server's reason, and Try again where
// the read failed.

import { createContext, useContext } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { PlaceSection } from '@pantopus/types';
import { SectionCard } from '@/components/archetypes/place';
import { statusToState } from './format';

/** Reads the place again, in place. The page that reads it provides this; anywhere else Try again reloads the page. */
export const PlaceRefreshContext = createContext<{ refresh: () => void; refreshing: boolean }>({
  refresh: () => window.location.reload(),
  refreshing: false,
});

export interface SectionGapProps {
  section: PlaceSection | null | undefined;
  icon: LucideIcon;
  title: string;
  /** Said when the server gave no reason. */
  fallback?: string;
  /** The server's reason is the card's line (the gap is ours, not the area's). */
  reasonLeads?: boolean;
  /** Its reading is on its way from a source of its own, or that source failed. */
  loading?: boolean;
  failed?: boolean;
  /** Reads the section's own source again, when it isn't the place. */
  onRetry?: () => void;
}

export default function SectionGap({ section, icon, title, fallback, reasonLeads = false, loading = false, failed = false, onRetry }: SectionGapProps) {
  const { refresh, refreshing } = useContext(PlaceRefreshContext);
  const state = failed ? 'error' : section ? statusToState(section.status) : 'unavailable';
  const reason = section?.unavailable_reason ?? undefined;
  return (
    <SectionCard
      icon={icon}
      title={title}
      state={loading || (state === 'error' && refreshing) ? 'loading' : state}
      caption={reason ?? fallback}
      unavailableTitle={reasonLeads ? reason : undefined}
      onRetry={onRetry ?? refresh}
    />
  );
}
