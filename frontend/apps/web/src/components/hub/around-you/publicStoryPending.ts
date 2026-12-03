// Stores a logged-out visitor's Draft-First / Tap-First intent on a public Around you story page across
// inline sign-in or Google/Apple OAuth redirect, so returning to the story commits their action in place.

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

export function takePendingPublicAction(postId: string): PendingPublicAction | null {
  const found = peekPendingPublicAction(postId);
  if (!found) return null;
  clearPendingPublicAction();
  return found;
}

export function clearPendingPublicAction(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage disabled.
  }
}
