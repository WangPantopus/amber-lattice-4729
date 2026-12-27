/**
 * What a chat attachment says about itself beyond its name, type and size, so an app can draw it at its real shape
 * before anything is downloaded: `width` and `height` (upright pixels), `duration_ms` (video) and `thumbnail_url`
 * (a 512 px preview; for a video, the still its sender's app made). A field that isn't there is unknown.
 */
const PREVIEWED_IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif']);

const amount = (value, max) => (Number.isSafeInteger(value) && value > 0 && value <= max ? value : null);

function chatAttachmentDetails(fileId, mimeType, metadata) {
  const width = amount(metadata?.width, 100_000);
  const height = amount(metadata?.height, 100_000);
  const duration = amount(metadata?.duration_ms, 24 * 60 * 60 * 1000);
  const previewed = PREVIEWED_IMAGES.has(mimeType) || (String(mimeType).startsWith('video/') && Boolean(metadata?.poster_file_id));
  return {
    ...(width && height ? { width, height } : {}),
    ...(duration ? { duration_ms: duration } : {}),
    ...(previewed ? { thumbnail_url: `/api/chat/files/${fileId}?variant=thumbnail` } : {}),
  };
}

module.exports = { chatAttachmentDetails, PREVIEWED_IMAGES };
