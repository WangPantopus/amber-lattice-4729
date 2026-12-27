// ============================================================
// LINK PREVIEW ENDPOINTS
// Fetches Open Graph metadata for external URLs
// ============================================================

import { get } from '../client';

/**
 * Text only in every feed: the linked page's own image is never loaded (see backend/routes/linkPreview.js). In a chat,
 * `imageUrl` is a picture of the page Pantopus fetched, re-encoded and serves itself.
 */
export interface LinkPreviewData {
  title: string | null;
  description: string | null;
  siteName: string | null;
  url: string;
  imageUrl?: string | null;
}

/**
 * Fetch Open Graph metadata for an external URL.
 * Results are cached server-side for 1 hour.
 */
export function getLinkPreview(url: string): Promise<LinkPreviewData> {
  // A link that can't preview is routine, not an error worth a dev overlay.
  return get(`/api/link-preview?url=${encodeURIComponent(url)}`, undefined, { suppressDevErrorOverlay: true });
}

/** The same for a link in a chat, with the page's picture as Pantopus serves it. */
export function getChatLinkPreview(url: string): Promise<LinkPreviewData> {
  return get(`/api/link-preview?chat=1&url=${encodeURIComponent(url)}`, undefined, { suppressDevErrorOverlay: true });
}
