import Link from 'next/link';
import type { ChatMessage } from '@pantopus/types';

/** Under a message: its time and receipt, or where its send stands and what can be done about it. */
export default function DeliveryStatus({ msg, isMine, time, onRetry, onRemovePending }: {
  msg: ChatMessage;
  isMine: boolean;
  time: string;
  onRetry?: (messageId: string) => void;
  onRemovePending?: (messageId: string) => void;
}) {
  const pending = msg as ChatMessage & { _queued?: boolean; _outbox?: boolean; _error?: string; _replyRoomHref?: string; _canRetryReply?: boolean; _progress?: number };
  const isFailed = msg._failed;
  const receipt = isMine ? ((msg as ChatMessage & { read_at?: string }).read_at ? 'Read' : 'Sent') : null;
  const isEdited = msg.edited || msg.is_edited;
  return (
    <div className={`text-[10px] text-app-muted mt-0.5 ${isMine ? 'text-right mr-1' : 'ml-1'}`}>
      {isFailed && msg._refused ? (
        <span className="text-red-500">Not sent{' '}
          {pending._canRetryReply && onRetry && <button type="button" className="underline hover:text-red-600 cursor-pointer"
            onClick={() => onRetry(msg.id)}>Retry</button>}
        </span>
      ) : isFailed ? (
        <span className="text-red-500">
          Failed to send{' '}
          {onRetry && (
            <button
              type="button"
              className="underline hover:text-red-600 cursor-pointer"
              onClick={() => onRetry(msg.id)}
            >
              Retry
            </button>
          )}
        </span>
      ) : msg._optimistic ? (pending._queued ? 'Queued' : pending._progress !== undefined && pending._progress < 1 ? `Sending… ${Math.floor(pending._progress * 100)}%` : 'Sending…') : <>{isEdited && <span>edited · </span>}{time}{receipt && ` · ${receipt}`}</>}
      {pending._outbox && (isFailed || pending._queued) && onRemovePending && (
        <button type="button" className="ml-2 underline" onClick={() => onRemovePending(msg.id)}>Remove</button>
      )}
      {pending._outbox && !isFailed && !pending._queued && pending._progress !== undefined && pending._progress < 1 && onRemovePending && (
        <button type="button" className="ml-2 underline" onClick={() => onRemovePending(msg.id)}>Cancel</button>
      )}
      {(isFailed || pending._queued && pending._replyRoomHref) && pending._error && (
        <div className="text-red-500">{pending._error}
          {pending._replyRoomHref && <Link href={pending._replyRoomHref} className="ml-1 underline">Open original conversation</Link>}
        </div>
      )}
    </div>
  );
}
