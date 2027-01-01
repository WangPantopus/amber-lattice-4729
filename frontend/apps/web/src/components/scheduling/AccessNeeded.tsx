"use client";

import ErrorState from "@/components/ui/ErrorState";

/**
 * In place of a business's page when the address names a business this person isn't on, or when their businesses couldn't
 * be read: never another business's page there, nor the person's own. The words are the hub's.
 * [above]: something above them leads to the others.
 */
export default function AccessNeeded({
  problem,
  onRetry,
  above = false,
}: {
  problem: "refused" | "unread";
  onRetry: () => void;
  above?: boolean;
}) {
  if (problem === "unread")
    return (
      <ErrorState
        message="We couldn't load your businesses. Try again."
        onRetry={onRetry}
      />
    );
  return (
    <ErrorState
      title="Scheduling access needed"
      message={`You don't have access to this scheduling hub. Ask an owner for access${above ? ", or choose another one above" : ""}.`}
    />
  );
}
