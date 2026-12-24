import { useChatMedia } from '@/hooks/useChatMedia';

/** Only private chat files support this bounded, authorization-checked preview. */
function chatImagePreview(url: string): string {
  try {
    const parsed = new URL(url, 'https://pantopus.invalid');
    if (!/^\/api\/chat\/files\/[a-f0-9-]+$/i.test(parsed.pathname)) return url;
    parsed.searchParams.set('variant', 'thumbnail');
    return url.startsWith('/') ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
  } catch { return url; }
}

export default function ChatPhoto({ url, accountId, roomId, messageId, alt }: { url: string; accountId?: string | null; roomId: string; messageId: string; alt: string }) {
  const media = useChatMedia(chatImagePreview(url), accountId, roomId, messageId);
  if (!media.url) return <span role="status" className="block p-3 text-xs">{media.loading ? 'Loading photo…' : 'Photo unavailable. Open to retry.'}</span>;
  return <img src={media.url} onError={media.rejectMedia} alt={alt} className="rounded-lg transition-opacity hover:opacity-90"
    loading="lazy" decoding="async" style={{ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: 'min(180px, 48vw)', objectFit: 'contain' }} />;
}
