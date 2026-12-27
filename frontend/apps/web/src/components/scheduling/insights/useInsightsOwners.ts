"use client";

// W17 — the three scheduling owner contexts for the insights reports: the same
// three the Hub's pillar switcher resolves, the business the pages were opened
// for included.

import type { Pillar } from "@/components/scheduling/pillarTokens";

export {
  useHubOwners as useInsightsOwners,
  type HubOwners as InsightsOwners,
  type OwnerOption,
} from "@/components/scheduling/hub/owners";

export const PILLAR_ORDER: Pillar[] = ["personal", "home", "business"];
