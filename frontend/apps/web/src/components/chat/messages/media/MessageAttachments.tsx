import { Download, FileText } from 'lucide-react';
import type { ChatMessageView } from '../types';
import MediaGrid from './MediaGrid';
import { fileKind, sizeText, splitAttachments } from './mediaItems';
import { useOpenMedia } from './MediaViewerContext';

/** The photos and videos of a message in one group, then its files. */
export default function MessageAttachments({ view }: { view: ChatMessageView }) {
  const { msg, isMine, showText, text, attachments, allAttachments, currentUserId } = view;
  const open = useOpenMedia();
  const { media, files } = splitAttachments(attachments, allAttachments, showText ? text : null);
  const source = { accountId: currentUserId, roomId: msg.room_id, messageId: msg.id };
  return (
    <div className="max-w-full space-y-1">
      {media.length > 0 && <MediaGrid items={media} {...source} onOpen={(at) => open({ media, at, source })} />}
      {files.map((file, index) => {
        const name = String(file.original_filename || `Attachment ${index + 1}`);
        const url = file.file_url as string | undefined;
        const detail = [fileKind(file), sizeText(file.file_size)].filter(Boolean).join(' · ');
        const row = `flex w-72 max-w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ${isMine ? 'bg-primary-600 text-white hover:bg-primary-700' : 'border border-app bg-surface text-app hover:bg-app-hover'}`;
        const body = (
          <>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${isMine ? 'bg-white/20' : 'bg-primary-50 text-primary-700'}`}><FileText className="h-5 w-5" aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{name}</span>
              <span className={`block truncate text-xs ${isMine ? 'text-white/80' : 'text-app-text-secondary'}`}>{detail}</span></span>
          </>
        );
        return file.mime_type === 'application/pdf' && url
          ? <button key={file.id || index} type="button" className={row} onClick={() => open({ pdf: { url, title: name }, source })}>{body}</button>
          : <a key={file.id || index} href={url || '#'} download={name} rel="noopener noreferrer" className={row}>{body}<Download className="h-4 w-4 shrink-0" aria-label="Download" /></a>;
      })}
    </div>
  );
}
