// The walk-in line of a shop: who waits at the door, and who is next.

import { Suspense } from "react";
import WalkInLine from "@/components/scheduling/business/WalkInLine";

export const metadata = {
  title: "Walk-in line · Pantopus",
};

export default function WalkInLinePage() {
  return (
    <Suspense fallback={null}>
      <WalkInLine />
    </Suspense>
  );
}
