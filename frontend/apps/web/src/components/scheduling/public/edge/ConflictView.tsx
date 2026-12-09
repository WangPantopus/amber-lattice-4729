"use client";

// D5 — Slot Taken / Conflict. The 409-recovery surface that never dead-ends.
// Wraps the W0 SlotConflictAlternatives (calm amber block → re-fetched nearest
// open rows → "Pick another time") and
// says when what they typed is still there.

import type { BookingSlot, SlotConflict } from "@pantopus/types";
import { SlotConflictAlternatives, type Pillar } from "@/components/scheduling";

export default function ConflictView({
  conflict,
  onPick,
  onPickAnother,
  loading,
  pillar = "personal",
  detailsSaved = true,
  className,
}: {
  conflict: SlotConflict;
  onPick: (slot: BookingSlot) => void;
  onPickAnother?: () => void;
  /** True while the nearest-open times are being re-fetched. */
  loading?: boolean;
  pillar?: Pillar;
  /** Show the "Your details are saved" reassurance footer. */
  detailsSaved?: boolean;
  className?: string;
}) {
  return (
    <SlotConflictAlternatives
      conflict={conflict}
      onPick={onPick}
      onPickAnother={onPickAnother}
      loading={loading}
      detailsSaved={detailsSaved}
      pillar={pillar}
      className={className}
    />
  );
}
