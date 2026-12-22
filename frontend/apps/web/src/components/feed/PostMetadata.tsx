'use client';

import { Calendar, MapPin, Store, Clock, Search, CheckCircle, Wrench, Newspaper, ExternalLink } from 'lucide-react';
import type { Post } from '@pantopus/types';
import { lostFoundContactLabel } from './composer/LostFoundFields';

/**
 * An Event's start or end, "Nov 8, 7:00 PM". Every composer stores the wall-clock time the poster picked, labelled UTC,
 * so it's shown in UTC. A plan's post (made by Plans, `post_metadata.plan`) stores the real moment, so it's shown in
 * the reader's own time zone.
 */
function eventTime(value: string, plan: boolean): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(plan ? {} : { timeZone: 'UTC' }),
  });
}

/**
 * Where a post's story was published: `post_metadata.source_url`, which only the server sets (an Official or curator
 * notice's source, or an Around you headline's outlet with its name in `source_name`). A web link only.
 */
export function postSource(post: Post): { url: string; label: string } | null {
  const meta = post.post_metadata;
  const raw = typeof meta?.source_url === 'string' ? meta.source_url : null;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const name = typeof meta?.source_name === 'string' && meta.source_name.trim() ? meta.source_name.trim() : null;
    return { url: url.href, label: name ? `Read at ${name}` : `Source: ${url.hostname.replace(/^www\./, '')}` };
  } catch {
    return null;
  }
}

// Around you's topics, as the chips name them (backend/services/aroundYou/topics.js).
const AROUND_TOPIC_TITLES: Record<string, string> = {
  events: 'Events', kids: 'Kids & schools', sports: 'Sports', government: 'Government', business: 'Business',
  safety: 'Roads & safety',
};

/**
 * A story Today's Around you posted for an outlet (`post_metadata.around_you`, set only by the server): the outlet
 * that published it, its first topic's name, and its headline apart from the outlet's summary (the post's text is
 * the headline, then the summary on the next line). Null for every other post.
 */
export function aroundStory(post: Post): { outlet: string | null; topic: string | null; headline: string; summary: string } | null {
  const meta = post.post_metadata;
  const around = meta?.around_you as { topics?: unknown } | undefined;
  if (!around || typeof around !== 'object') return null;
  // The byline is the outlet's name alone; "(subscription)" stays on the link that opens the story.
  const outlet = typeof meta?.source_name === 'string' && meta.source_name.trim()
    ? meta.source_name.trim().replace(/\s*\(subscription\)$/i, '') || null : null;
  const topics = Array.isArray(around.topics) ? around.topics.filter((topic): topic is string => typeof topic === 'string') : [];
  const text = post.content || '';
  const cut = text.indexOf('\n');
  return {
    outlet,
    topic: topics.map((topic) => AROUND_TOPIC_TITLES[topic]).find(Boolean) ?? null,
    headline: (cut < 0 ? text : text.slice(0, cut)).trim(),
    summary: cut < 0 ? '' : text.slice(cut + 1).trim(),
  };
}

/** Keep the same saved details visible in cards, reply panels and full post pages. */
export default function PostMetadata({ post, onClick, spacing = 'mx-4 mb-2', kindSaid = false }: {
  post: Post;
  onClick?: () => void;
  spacing?: string;
  /** The card's own line already says Lost or Found (PostCard's `kindSaid`): only how to reach the author is drawn. */
  kindSaid?: boolean;
}) {
  const plan = post.post_metadata?.plan === true;
  const source = postSource(post);
  return <>
      {source && (
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
          data-testid="postSourceLink"
          className={`${spacing} flex items-center gap-2 rounded-xl border border-app bg-app-surface-hover px-3 py-2 text-xs font-semibold text-app-link transition hover:shadow-sm`}
        >
          <Newspaper className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{source.label}</span>
          <ExternalLink className="ml-auto h-3 w-3 flex-shrink-0" aria-hidden />
        </a>
      )}
      {(post.post_type === 'event') && (post.event_date || post.event_venue) && (
        <div className={`${spacing} p-3 bg-blue-50 rounded-xl border-l-4 border-blue-400 space-y-1${onClick ? ' cursor-pointer' : ''}`} onClick={onClick}>
          {post.event_date && (
            <div className="flex items-center gap-2 text-xs text-blue-800">
              <Calendar className="w-3.5 h-3.5 flex-shrink-0" />
              <span>
                {eventTime(post.event_date, plan)}
                {post.event_end_date ? ` – ${eventTime(post.event_end_date, plan)}` : ''}
              </span>
            </div>
          )}
          {post.event_venue && (
            <div className="flex items-center gap-2 text-xs text-blue-800">
              <MapPin className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="min-w-0 break-words">{post.event_venue}</span>
            </div>
          )}
        </div>
      )}

      {post.post_type === 'deal' && (post.deal_business_name || post.deal_expires_at) && (
        <div className={`${spacing} p-3 bg-green-50 rounded-xl border-l-4 border-green-400 space-y-1${onClick ? ' cursor-pointer' : ''}`} onClick={onClick}>
          {post.deal_business_name && (
            <div className="flex items-center gap-2 text-xs text-green-800">
              <Store className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="min-w-0 break-words">{post.deal_business_name}</span>
            </div>
          )}
          {post.deal_expires_at && (
            <div className="flex items-center gap-2 text-xs text-green-800">
              <Clock className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Expires {new Date(post.deal_expires_at).toLocaleDateString(undefined, { timeZone: 'UTC' })}</span>
            </div>
          )}
        </div>
      )}

      {post.post_type === 'lost_found' && post.lost_found_type && !(kindSaid && !post.lost_found_contact_pref) && (
        <div className={`${spacing} p-3 bg-yellow-50 rounded-xl border-l-4 border-yellow-400${onClick ? ' cursor-pointer' : ''}`} onClick={onClick}>
          <div className="flex items-center gap-2 text-xs text-yellow-800 font-bold">
            {post.lost_found_type === 'lost' ? <Search className="w-3.5 h-3.5 flex-shrink-0" /> : <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />}
            {!kindSaid && <span className="uppercase">{post.lost_found_type}</span>}
            {post.lost_found_contact_pref && <span className="font-normal">{kindSaid ? '' : '· '}Contact: {lostFoundContactLabel(post.lost_found_contact_pref)}</span>}
          </div>
        </div>
      )}

      {['service_offer', 'ask_local', 'recommendation'].includes(post.post_type) && post.service_category && (
        <div className={`${spacing} p-3 bg-violet-50 rounded-xl border-l-4 border-violet-400${onClick ? ' cursor-pointer' : ''}`} onClick={onClick}>
          <div className="flex items-center gap-2 text-xs text-violet-800">
            <Wrench className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="min-w-0 break-words">{post.service_category}</span>
          </div>
        </div>
      )}

  </>;
}
