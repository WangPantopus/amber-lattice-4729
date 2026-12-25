import { entityIdFromText } from './entityId';
import { plainFields } from './plainFields';
import type { ChatMessageView } from './types';

/** A shared task. */
export default function TaskMessage({ view: { metadata, text: msgText, isMine } }: { view: ChatMessageView }) {
  const meta = plainFields(metadata);
  const gigId = meta.gigId || meta.gig_id || entityIdFromText(msgText, 'gigs');
  const title = meta.title || msgText || 'Task';
  const category = meta.category;
  const status = meta.status;
  const price = meta.price;

  return (
    <a
      href={gigId ? `/app/gigs/${gigId}` : '#'}
      className={`block rounded-2xl overflow-hidden border ${
        isMine ? 'bg-primary-600 border-primary-500' : 'bg-surface border-app'
      } ${isMine ? 'rounded-br-md' : 'rounded-bl-md'} hover:opacity-90 transition-opacity`}
    >
      <div className="px-3.5 py-2.5">
        <div className="flex items-start gap-2">
          <span className="text-lg mt-0.5">💼</span>
          <div className="flex-1 min-w-0">
            <div className={`text-sm font-semibold ${isMine ? 'text-white' : 'text-app'} line-clamp-2`}>
              {title}
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {category && (
                <span className={`text-xs ${isMine ? 'text-blue-200' : 'text-app-text-secondary'}`}>{category}</span>
              )}
              {status && (
                <span className={`text-xs capitalize ${isMine ? 'text-blue-200' : 'text-app-text-secondary'}`}>
                  {String(status).replace(/_/g, ' ')}
                </span>
              )}
            </div>
          </div>
          {price != null && (
            <span className={`text-sm font-bold ${isMine ? 'text-white' : 'text-app'} whitespace-nowrap`}>
              {String(price).startsWith('$') ? price : `$${Number(price).toFixed(0)}`}
            </span>
          )}
        </div>
      </div>
      <div className={`px-3.5 py-2 border-t ${isMine ? 'border-primary-400' : 'border-app'} flex items-center gap-1.5`}>
        <span className="text-xs">🔗</span>
        <span className={`text-xs font-medium ${isMine ? 'text-white' : 'text-primary-600'}`}>View Task</span>
      </div>
    </a>
  );
}
