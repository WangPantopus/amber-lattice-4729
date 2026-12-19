import type { ImportErrorDetails, ImportItem, ImportJob, ImportLaneOffer, ImportMode } from '@pantopus/api/endpoints/catalogImport';
import { apiError } from '@/components/money/money';
import { clockTime } from '@/components/storefront/storeWords';

export type Lane = 'url' | 'photos' | 'pos' | 'csv' | 'template';

/** What publishing makes of an item: the server's own rule (addendum I1), worked out again as the owner edits it. */
export function modeOf(item: Pick<ImportItem, 'kind' | 'price_cents' | 'price_max_cents' | 'duration_minutes'>): ImportMode {
  if (item.kind === 'product' || item.kind === 'menu_item') {
    return item.price_cents !== null && item.price_cents >= 100 && item.price_max_cents === null ? 'order_pickup' : 'display_only';
  }
  const timed = item.duration_minutes !== null && item.duration_minutes >= 5 && item.duration_minutes <= 1440;
  if (['service', 'class', 'rental'].includes(item.kind) && timed) return 'book_online';
  if (['service', 'class', 'rental', 'event'].includes(item.kind)) return 'ask_quote';
  return 'display_only';
}

export const MODE: Record<ImportMode, { label: string; tone: string }> = {
  order_pickup: { label: 'Order for pickup', tone: 'bg-green-100 text-green-700' },
  book_online: { label: 'Book online', tone: 'bg-blue-100 text-blue-700' },
  ask_quote: { label: 'Ask for a quote', tone: 'bg-violet-100 text-violet-700' },
  display_only: { label: 'Shown on your page', tone: 'bg-app-surface-sunken text-app-text-secondary' },
};

const SOURCE: Record<string, string> = {
  shopify: 'your Shopify store', woocommerce: 'your WooCommerce store', jsonld: 'your website', pdf: 'your PDF', claude_web: 'your website',
  claude_vision: 'your photos', csv: 'your spreadsheet', template: 'a starter list',
};
/** "From your Shopify store · sunrisebakery.com" */
export function sourceLine(job: ImportJob): string {
  const from = job.detected_platform ? SOURCE[job.detected_platform] : null;
  const where = job.lane === 'url' || job.lane === 'csv' || job.lane === 'pdf' ? job.source_ref : null;
  return [from && `From ${from}`, where].filter(Boolean).join(' · ');
}

export const LANE_LABEL: Record<Lane, string> = {
  url: 'From your website', photos: 'Photos or a PDF', pos: 'Connect your register', csv: 'A spreadsheet (CSV)', template: 'A starter list',
};

export interface ImportProblem { text: string; code: string; lanes: Lane[] }
const laneOf = (offer: string): Lane | null => (['url', 'photos', 'pos', 'csv', 'template'].includes(offer) ? (offer as Lane) : null);

/** Why an import didn't work, and the other ways to offer: the same whether the call failed or the job did. */
export function problemOf(code: string | null | undefined, text: string, offers: (ImportLaneOffer | string)[] | undefined, resetsAt?: string | null): ImportProblem {
  const lanes = (offers ?? []).map(laneOf).filter((lane): lane is Lane => lane !== null);
  if (code === 'ROBOTS_DISALLOWED' && lanes.length === 0) lanes.push('photos', 'csv');
  const back = code === 'AI_QUOTA_EXCEEDED' ? clockTime(resetsAt) : null;
  return { code: code ?? '', text: back ? `${text} You can again at ${back}.` : text, lanes };
}
export function importProblem(error: unknown): ImportProblem {
  const { code, message } = apiError(error);
  const details = (error as { data?: { details?: ImportErrorDetails } } | null)?.data?.details;
  return problemOf(code, message, details?.suggested_lanes, details?.resets_at);
}

// ---- Photos ----

const LONGEST = 1600;
export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';

/**
 * A photo made smaller in this browser (1,600 px on its longest side) before it is sent: quicker on a shop's Wi-Fi, and
 * without where and when it was taken. One this browser can't open (an iPhone's HEIC, on most) goes as it is.
 */
export async function smaller(file: File): Promise<File> {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const draw = canvas.getContext('2d');
    if (!draw) return file;
    // A clear background would turn black as a JPEG.
    draw.fillStyle = '#ffffff';
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

const MB = 1024 * 1024;
/** What can be sent together, or what is wrong with it: one to six pictures, or one PDF. */
export function checkFiles(files: File[]): string | null {
  const pdfs = files.filter((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
  if (pdfs.length && files.length > 1) return 'Choose one PDF, or up to 6 photos.';
  if (pdfs.length) return pdfs[0].size > 10 * MB ? 'That PDF is over 10 MB. Send a smaller one, or photos of its pages.' : null;
  if (files.length > 6) return 'Choose up to 6 photos.';
  if (files.some((file) => !file.type.startsWith('image/') && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name))) return 'Choose photos (JPEG, PNG, WebP or HEIC) or a PDF.';
  return null;
}
