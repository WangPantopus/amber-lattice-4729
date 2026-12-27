// Short-lived device-local Plan draft from /plans (mirrors pendingPlace.ts).
// Opaque UUID in return URLs; keeps draft state safely across sign-up/sign-in.
import type { plans } from '@pantopus/api';

export interface PendingPlanDraft {
  id: string;
  title: string;
  kind: plans.Kind;
  occasionLabel: string;
  audience: 'invited' | 'nearby';
  atHome: boolean;
  offerDates: boolean;
  /** When it starts and ends, as picked on /plans. Absent from a draft made before December 25, 2026, which has words. */
  time?: plans.TimeOption;
  whenHint?: string;
  /** The kind's own answers (a run, a coffee walk). */
  details?: plans.KindDetails;
  bringItems: string[];
  expiresAt: number;
}

const PREFIX = 'pantopus:plan-draft:';
const TTL = 24 * 60 * 60_000;
const VALID_ID = /^[a-zA-Z0-9_-]{16,64}$/;

function remove(id: string) {
  try { localStorage.removeItem(PREFIX + id); } catch { /* storage unavailable */ }
}

export function clearPendingPlans() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}

export function stashPendingPlan(
  draft: Omit<PendingPlanDraft, 'id' | 'expiresAt'>,
): string | null {
  try {
    clearPendingPlans();
    const id = crypto.randomUUID();
    const record: PendingPlanDraft = {
      ...draft,
      id,
      expiresAt: Date.now() + TTL,
    };
    localStorage.setItem(PREFIX + id, JSON.stringify(record));
    return readPendingPlan(id) ? id : null;
  } catch {
    return null;
  }
}

export function readPendingPlan(id: string | null | undefined): PendingPlanDraft | null {
  if (!id || !VALID_ID.test(id)) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + id) || 'null') as PendingPlanDraft | null;
    if (!raw || raw.id !== id || !Number.isFinite(raw.expiresAt) || raw.expiresAt <= Date.now()) {
      remove(id);
      return null;
    }
    if (typeof raw.title !== 'string' || typeof raw.kind !== 'string') {
      remove(id);
      return null;
    }
    return raw;
  } catch {
    remove(id);
    return null;
  }
}

export function clearPendingPlan(id: string | null | undefined) {
  if (id && VALID_ID.test(id)) remove(id);
}
