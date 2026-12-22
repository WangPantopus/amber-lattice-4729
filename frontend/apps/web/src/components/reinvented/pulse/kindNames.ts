// What each kind of post is called in the new Pulse, and the one line its card says (Pulse step 1, December 21, 2026). One
// kind had up to four names (Ask, Ask Local, Question), and most cards printed the kind twice. The name goes by the raw
// `post_type`; the types, purposes and filter keys stay as they are. Today's names (`post-types.ts`, the composer's
// INTENTS) are for the older Pulse and every screen that isn't the new one, so a shared component takes the name from its
// caller and falls back to today's.

import type { Post } from '@pantopus/types';
import { aroundStory } from '@/components/feed/PostMetadata';
import { ALERT_KINDS } from '../studio/postKinds';

const NAMES: Record<string, string> = {
  ask_local: 'Question',
  alert: 'Heads-up',
  lost_found: 'Lost and found',
  recommendation: 'Spot',
  share: 'Spot',
  local_update: 'Update',
  personal_update: 'Update',
  announcement: 'Update',
  event: 'Event',
  neighborhood_win: 'Local win',
  visitor_guide: 'Visitor guide',
  deal: 'Deal',
  offer: 'Offer',
  service_offer: 'Offer',
};

/** The one name of a kind of post; "Post" for the plain one and for a kind this build doesn't know. */
export function kindNameOf(postType: string | null | undefined): string {
  return NAMES[String(postType)] ?? 'Post';
}

/** An Around you story goes by its topic, as the chip on its card names it today. */
const topicOf = (post: Post) => aroundStory(post)?.topic ?? null;

/** The one name of this post's kind: a plan's own post is a Plan, and a story from Around you goes by its topic. */
export function kindOf(post: Post): string {
  return topicOf(post) ?? (post.post_type === 'event' && post.post_metadata?.plan === true ? 'Plan' : kindNameOf(post.post_type));
}

/** "Heads-up · Road hazard"; "Heads-up" alone when it is about something else or says nothing. */
export function headsUpLine(alertKind: string | null | undefined): string {
  if (!alertKind || alertKind === 'other') return NAMES.alert;
  // An official notice, and the kinds only older posts have, read as today's card reads them ("Official notice").
  const words = ALERT_KINDS.find(([kind]) => kind === alertKind)?.[1] ?? alertKind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return `${NAMES.alert} · ${words}`;
}

/** How a line is drawn (`.rp-status[data-tone]`). */
export type KindTone = 'ask' | 'done' | 'spot' | 'plan' | 'alert' | 'lost' | 'offer' | 'plain';

/** The fields of a listed post the shared type leaves out or narrows. */
type ListedPost = Omit<Post, 'state'> & {
  state?: string | null;
  resolution?: string | null;
  signals?: { signal: string; count: number }[];
};

/** The one line a card says about its post: what it is and how it stands ("Question · 3 answers", "Lost · claimed"). */
export function kindLine(post: Post): { words: string; tone: KindTone } {
  const topic = topicOf(post);
  if (topic) return { words: topic, tone: 'plain' };
  const p = post as ListedPost;
  const solved = !!p.resolved_at || p.state === 'solved' || p.resolution === 'answered';
  let name = kindOf(post);
  let stands = '';
  let tone: KindTone = 'plain';
  switch (String(p.post_type)) {
    case 'ask_local': {
      const answers = Number(p.comment_count) || 0;
      stands = solved ? 'solved' : answers ? `${answers} ${answers === 1 ? 'answer' : 'answers'}` : 'no answers yet';
      tone = solved ? 'done' : 'ask';
      break;
    }
    case 'alert':
      name = headsUpLine(p.safety_alert_kind);
      tone = 'alert';
      break;
    case 'lost_found':
      if (p.lost_found_type) name = p.lost_found_type === 'found' ? 'Found' : 'Lost';
      if (solved) stands = 'claimed';
      tone = 'lost';
      break;
    case 'recommendation':
    case 'share': {
      const want = p.signals?.find((s) => s.signal === 'want_to_go')?.count || 0;
      if (want) stands = `${want} want to go`;
      tone = 'spot';
      break;
    }
    case 'event': {
      const going = Number(p.like_count) || 0;
      if (going) stands = `${going} going`;
      tone = 'plan';
      break;
    }
    case 'deal':
    case 'offer':
    case 'service_offer':
      tone = 'offer';
      break;
    case 'neighborhood_win':
      tone = 'done';
      break;
    default:
      break;
  }
  return { words: stands ? `${name} · ${stands}` : name, tone };
}
