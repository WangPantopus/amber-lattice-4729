import { Backpack, BellOff, CalendarDays, Coffee, CreditCard, Dog, Flag, Footprints, House, Mail, Package, Store, Sun, Tag, Trash2, Users, Utensils, Wrench } from 'lucide-react';
import type { Look } from '@/components/takenCareOf/parts';

const AMBER = 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300';
const GREEN = 'bg-app-home-bg text-app-home';
const BLUE = 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300';
const RED = 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300';
const VIOLET = 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300';

/** What each kind of thing in a day looks like. */
export const LOOKS = {
  food: { icon: Utensils, tile: AMBER },
  coffee: { icon: Coffee, tile: AMBER },
  walk: { icon: Footprints, tile: GREEN },
  help: { icon: Wrench, tile: BLUE },
  people: { icon: Users, tile: BLUE },
  peopleWaiting: { icon: Users, tile: AMBER },
  bag: { icon: Backpack, tile: BLUE },
  card: { icon: Mail, tile: RED },
  shop: { icon: Store, tile: VIOLET },
  money: { icon: CreditCard, tile: BLUE },
  moneyTrouble: { icon: CreditCard, tile: AMBER },
  price: { icon: Tag, tile: BLUE },
  golf: { icon: Flag, tile: GREEN },
  bins: { icon: Trash2, tile: GREEN },
  pet: { icon: Dog, tile: AMBER },
  packages: { icon: Package, tile: BLUE },
  home: { icon: House, tile: GREEN },
  calendar: { icon: CalendarDays, tile: BLUE },
  sun: { icon: Sun, tile: AMBER },
  noNotices: { icon: BellOff, tile: AMBER },
} satisfies Record<string, Look>;
