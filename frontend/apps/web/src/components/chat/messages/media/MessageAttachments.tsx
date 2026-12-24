import type { ChatMessageView } from '../types';
import ChatPhoto from './ChatPhoto';
import ChatVideo from './ChatVideo';

/** What a message carries, opened full screen: a photo (with its clip when it is a live photo) or a PDF. */
export interface AttachmentPreview { url: string; title?: string; mimeType?: string; liveUrl?: string }

/** The photos, videos and files of a message, under its words. */
export default function MessageAttachments({ view, onPreview }: { view: ChatMessageView; onPreview: (preview: AttachmentPreview) => void }) {
  const { msg, isMine, showText, text: msgText, attachments, allAttachments, currentUserId, onImageClick } = view;
  return (
    <div className={`${showText ? 'mt-2' : ''} space-y-2`}>
      {attachments.map((a: Record<string, any>, i: number) => {
        const mime = String(a?.mime_type || '');
        const isImage = mime.startsWith('image/');
        const url = a?.file_url as string | undefined;
        const live = a.id && a.live_video_file_id
          ? allAttachments.find(clip => clip.id === a.live_video_file_id && clip.live_photo_file_id === a.id)
          : undefined;
        if (mime === 'application/pdf' && url) {
          return <button key={`${msg.id}-att-${i}`} type="button" className="block rounded-lg border p-3 text-left"
            onClick={() => onPreview({ url, title: a.original_filename, mimeType: mime })}>
            PDF · {a.original_filename || 'Tap to read'}
          </button>;
        }
        if (isImage && url) {
          return (
            <button
              key={`${msg.id}-att-${i}`}
              type="button"
              onClick={() => live || !onImageClick ? onPreview({ url, title: a.original_filename, liveUrl: live?.file_url }) : onImageClick(url, a.original_filename, msg.room_id, msg.id)}
              className={`block max-w-[min(100%,240px)] overflow-hidden rounded-lg text-left ${
                isMine ? 'bg-primary-700/40' : 'bg-black/[0.06]'
              }`}
            >
              {live && <span className="block px-2 py-1 text-xs">● LIVE</span>}
              <ChatPhoto url={url} accountId={currentUserId} roomId={msg.room_id} messageId={msg.id} alt={showText ? `Photo: ${msgText}` : 'Photo'} />
            </button>
          );
        }
        if (mime.startsWith('video/') && url) {
          return <ChatVideo key={`${msg.id}-att-${i}`} url={url} label={a.original_filename ? `Video: ${a.original_filename}` : 'Video'} />;
        }
        return (
          <a
            key={`${msg.id}-att-${i}`}
            href={url || '#'}
            download={a.original_filename as string || 'attachment'}
            rel="noopener noreferrer"
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs ${
              isMine ? 'bg-primary-600 text-blue-100 hover:bg-primary-700' : 'bg-surface-muted text-app-text-strong hover-bg-app'
            } transition-colors`}
          >
            <span>📄</span>
            <span className="truncate flex-1">{a.original_filename as string || `Attachment ${i + 1}`}</span>
            <span>↓</span>
          </a>
        );
      })}
    </div>
  );
}
