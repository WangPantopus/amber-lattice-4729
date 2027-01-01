"use client";

// Resolves the three scheduling owner contexts for the owner-polymorphic Hub.
// Web has no global identity hook (owner is route-derived), so the Hub's pillar
// switcher resolves Home/Business owner refs read-only: the home or business the
// pages were opened for, else the user's primary home + first business
// membership. Personal is always available.

import { useEffect, useMemo, useState } from "react";
import * as api from "@pantopus/api";
import type { BusinessMembership, SchedulingOwnerRef } from "@pantopus/types";
import type { Pillar } from "@/components/scheduling/pillarTokens";
import { useAskedOwnerId } from "@/components/scheduling/SchedulingOwnerProvider";
import { fetchPrimaryHome } from "@/lib/primaryHome";

export interface OwnerOption {
  /** The ref to pass to @pantopus/api scheduling calls, or null if unavailable. */
  owner: SchedulingOwnerRef | null;
  /** Display name for the owner (handle/household/business). */
  name: string;
}

export type HubOwners = Record<Pillar, OwnerOption>;

const PERSONAL: OwnerOption = { owner: { ownerType: "user" }, name: "You" };

export function useHubOwners(): { owners: HubOwners; loading: boolean } {
  const askedHome = useAskedOwnerId("home");
  const askedBusiness = useAskedOwnerId("business");
  const [read, setRead] = useState<{
    home: { id: string; address?: string | null } | null;
    businesses: BusinessMembership[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let home: { id: string; address?: string | null } | null = null;
      let businesses: BusinessMembership[] = [];
      try {
        home = (await fetchPrimaryHome()).home;
      } catch {
        /* no household — Home pillar stays unavailable */
      }
      try {
        businesses = (await api.businesses.getMyBusinesses()).businesses ?? [];
      } catch {
        /* no business — Business pillar stays unavailable */
      }
      if (!cancelled) setRead({ home, businesses });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const homeId = askedHome ?? (read?.home?.id || null);
  const businessId =
    askedBusiness ?? (read?.businesses[0]?.business_user_id || null);
  // Memos of their own: a name that arrives later isn't another owner to load.
  const home = useMemo<SchedulingOwnerRef | null>(
    () => (homeId ? { ownerType: "home", homeId } : null),
    [homeId],
  );
  const business = useMemo<SchedulingOwnerRef | null>(
    () => (businessId ? { ownerType: "business", ownerId: businessId } : null),
    [businessId],
  );
  const owners = useMemo<HubOwners>(() => {
    const mine = read?.businesses.find((b) => b.business_user_id === businessId);
    return {
      personal: PERSONAL,
      home: {
        owner: home,
        name: (read?.home?.id === homeId && read?.home?.address) || "Household",
      },
      business: {
        owner: business,
        name: mine?.business?.name || mine?.title || "Business",
      },
    };
  }, [read, homeId, businessId, home, business]);

  return { owners, loading: read === null };
}

export const PILLARS: Pillar[] = ["personal", "home", "business"];

export const PILLAR_LABEL: Record<Pillar, string> = {
  personal: "Personal",
  home: "Home",
  business: "Business",
};
