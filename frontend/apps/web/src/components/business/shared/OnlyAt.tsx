import { MapPin } from 'lucide-react';
import { onlyAt } from './placeNames';

/** "Only at Downtown, Camas", on an item that isn't sold at every location. */
export default function OnlyAt({ ids, locations }: { ids?: string[] | null; locations: Parameters<typeof onlyAt>[1] | null | undefined }) {
  const words = onlyAt(ids, locations ?? []);
  if (!words) return null;
  return <p className="mt-1.5 flex items-start gap-1 text-xs font-medium text-app-text-secondary" data-testid="only-at"><MapPin className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {words}</p>;
}
