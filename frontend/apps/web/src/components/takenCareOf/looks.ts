import { Backpack, CalendarClock, CalendarDays, CalendarSync, Check, CloudRain, CloudSun, Coffee, Columns2, CreditCard, Flag, PackageOpen, PauseCircle, Repeat, Search, Sparkles, Store, Sun, Tag, Trash2, Users, Wrench } from 'lucide-react';
import type { Look } from './parts';

const VIOLET = 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300';
const BLUE = 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300';

// What each thing Pantopus takes care of looks like. A kind this build doesn't know gets the general icon.
const LOOKS: Record<string, Look> = {
  weekly_plan: { icon: CalendarSync, tile: BLUE },
  repeating_plan: { icon: CalendarSync, tile: BLUE },
  pickup_reminder: { icon: Trash2, tile: 'bg-app-home-bg text-app-home' },
  home_ask: { icon: Trash2, tile: 'bg-app-home-bg text-app-home' },
  check_back: { icon: CalendarClock, tile: BLUE },
  table: { icon: Store, tile: VIOLET },
  plan_weather: { icon: CloudSun, tile: BLUE },
  plan_alert: { icon: Flag, tile: 'bg-app-home-bg text-app-home' },
  refund_ask: { icon: CreditCard, tile: BLUE },
  order_return: { icon: PackageOpen, tile: BLUE },
  card: { icon: Check, tile: VIOLET },
  coffee: { icon: Coffee, tile: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' },
  people: { icon: Users, tile: BLUE },
  bag: { icon: Backpack, tile: BLUE },
  // The deal agent: a search for work, bids side by side, and what either of them did.
  deal_work: { icon: Wrench, tile: BLUE },
  deal_bids: { icon: Columns2, tile: BLUE },
  deal_repeat: { icon: Repeat, tile: BLUE },
  // An item they look for, and one they sell.
  deal_buy: { icon: Search, tile: BLUE },
  deal_home: { icon: Users, tile: BLUE },
  deal_sell: { icon: Tag, tile: BLUE },
  deal: { icon: Check, tile: VIOLET },
};
const MUTED = 'bg-app-surface-sunken text-app-text-muted';

export const kindLook = (kind: string): Look => LOOKS[kind] ?? { icon: Sparkles, tile: VIOLET };
/** A plan's row: the sun, the cloud with rain, or the calendar, as the server says (`weather`); never from the words. */
export const rowLook = (row: { kind: string; weather?: string | null }): Look => (row.weather === 'dry' ? { icon: Sun, tile: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' }
  : row.weather === 'likely' ? { icon: CloudRain, tile: BLUE } : row.weather === null && row.kind === 'plan_weather' ? { icon: CalendarDays, tile: BLUE } : kindLook(row.kind));
/** Off, or paused with everything else. */
export const pausedLook: Look = { icon: PauseCircle, tile: MUTED };
export const restingLook = (row: { kind: string; weather?: string | null }): Look => ({ icon: rowLook(row).icon, tile: MUTED });
