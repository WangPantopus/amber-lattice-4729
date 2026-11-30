import { buildCanonicalShareUrlForPost } from '@pantopus/utils';
import * as api from '@pantopus/api';

type PostShareAccess = {
  read_scope?: string | null;
  visibility?: string | null;
  audience?: string | null;
  allow_external_share?: boolean | null;
  moderation_state?: string | null;
  archive_reason?: string | null;
};

const CLOSED_AUDIENCES = new Set(['private', 'household', 'connections', 'followers']);

/**
 * Whether a post's link opens for anyone, signed out: everything but what its author kept to themselves, their
 * household or their connections, or to verified homes (a `read_scope` other than public). The server sends its own
 * answer as `allow_external_share` (backend/services/pulse/readAccess.js isPubliclyShareable) and checks again before
 * the link is handed out.
 */
export function canSharePost(post: PostShareAccess): boolean {
  if (post.allow_external_share === false
    || post.archive_reason === 'moderation'
    || (post.moderation_state != null && post.moderation_state !== 'live')) return false;
  if (post.read_scope != null) return post.read_scope === 'public';
  return !CLOSED_AUDIENCES.has(post.visibility ?? '') && !CLOSED_AUDIENCES.has(post.audience ?? '');
}

/** Preserve native cancel; fall back to a copied link when native sharing is unavailable. */
export async function sharePostLink(post: PostShareAccess & {
  id: string;
  title?: string | null;
  content?: string | null;
  ref_task_id?: string | null;
  ref_listing_id?: string | null;
}): Promise<boolean> {
  if (!canSharePost(post) || !(await api.posts.checkPostSharePermission(post.id)).canShare) {
    throw new Error("This post can't be shared outside Pantopus.");
  }
  const url = buildCanonicalShareUrlForPost(post);
  if (navigator.share) {
    try {
      await navigator.share({ title: post.title || 'Post', text: post.content?.slice(0, 120), url });
      return true;
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return false;
    }
  }
  await navigator.clipboard.writeText(url);
  return true;
}
