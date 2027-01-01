/** A photo or video of a message, as the group in its bubble and the full-screen viewer show it. */
export interface MediaItem {
  key: string;
  kind: 'photo' | 'video';
  /** The file itself, read with the person's sign-in. */
  url: string;
  /** What stands for it at a bubble's size: a small copy of a photo, a video's first frame. Null when there is none. */
  stillUrl: string | null;
  /** A live photo's clip. */
  liveUrl?: string;
  name?: string;
  alt: string;
  width?: number;
  height?: number;
  durationMs?: number;
}

type Attachment = Record<string, any>;
const typeOf = (file: Attachment) => String(file?.mime_type || '');
const size = (value: unknown) => (Number(value) > 0 ? Number(value) : undefined);

/** Only a chat's own files answer with a small copy, under the same check of who may read them. */
export function smallCopy(url: string): string {
  try {
    const parsed = new URL(url, 'https://pantopus.invalid');
    if (!/^\/api\/chat\/files\/[a-f0-9-]+$/i.test(parsed.pathname)) return url;
    parsed.searchParams.set('variant', 'thumbnail');
    return url.startsWith('/') ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
  } catch { return url; }
}

/** What can be shown as a picture or played, in the order it was sent; `files` are the rest. */
export function splitAttachments(attachments: Attachment[], all: Attachment[], caption: string | null): { media: MediaItem[]; files: Attachment[] } {
  const media: MediaItem[] = [];
  const files: Attachment[] = [];
  attachments.forEach((file, index) => {
    const url = file?.file_url as string | undefined;
    const kind = typeOf(file).startsWith('image/') ? 'photo' : typeOf(file).startsWith('video/') ? 'video' : null;
    if (!url || !kind) { files.push(file); return; }
    const clip = file.id && file.live_video_file_id ? all.find((one) => one.id === file.live_video_file_id && one.live_photo_file_id === file.id) : undefined;
    media.push({
      key: String(file.id || index), kind, url, name: file.original_filename, alt: caption ? `Photo: ${caption}` : 'Photo',
      stillUrl: file.thumbnail_url || (kind === 'photo' ? smallCopy(url) : null), liveUrl: clip?.file_url,
      width: size(file.width), height: size(file.height), durationMs: size(file.duration_ms),
    });
  });
  return { media, files };
}

/** "2.4 MB", or nothing when the size isn't known. */
export function sizeText(bytes: unknown): string | null {
  const count = Number(bytes);
  if (!(count > 0)) return null;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)} MB`;
  return count >= 1000 ? `${Math.round(count / 1000)} KB` : `${count} B`;
}

/** "PDF", "Word document", else the name's own ending. */
export function fileKind(file: Attachment): string {
  const type = typeOf(file);
  if (type === 'application/pdf') return 'PDF';
  if (/wordprocessingml|msword/.test(type)) return 'Word document';
  if (/spreadsheetml|ms-excel|csv/.test(type)) return 'Spreadsheet';
  if (/presentationml|powerpoint/.test(type)) return 'Presentation';
  if (type.startsWith('audio/')) return 'Audio';
  if (/zip|compressed/.test(type)) return 'Archive';
  if (type.startsWith('text/')) return 'Text';
  const ending = /\.([a-z0-9]{1,5})$/i.exec(String(file.original_filename || ''))?.[1];
  return ending ? ending.toUpperCase() : 'File';
}
