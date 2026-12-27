"use client";

// Links and moves inside /app/scheduling that stay with whoever's pages these are: a business's booking setup opens that
// business's services, hours and bookings, not the person's own. The address says whose (?ot=business&oid=…), so a
// reload, Back and a copied link keep it. They stand in for next/link and useRouter on the section's pages.

import { useMemo, type ComponentProps } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { schedulingHref } from "./schedulingOwner";
import { useSchedulingOwner } from "./SchedulingOwnerProvider";

export default function OwnerLink({
  href,
  ...rest
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={schedulingHref(href, useSchedulingOwner())} {...rest} />;
}

export function useOwnerRouter(): ReturnType<typeof useRouter> {
  const router = useRouter();
  const owner = useSchedulingOwner();
  return useMemo(
    () => ({
      ...router,
      push: (href, options) => router.push(schedulingHref(href, owner), options),
      replace: (href, options) =>
        router.replace(schedulingHref(href, owner), options),
    }),
    [router, owner],
  );
}
