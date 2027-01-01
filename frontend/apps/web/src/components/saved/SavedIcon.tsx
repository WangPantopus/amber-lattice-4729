import {
  Bookmark, CalendarDays, ClipboardList, Leaf, MapPin, Newspaper, Package, Search, ShoppingBag, Store, TicketPercent, type LucideIcon,
} from 'lucide-react';
import type { SavedCategoryKey } from './saved';

const LOOKS: Record<SavedCategoryKey, { Icon: LucideIcon; tone: string }> = {
  posts: { Icon: Newspaper, tone: 'bg-app-personal-bg text-app-personal' },
  plans: { Icon: CalendarDays, tone: 'bg-app-personal-bg text-app-personal' },
  tasks: { Icon: ClipboardList, tone: 'bg-app-home-bg text-app-home' },
  items: { Icon: ShoppingBag, tone: 'bg-app-home-bg text-app-home' },
  products: { Icon: Package, tone: 'bg-app-business-bg text-app-business' },
  businesses: { Icon: Store, tone: 'bg-app-business-bg text-app-business' },
  offers: { Icon: TicketPercent, tone: 'bg-app-business-bg text-app-business' },
  places: { Icon: MapPin, tone: 'bg-app-surface-sunken text-app-secondary' },
  guide: { Icon: Leaf, tone: 'bg-app-home-bg text-app-home' },
  searches: { Icon: Search, tone: 'bg-app-surface-sunken text-app-secondary' },
};

/** A category's tile, on its row in the Record tab and on a saved thing with no picture. */
export default function SavedIcon({ category, className }: { category: SavedCategoryKey; className: string }) {
  const { Icon, tone } = LOOKS[category] ?? { Icon: Bookmark, tone: 'bg-app-surface-sunken text-app-secondary' };
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center ${tone} ${className}`}>
      <Icon className="h-[1.125rem] w-[1.125rem]" />
    </span>
  );
}
