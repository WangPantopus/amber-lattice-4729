import { ExternalLink } from 'lucide-react';
import QRCode from '@/components/ui/QRCode';
import Drawer from '@/components/storefront/Drawer';
import { printQrCard } from '@/components/money/printQrCard';
import { copyWithWord } from '../money/copyWithWord';
import type { ItemRow } from './ItemList';

const CODE = 'item-qr-card';
const BUTTON = 'flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-50';

/**
 * One item's own link: to look at as a customer, to copy, and to print as a code. It stays the same while the item is changed,
 * sells out or comes back, so a printed code is never wrong about the price: it says none.
 */
export default function ItemShare({ item, pageHref, ordering, onClose }: {
  item: ItemRow;
  /** The business's public page; null while it isn't published. */
  pageHref: string | null;
  /** The business takes orders on its page. */
  ordering: boolean;
  onClose: () => void;
}) {
  const ordered = ordering && item.is_orderable === true;
  const path = pageHref ? `${pageHref}?${ordered ? 'order=1&' : ''}item=${item.id}` : null;
  const url = path ? `${window.location.origin}${path}` : null;
  const waits = !pageHref ? 'Your page isn’t published yet. This item gets its link once it is.'
    : item.status === 'draft' ? `${item.name} is a draft. Its link starts to work once you show it on your page.`
      : item.is_orderable && !ordering ? 'You aren’t taking orders right now, so people who open this can look but not order.'
        : item.is_orderable && item.in_stock === false ? 'It’s sold out right now. The link says so, and shows what else you have.' : null;
  return (
    <Drawer title="Link and code" onClose={onClose}>
      <div className="space-y-5" data-testid="item-share">
        <p className="text-base font-semibold text-app-text">{item.name}</p>
        {waits && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="item-share-waits">{waits}</p>}
        {url && (
          <>
            <div id={CODE} className="flex justify-center"><QRCode value={url} size={220} label={`QR code that opens ${item.name}`} /></div>
            <p className="break-all text-center text-xs text-app-text-secondary">{url}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => void copyWithWord(url, 'Link copied')} className={`${BUTTON} bg-violet-600 text-white hover:bg-violet-700`}>Copy link</button>
              <button type="button" onClick={() => printQrCard({ codeId: CODE, title: item.name, above: [ordered ? 'Scan to order for pickup' : 'Scan to see it'], below: [`${window.location.host}${pageHref}`] })}
                className={`${BUTTON} border border-app-border text-app-text hover:bg-app-hover`}>Print code</button>
            </div>
            {item.status === 'active' && (
              <a href={path!} target="_blank" rel="noopener" className={`${BUTTON} w-full border border-app-border text-app-text hover:bg-app-hover`}>
                <ExternalLink className="h-4 w-4" aria-hidden /> See it as a customer
              </a>
            )}
            <p className="text-xs text-app-text-secondary">Put it on your website, in a message to your regulars, or on your counter. Nobody needs an account to open it.</p>
          </>
        )}
      </div>
    </Drawer>
  );
}
