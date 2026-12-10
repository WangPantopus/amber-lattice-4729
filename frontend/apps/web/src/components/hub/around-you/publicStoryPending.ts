// Stores a logged-out visitor's Draft-First / Tap-First intent on a public Around you story page across
// inline sign-in or Google/Apple OAuth redirect, so returning to the story commits their action in place.
// An action the visitor backed out of (they closed the sign-in sheet, or opened plain "Sign in") is never committed:
// a reply stays only as a draft for the composer (`held`), a reaction or a helpful vote is dropped.

const PENDING_KEY = 'pantopus.publicStory.pendingAction';
const MAX_AGE_MS = 30 * 60_000;

export type PendingPublicAction =
  | {
      kind: 'reply';
      postId: string;
      storyId: string;
      text: string;
      parentId?: string | null;
      replyToName?: string | null;
      usePenName: boolean;
      /** The visitor backed out: the text refills the composer, and signing in later does not post it. */
      held?: boolean;
      at: number;
    }
  | {
      kind: 'reaction';
      postId: string;
      storyId: string;
      emoji: string;
      label: string;
      at: number;
    }
  | {
      kind: 'upvote';
      postId: string;
      storyId: string;
      commentId: string;
      authorName: string;
      at: number;
    };

export function savePendingPublicAction(action: PendingPublicAction): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(action));
  } catch {
    // Storage disabled; inline sign-in still passes the action in memory.
  }
}

export function peekPendingPublicAction(postId: string): PendingPublicAction | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPublicAction | null;
    if (!parsed || parsed.postId !== postId) return null;
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > MAX_AGE_MS) {
      sessionStorage.removeItem(PENDING_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** The action to commit after sign-in, removed from the store; null for none, or for a reply only held as a draft. */
export function takePendingPublicAction(postId: string): PendingPublicAction | null {
  const found = peekPendingPublicAction(postId);
  if (!found) return null;
  if (found.kind === 'reply' && found.held) return null;
  clearPendingPublicAction();
  return found;
}

/** The visitor backed out of signing in: nothing stored is committed by a later sign-in. A reply stays as a draft. */
export function holdPendingPublicAction(): void {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PendingPublicAction | null;
    if (parsed?.kind === 'reply') sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...parsed, held: true }));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    clearPendingPublicAction();
  }
}

export function clearPendingPublicAction(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage disabled.
  }
}
