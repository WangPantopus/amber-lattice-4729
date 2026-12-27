import { useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import * as api from '@pantopus/api';

const BUTTON = 'rounded-lg border border-app-strong px-3 py-2 text-sm font-medium text-app-strong hover:bg-surface-raised disabled:opacity-50';

/** An item's photo: uploaded as soon as it is chosen, and on the item once the item is saved. */
export default function ItemPhoto({ businessId, url, onChange, onBusy }: {
  businessId: string;
  url: string;
  onChange: (photo: { image_url: string; image_file_id: string | null }) => void;
  /** While it uploads the item can't be saved: it would be saved without it. */
  onBusy?: (busy: boolean) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setUploading(true);
    onBusy?.(true);
    try {
      const photo = await api.upload.uploadCatalogItemPhoto(businessId, file);
      onChange({ image_url: photo.url, image_file_id: photo.file_id });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'That photo didn’t upload. Please try again.');
    } finally {
      setUploading(false);
      onBusy?.(false);
    }
  };

  return (
    <div>
      <span className="block text-sm font-medium text-app-strong mb-1">Photo</span>
      <div className="flex items-center gap-3">
        {url ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={url} alt="" className="h-20 w-20 shrink-0 rounded-lg border border-app object-cover" data-testid="item-photo" />
        ) : (
          <button type="button" onClick={() => picker.current?.click()} disabled={uploading} aria-label="Add a photo"
            className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-dashed border-app-strong bg-surface text-app-secondary hover:bg-surface-raised disabled:opacity-50">
            <ImagePlus className="h-6 w-6" aria-hidden />
          </button>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => picker.current?.click()} disabled={uploading} className={BUTTON}>{uploading ? 'Uploading…' : url ? 'Change photo' : 'Add a photo'}</button>
          {url && <button type="button" onClick={() => onChange({ image_url: '', image_file_id: null })} disabled={uploading} className={BUTTON}>Remove</button>}
        </div>
        <input ref={picker} type="file" accept="image/*" className="hidden" data-testid="item-photo-input"
          onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
