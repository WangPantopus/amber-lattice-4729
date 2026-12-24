import { buildCanonicalShareUrlForPost } from '@pantopus/utils';
import * as api from '@pantopus/api';
import { shareStore } from '@/components/chat/send/share-store';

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

/** Whether its author's people could get it in a chat: a post for connections has no link to hand out, but can be sent. */
export function canSendPost(post: PostShareAccess): boolean {
  return canSharePost(post) || (post.archive_reason !== 'moderation' && (post.moderation_state == null || post.moderation_state === 'live')
    && post.read_scope == null && ['connections', 'followers'].some((one) => post.visibility === one || post.audience === one));
}

/** Opens the share dialog: in a chat, and by its link when the post is public. `onShared` counts it. */
export function sharePost(post: PostShareAccess & {
  id: string;
  title?: string | null;
  content?: string | null;
  ref_task_id?: string | null;
  ref_listing_id?: string | null;
}, onShared?: () => void): void {
  shareStore.open({
    kind: 'post', id: post.id, title: post.title || 'Post', text: post.content?.slice(0, 120), onShared,
    ...(canSharePost(post) ? { url: buildCanonicalShareUrlForPost(post), mayLink: async () => (await api.posts.checkPostSharePermission(post.id)).canShare } : {}),
  });
}
