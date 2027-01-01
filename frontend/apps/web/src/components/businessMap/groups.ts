// The business map's groups (CONTRACT §3): the catalog's kinds folded into twelve chips and `other`. The keys are fixed by
// the server; the labels are the chips; each has a colour for its listing pins and an icon from 15 zoom.

import {
  Baby,
  Briefcase,
  Car,
  Coffee,
  Dumbbell,
  PawPrint,
  Scissors,
  ShoppingBag,
  ShoppingBasket,
  Stethoscope,
  Store,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { BusinessMapGroup } from '@pantopus/api';

export interface Group {
  key: BusinessMapGroup;
  /** The chip's words; `other` has no chip. */
  label: string;
  /** The listing pin's colour: each carries white text and a white icon at 4.5:1 or more. */
  color: string;
  icon: LucideIcon;
}

export const GROUPS: Group[] = [
  { key: 'food_drink', label: 'Food & drink', color: '#B45309', icon: UtensilsCrossed },
  { key: 'coffee', label: 'Coffee', color: '#7C4A1E', icon: Coffee },
  { key: 'shops', label: 'Shops', color: '#6B4E9B', icon: ShoppingBag },
  { key: 'groceries', label: 'Groceries', color: '#15803D', icon: ShoppingBasket },
  { key: 'home_services', label: 'Home services', color: '#C2410C', icon: Wrench },
  { key: 'health', label: 'Health', color: '#BE123C', icon: Stethoscope },
  { key: 'beauty', label: 'Beauty', color: '#A21CAF', icon: Scissors },
  { key: 'auto', label: 'Auto', color: '#475569', icon: Car },
  { key: 'fitness', label: 'Fitness', color: '#0F766E', icon: Dumbbell },
  { key: 'pets', label: 'Pets', color: '#4D7C0F', icon: PawPrint },
  { key: 'kids', label: 'Kids', color: '#BE185D', icon: Baby },
  { key: 'professional', label: 'Professional', color: '#4338CA', icon: Briefcase },
  { key: 'other', label: '', color: '#5F6D7A', icon: Store },
];

const BY_KEY = new Map(GROUPS.map((g) => [g.key, g]));

export function groupOf(key: string | null | undefined): Group {
  return BY_KEY.get(key as BusinessMapGroup) ?? BY_KEY.get('other')!;
}

/** The chips, in the plan's order; `other` has none. */
export const GROUP_CHIPS = GROUPS.filter((g) => g.key !== 'other');

/** The three chips that filter rather than pick a group (CONTRACT §3). */
export type FilterChip = 'open_now' | 'on_pantopus' | 'verified';
export const FILTER_CHIPS: { key: FilterChip; label: string }[] = [
  { key: 'open_now', label: 'Open now' },
  { key: 'on_pantopus', label: 'On Pantopus' },
  { key: 'verified', label: 'Verified' },
];

/** The brand colour of a business on Pantopus (CONTRACT §1). */
export const PANTOPUS_BLUE = '#0369A1';
