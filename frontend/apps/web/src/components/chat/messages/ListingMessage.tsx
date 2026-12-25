import Image from 'next/image';
import { CATEGORY_LABELS } from '@pantopus/ui-utils';
import { entityIdFromText } from './entityId';
import { plainFields } from './plainFields';
import type { ChatMessageView } from './types';

/** A shared marketplace listing. */
export default function ListingMessage({ view: { metadata, text: msgText, isMine } }: { view: ChatMessageView }) {
  const meta = plainFields(metadata);
  const listingId = meta.listingId || meta.listing_id || entityIdFromText(msgText, 'listings');
  const imageUrl = meta.imageUrl || meta.image_url;
  const isFree = meta.isFree ?? meta.is_free;
  const title = meta.title || msgText || 'Listing';
  const category = meta.category;
  const condition = meta.condition;
  const price = meta.price;

  return (
    <a
      href={listingId ? `/app/marketplace/${listingId}` : '#'}
      className={`block rounded-2xl overflow-hidden border ${
        isMine ? 'bg-primary-600 border-primary-500' : 'bg-surface border-app'
      } ${isMine ? 'rounded-br-md' : 'rounded-bl-md'} hover:opacity-90 transition-opacity`}
    >
      {imageUrl && (
        <div className="relative h-32 w-full min-h-32 overflow-hidden bg-surface-muted">
          <Image
            src={imageUrl as string}
            alt=""
            fill
            className="object-cover"
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 400px"
            quality={80}
          />
          <div className={`absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full text-xs font-bold ${
            isFree ? 'bg-green-700 text-white' : 'bg-surface text-app shadow'
          }`}>
            {isFree ? 'FREE' : price != null ? `$${Number(price).toFixed(0)}` : 'Make Offer'}
          </div>
        </div>
      )}
      <div className="px-3.5 py-2.5">
        <div className="flex items-start gap-2">
          {!imageUrl && <span className="text-lg mt-0.5">🏷️</span>}
          <div className="flex-1 min-w-0">
            <div className={`text-sm font-semibold ${isMine ? 'text-white' : 'text-app'} line-clamp-2`}>
              {title}
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {category && (
                <span className={`text-xs ${isMine ? 'text-blue-200' : 'text-app-text-secondary'}`}>
                  {(CATEGORY_LABELS as Record<string, string>)[category as string] || category}
                </span>
              )}
              {condition && (
                <span className={`text-xs ${isMine ? 'text-blue-200' : 'text-app-text-secondary'}`}>
                  {({ new: 'New', like_new: 'Like New', good: 'Good', fair: 'Fair', poor: 'Poor' } as Record<string, string>)[condition as string] || condition}
                </span>
              )}
            </div>
          </div>
          {!imageUrl && price != null && (
            <span className={`text-sm font-bold ${isMine ? 'text-white' : 'text-app'} whitespace-nowrap`}>
              {isFree ? 'FREE' : `$${Number(price).toFixed(0)}`}
            </span>
          )}
        </div>
      </div>
      <div className={`px-3.5 py-2 border-t ${isMine ? 'border-primary-400' : 'border-app'} flex items-center gap-1.5`}>
        <span className="text-xs">🔗</span>
        <span className={`text-xs font-medium ${isMine ? 'text-white' : 'text-primary-600'}`}>View Listing</span>
      </div>
    </a>
  );
}
