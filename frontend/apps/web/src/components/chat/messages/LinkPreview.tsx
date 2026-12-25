'use client';

import { useQuery } from '@tanstack/react-query';
import { getApiBaseUrl, linkPreview } from '@pantopus/api';

/** The first link in a message to anywhere but Pantopus; a Pantopus one has its own card. */
const FIRST_LINK = /https?:\/\/[^\s<>"']+/i;
const OURS = /^(www\.)?pantopus\.com$/i;

/** A link without the punctuation a sentence ends it with. Counted from the end: a pattern takes far longer on a run of ")". */
function withoutEnding(link: string): string {
  let end = link.length;
  while (end > 0 && '.,!?;:)]}'.includes(link[end - 1])) end -= 1;
  return link.slice(0, end);
}

export function outsideLink(text: string): string | null {
  const found = withoutEnding(FIRST_LINK.exec(text)?.[0] ?? '');
  if (!found) return null;
  try {
    const { host, href } = new URL(found);
    return OURS.test(host) || host === window.location.host ? null : href;
  } catch { return null; }
}

/**
 * A link's page: its picture, title and site. The picture comes from Pantopus, which fetched and re-encoded it: nothing
 * here ever loads from the site itself. Nothing shows while it loads or when the page has nothing to say.
 */
export default function LinkPreview({ url, isMine }: { url: string; isMine: boolean }) {
  const preview = useQuery({
    queryKey: ['chat-link', url], queryFn: () => linkPreview.getChatLinkPreview(url), staleTime: Infinity, retry: false, refetchOnWindowFocus: false,
  });
  const page = preview.data;
  if (!page || (!page.title && !page.description)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" data-testid="chat-link-preview"
      className={`mt-1 block w-72 max-w-full overflow-hidden rounded-2xl border border-app-border bg-app-surface text-left shadow-sm hover:bg-app-hover ${isMine ? 'ml-auto' : ''}`}>
      {page.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- a small JPEG this app's own API re-encoded
        <img src={`${getApiBaseUrl()}${page.imageUrl}`} alt="" loading="lazy" className="h-36 w-full bg-app-surface-sunken object-cover"
          onError={(event) => { event.currentTarget.style.display = 'none'; }} />
      )}
      <span className="block px-4 py-3">
        <span className="block truncate text-xs font-medium text-app-text-secondary">{page.siteName || new URL(url).hostname.replace(/^www\./, '')}</span>
        {page.title && <span className="mt-0.5 line-clamp-2 text-sm font-semibold text-app-text [overflow-wrap:anywhere]">{page.title}</span>}
        {page.description && <span className="mt-0.5 line-clamp-2 text-xs text-app-text-secondary [overflow-wrap:anywhere]">{page.description}</span>}
      </span>
    </a>
  );
}
