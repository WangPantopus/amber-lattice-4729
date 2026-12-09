"use client";

import { usePrimaryHome } from "@/lib/primaryHome";

/** The row as the server sends it; the shared type has older names for two of these. */
type HomeRow = { address?: string | null; address2?: string | null; city?: string | null; state?: string | null; zipcode?: string | null };

/** The signed-in person's own home as one line, to fill in where a business should come to; null when there is none. */
export function useHomeAddress(enabled: boolean): string | null {
  const home = usePrimaryHome({ enabled, retry: false }).data?.home as HomeRow | null | undefined;
  if (!enabled || !home?.address) return null;
  return [home.address, home.address2, home.city, [home.state, home.zipcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}
