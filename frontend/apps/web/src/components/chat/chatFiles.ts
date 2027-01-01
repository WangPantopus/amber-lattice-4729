// What a picked file becomes before it's sent, and whether it can be sent at all. The server's limits
// (backend/services/s3Service.js, chatMediaUpload.js), said when the file is picked instead of after a long upload.

export const MAX_CHAT_FILES = 5;
const MB = 1024 * 1024;
const LIMITS = { image: 10 * MB, video: 100 * MB, document: 25 * MB };
const IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif']);
const VIDEOS = new Set(['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm']);
const DOCUMENTS = new Set(['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain']);
// Browsers leave the type empty for some files (HEIC on Windows, Office files without Office).
const BY_EXTENSION: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo',
  webm: 'video/webm', pdf: 'application/pdf', doc: 'application/msword', xls: 'application/vnd.ms-excel', txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
export const CHAT_DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.txt,image/*,video/*';

// A phone's photo is 12 to 50 megapixels. This keeps it sharp on any screen, zoomed in too, at a fraction of the wait.
const LONGEST_SIDE = 3072;
const SHRINK_OVER_BYTES = 2.5 * MB;

const kindOf = (type: string) => (IMAGES.has(type) ? 'image' : VIDEOS.has(type) ? 'video' : DOCUMENTS.has(type) ? 'document' : null);

/** A large JPEG or PNG photo made smaller, upright, as a JPEG; the file itself when that isn't needed or can't be done here. */
async function shrinkPhoto(file: File, type: string): Promise<File> {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(type)) return file;
  if (file.size <= SHRINK_OVER_BYTES || (type === 'image/png' || type === 'image/webp') && file.size <= LIMITS.image) return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.86); });
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file; // Chrome can't open a HEIC; the server turns it into a JPEG
  } finally { bitmap?.close(); }
}

const named = (names: string[]) => (names.length === 1 ? `\u201c${names[0]}\u201d` : `${names.length} files`);

/** The picked files that can be sent, ready to go, and one plain sentence about the ones that can't. */
export async function prepareChatFiles(picked: File[], alreadyChosen: number): Promise<{ files: File[]; problem: string | null }> {
  const room = Math.max(0, MAX_CHAT_FILES - alreadyChosen);
  const files: File[] = [];
  const unsupported: string[] = [];
  const problems: string[] = [];
  for (const file of picked.slice(0, room)) {
    const type = file.type && kindOf(file.type) ? file.type : BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() || ''] || '';
    const kind = kindOf(type);
    if (!kind) { unsupported.push(file.name); continue; }
    const typed = file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
    const ready = kind === 'image' ? await shrinkPhoto(typed, type) : typed;
    if (!ready.size) problems.push(`\u201c${file.name}\u201d is empty.`);
    else if (ready.size > LIMITS[kind]) problems.push(`\u201c${file.name}\u201d is too large. ${kind === 'image' ? 'Photos' : kind === 'video' ? 'Videos' : 'Files'} can be up to ${LIMITS[kind] / MB} MB.`);
    else files.push(ready);
  }
  if (unsupported.length) problems.push(`${named(unsupported)} can\u2019t be sent. Photos, videos, PDF, Word, Excel and text files can.`);
  if (picked.length > room) problems.push(`A message can hold ${MAX_CHAT_FILES} files.`);
  return { files, problem: problems.length ? problems.join(' ') : null };
}

/** A still from the start of a video, for the conversation to show before it plays. Null when this browser can't play it. */
export async function videoPoster(file: File): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const ready = (event: string) => new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 4000);
      video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('unplayable')); }, { once: true });
    });
    const loaded = ready('loadeddata');
    video.src = url;
    await loaded;
    // The very first frame is often black.
    const sought = ready('seeked');
    video.currentTime = Math.min(0.5, (Number.isFinite(video.duration) ? video.duration : 1) / 10);
    await sought;
    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.8); });
  } catch {
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
