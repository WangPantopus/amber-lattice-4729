import { useQuery } from "@tanstack/react-query";
import type { SchedulingOwnerRef } from "@pantopus/types";
import { businessAccessQuery } from "@/components/business/useBusinessData";

/**
 * True once the server says this person may not change the business's services and packages (catalog.edit). Only a real
 * answer counts: nothing is locked while it is read, after a failure or a 403 (a business signed in with its own account
 * gets one, though it may change everything), or for a person's or a home's own. [on]: false doesn't ask.
 */
export function useCatalogLocked(owner: SchedulingOwnerRef, on = true): boolean {
  const businessId = on && owner.ownerType === "business" ? (owner.ownerId ?? null) : null;
  const { data: access } = useQuery({ ...businessAccessQuery(businessId ?? ""), enabled: !!businessId });
  return !!businessId && !!access && !(access.isOwner || access.permissions.includes("catalog.edit"));
}
