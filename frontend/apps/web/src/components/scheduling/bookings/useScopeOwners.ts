"use client";

// Resolves the three scheduling owner contexts for the owner-polymorphic
// bookings inbox. Web has no global identity hook, so Home/Business owner refs
// are resolved read-only from the user's primary home + business
// memberships. Personal is always available. Mirrors the W1 hub's useHubOwners.

import { useCallback, useEffect, useState } from "react";
import * as api from "@pantopus/api";
import type { ScopeOwners } from "./owners";
import { fetchPrimaryHome } from "@/lib/primaryHome";

function shortName(value: string | null | undefined, max = 22): string {
  const s = (value || "").trim();
  if (!s) return "";
  // Addresses can be long — take the leading segment, then clamp.
  const head = s.split(",")[0].trim() || s;
  return head.length > max ? `${head.slice(0, max - 1)}…` : head;
}

function initial(): ScopeOwners {
  return {
    personal: { owner: { ownerType: "user" }, name: "Personal" },
    home: { owner: null, name: "Home" },
    business: { owner: null, name: "Business" },
  };
}

export function useScopeOwners(): {
  owners: ScopeOwners;
  loading: boolean;
  /** The person's businesses couldn't be read: one that is missing here may still be theirs. */
  businessesUnread: boolean;
  /** Reads them all again. */
  retry: () => void;
} {
  const [owners, setOwners] = useState<ScopeOwners>(initial);
  const [loading, setLoading] = useState(true);
  const [businessesUnread, setBusinessesUnread] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next = initial();
      let unread = false;
      try {
        const { home } = await fetchPrimaryHome();
        if (home?.id) {
          next.home = {
            owner: { ownerType: "home", homeId: home.id },
            name: shortName(home.address) || "Home",
          };
        }
      } catch {
        /* no household — Home scope stays unavailable */
      }
      try {
        const { businesses } = await api.businesses.getMyBusinesses();
        const [first, ...others] = (businesses ?? [])
          .filter((b) => b.business_user_id)
          .map((b) => ({
            owner: { ownerType: "business" as const, ownerId: b.business_user_id },
            name: shortName(b.business?.name) || shortName(b.title) || "Business",
          }));
        if (first) next.business = { ...first, others };
      } catch {
        /* Business scope stays unavailable */
        unread = true;
      }
      if (!cancelled) {
        setOwners(next);
        setBusinessesUnread(unread);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);

  return { owners, loading, businessesUnread, retry };
}
