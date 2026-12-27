import { plainFields } from './plainFields';
import type { ChatMessageView } from './types';

/** A place on the map, opened in a maps app. */
export default function LocationMessage({ view: { metadata, text: msgText, isMine } }: { view: ChatMessageView }) {
  const meta = plainFields(metadata);
  const address = meta.address || msgText || 'Shared location';
  const lat = meta.latitude;
  const lng = meta.longitude;
  const mapsUrl = lat && lng ? `https://www.google.com/maps?q=${lat},${lng}` : '#';
  return (
    <a
      href={mapsUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`block rounded-2xl overflow-hidden border ${
        isMine ? 'bg-primary-600 border-primary-500' : 'bg-surface border-app'
      } ${isMine ? 'rounded-br-md' : 'rounded-bl-md'}`}
    >
      <div className="px-3.5 py-2.5">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-lg">📍</span>
          <span className={`text-xs font-semibold ${isMine ? 'text-white' : 'text-app'}`}>Location</span>
        </div>
        <div className={`text-sm ${isMine ? 'text-blue-100' : 'text-app-text-secondary'}`}>{address}</div>
      </div>
      <div className={`px-3.5 py-2 border-t ${isMine ? 'border-primary-400' : 'border-app'} flex items-center gap-1.5`}>
        <span className="text-xs">🧭</span>
        <span className={`text-xs font-medium ${isMine ? 'text-white' : 'text-primary-600'}`}>Open in Maps</span>
      </div>
    </a>
  );
}
