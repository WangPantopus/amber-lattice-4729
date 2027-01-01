import { MapPin } from 'lucide-react';
import { areaName, type SearchedArea } from './FewFound';

/** Where "Order, book & shop" looks for somebody without a home, and the way to look somewhere else. */
export default function AreaLine({ area }: { area: SearchedArea }) {
  if (!area.label) return null;
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-1.5 text-sm text-app-text-secondary" data-testid="search-area">
      <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">Looking around <strong className="font-semibold text-app-text">{areaName(area.label)}</strong></span>
      <button type="button" onClick={area.change} className="min-h-[36px] font-semibold text-app-link hover:underline">Change area</button>
    </p>
  );
}
