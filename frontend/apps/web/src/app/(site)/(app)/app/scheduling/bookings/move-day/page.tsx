"use client";

// A day whose visits can't happen: new times for several of a business's visits, each customer asked about their own.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import MoveDay from "@/components/scheduling/bookings/MoveDay";
import { ownerFromQuery } from "@/components/scheduling/bookings/owners";

export default function MoveDayPage() {
  const params = useSearchParams();
  const scope = ownerFromQuery((key) => params.get(key));
  if (scope.ownerType !== "business" || !scope.ownerId) {
    return <Link href="/app/scheduling/bookings">Choose a business in Bookings</Link>;
  }
  return <MoveDay key={scope.ownerId} businessId={scope.ownerId} />;
}
