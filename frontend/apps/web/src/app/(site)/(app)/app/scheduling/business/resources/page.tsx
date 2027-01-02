// A business's rooms, chairs and equipment, which its services can need.

import { Suspense } from "react";
import BusinessResources from "@/components/scheduling/business/BusinessResources";

export const metadata = {
  title: "Rooms & equipment · Pantopus",
};

export default function BusinessResourcesPage() {
  return (
    <Suspense fallback={null}>
      <BusinessResources />
    </Suspense>
  );
}
