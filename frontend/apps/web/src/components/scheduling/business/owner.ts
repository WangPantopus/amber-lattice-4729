"use client";

// Resolves the active Business scheduling owner for W13. The host scheduling
// routes live under /app/scheduling/* (not /app/businesses/:id), so route-based
// owner detection yields "personal" here — every Business surface must resolve
// the active business itself and pass an explicit owner ref. We read the user's
// business memberships and let them switch when they own more than one; the
// chosen `business_user_id` becomes `owner_id` on every scheduling call (the
// GLOBAL WIRING CONTRACT: business → owner_type:'business' + owner_id).

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as api from "@pantopus/api";
import type { BusinessMembership, SchedulingOwnerRef } from "@pantopus/types";
import { schedulingHref } from "@/components/scheduling/schedulingOwner";
import { useSchedulingOwner } from "@/components/scheduling/SchedulingOwnerProvider";

export interface BusinessOption {
  /** business_user_id — the scheduling owner_id. */
  id: string;
  name: string;
  /** The membership role/title, when present. */
  role: string;
}

/** Pure: map a membership → the SchedulingOwnerRef every api call expects. */
export function businessOwnerRef(
  membership: Pick<BusinessMembership, "business_user_id"> | null | undefined,
): SchedulingOwnerRef | null {
  const id = membership?.business_user_id;
  return id ? { ownerType: "business", ownerId: id } : null;
}

/** Pure: normalise memberships → switcher options (deduped, stable order). */
export function businessOptions(
  memberships: BusinessMembership[] | undefined,
): BusinessOption[] {
  const seen = new Set<string>();
  const out: BusinessOption[] = [];
  for (const m of memberships ?? []) {
    const id = m.business_user_id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: m.business?.name || m.title || "Business",
      role: m.title || m.role_base || "",
    });
  }
  return out;
}

export interface UseBusinessOwner {
  loading: boolean;
  /** True once resolved and the user belongs to no business. */
  unavailable: boolean;
  /**
   * Why there is no owner to show: the address names a business this person isn't on, or their businesses couldn't be read.
   * Neither is another business's page.
   */
  problem: "refused" | "unread" | null;
  /** Reads the businesses again. */
  retry: () => void;
  options: BusinessOption[];
  active: BusinessOption | null;
  owner: SchedulingOwnerRef | null;
  setActiveId: (id: string) => void;
}

/**
 * Resolve the active business owner: the one the address names (?ot=business&oid=…,
 * how a business's workspace opens these pages), else the first membership. One the
 * address names and the person isn't on is nobody's page: `problem` says so.
 */
export function useBusinessOwner(): UseBusinessOwner {
  const router = useRouter();
  const pathname = usePathname();
  const address = useSchedulingOwner();
  const asked =
    address.ownerType === "business" ? (address.ownerId ?? null) : null;
  const [options, setOptions] = useState<BusinessOption[]>([]);
  const [activeId, setActiveId] = useState<string | null>(asked);
  const [followed, setFollowed] = useState(asked);
  if (asked !== followed) {
    setFollowed(asked);
    // An address that names none any more: the business on screen stays, if it is one of theirs.
    setActiveId(
      asked ??
        (options.some((o) => o.id === activeId)
          ? activeId
          : (options[0]?.id ?? null)),
    );
  }
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { businesses } = await api.businesses.getMyBusinesses();
        const opts = businessOptions(businesses);
        if (cancelled) return;
        setOptions(opts);
        setActiveId((prev) => prev ?? opts[0]?.id ?? null);
        setPhase("ready");
      } catch {
        if (!cancelled) setPhase("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setPhase("loading");
    setAttempt((n) => n + 1);
  }, []);

  const active = useMemo<BusinessOption | null>(
    () => options.find((o) => o.id === activeId) ?? null,
    [options, activeId],
  );

  const owner = useMemo<SchedulingOwnerRef | null>(
    () => (active ? { ownerType: "business", ownerId: active.id } : null),
    [active],
  );

  const choose = useCallback(
    (id: string) => {
      setActiveId(id);
      // An address that names a business follows the choice: the menu around the page is that business's.
      if (asked)
        router.replace(
          schedulingHref(pathname ?? "/app/scheduling", {
            ownerType: "business",
            ownerId: id,
          }),
          { scroll: false },
        );
    },
    [asked, pathname, router],
  );

  return {
    loading: phase === "loading",
    unavailable: phase === "ready" && options.length === 0 && !activeId,
    problem:
      phase === "failed"
        ? "unread"
        : phase === "ready" && activeId && !active
          ? "refused"
          : null,
    retry,
    options,
    active,
    owner,
    setActiveId: choose,
  };
}
