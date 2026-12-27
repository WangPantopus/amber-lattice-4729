// ============================================================
// Place group-detail — slug ⇄ group mapping + section finders.
//
// Each detail page is one curated GROUP (§8.2). The dashboard taps
// through to `/app/place/<slug>`; the slugs are URL-friendly aliases
// for the contract group ids.
//
// `health_environment` has no detail page of its own (no designed
// screen): its dashboard cards tap through to the Risk & readiness
// page, which renders the group's three sections.
// ============================================================

import type {
  PlaceAddressRef,
  PlaceGroup,
  PlaceIntelligence,
  PlaceSection,
  PlaceSectionDataMap,
  PlaceSectionEnvelope,
  PlaceSectionId,
} from '@pantopus/types';

export interface PlaceDetailMeta {
  group: PlaceGroup;
  title: string;
}

/** The seven detail-backed groups, keyed by URL slug. */
export const PLACE_DETAIL_BY_SLUG: Record<string, PlaceDetailMeta> = {
  today: { group: 'today', title: 'Today' },
  'your-home': { group: 'your_home', title: 'Your home' },
  risk: { group: 'risk_readiness', title: 'Risk & readiness' },
  block: { group: 'your_block', title: 'Your block' },
  money: { group: 'money_signals', title: 'Money signals' },
  civic: { group: 'civic', title: 'Civic' },
  identity: { group: 'identity', title: 'Identity' },
};

/**
 * Group → slug, for the dashboard's tap-through. `health_environment`
 * folds into the Risk & readiness page (it has no designed screen of
 * its own; the risk detail renders its three sections).
 */
export const GROUP_TO_SLUG: Partial<Record<PlaceGroup, string>> = {
  today: 'today',
  your_home: 'your-home',
  risk_readiness: 'risk',
  health_environment: 'risk',
  your_block: 'block',
  money_signals: 'money',
  civic: 'civic',
  identity: 'identity',
};

/**
 * Detail pages whose group the server left out for this viewer: a guest or
 * service provider has no Your home or Money signals, another household
 * member no Money signals. Older servers send every group and no viewer.
 */
export function placeSlugsNotForViewer(intel: PlaceIntelligence): string[] {
  if (!intel.viewer) return [];
  return Object.entries(PLACE_DETAIL_BY_SLUG)
    .filter(([, meta]) => (meta.group === 'your_home' || meta.group === 'money_signals')
      && !intel.groups.some((g) => g.group === meta.group))
    .map(([slug]) => slug);
}

/** Find a single section envelope across the grouped contract. */
export function findPlaceSection<Id extends PlaceSectionId>(
  intel: PlaceIntelligence,
  id: Id,
): Extract<PlaceSection, { id: Id }> | undefined {
  for (const g of intel.groups) {
    for (const s of g.sections) {
      if (s.id === id) return s as Extract<PlaceSection, { id: Id }>;
    }
  }
  return undefined;
}

/** A section's data when it has something to draw (fresh, partial or last known), else null. */
export function sectionReading<Id extends PlaceSectionId>(section: PlaceSectionEnvelope<Id> | null | undefined): PlaceSectionDataMap[Id] | null {
  if (!section || !(section.status === 'ready' || section.status === 'stale' || section.status === 'partial')) return null;
  return section.data ?? null;
}

/** Compact header address, e.g. "1421 SE Oak St · Portland". */
export function detailAddress(place: PlaceAddressRef): string {
  const city = place.city?.trim();
  const line1 = place.line1?.trim();
  if (line1 && city) return `${line1} · ${city}`;
  return line1 || place.label;
}
