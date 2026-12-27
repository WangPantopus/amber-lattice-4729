// ============================================================
// Icon mapping — centralised Lucide React icon registry.
// Import from here instead of using emoji characters.
// ============================================================

import {
  Activity,
  LayoutDashboard,
  Newspaper,
  Gift,
  Search,
  Send,
  Store,
  Map,
  Plus,
  Bookmark,
  Briefcase,
  MessageCircle,
  Mail,
  CreditCard,
  Settings,
  Home,
  Building2,
  ClipboardList,
  Tag,
  Wrench,
  User,
  BarChart3,
  AlertTriangle,
  Package,
  FileText,
  CircleAlert,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  MapPin,
  Star,
  TrendingUp,
  Users,
  Hammer,
  Wallet,
  Receipt,
  CheckSquare,
  Megaphone,
  Palette,
  Clock,
  CalendarClock,
  CalendarDays,
  Plane,
  MailOpen,
  Archive,
  Wifi,
  DoorOpen,
  Lock,
  Construction,
  Siren,
  Key,
  SquareParking,
  Menu,
  Bell,
  LogOut,
  Compass,
  Sun,
  ShoppingBag,
  ListTodo,
  HandCoins,
  ShieldCheck,
  CircleDashed,
  Radio,
  Trash2,
  createLucideIcon,
  type LucideIcon,
  KeyRound,
  Landmark,
  PawPrint,
  Ticket,
  UserCheck,
  Vote,
} from 'lucide-react';
import { POSTMARK_RED, SEAL_GOLD } from '@/components/mailbox/cards/cardArt';

/**
 * The Mail tab's red envelope with a small gold seal, worn from November 1 to December 25 while Christmas cards are
 * open (TABCARD, founder 2026-11-13). Its colours are its own, the same selected or not and in either theme.
 */
const ChristmasMail = createLucideIcon('ChristmasMail', [
  ['rect', { key: 'envelope', width: '20', height: '16', x: '2', y: '4', rx: '2', fill: POSTMARK_RED, stroke: POSTMARK_RED }],
  ['path', { key: 'flap', d: 'm21 6.5-9 6-9-6', stroke: 'white', strokeOpacity: '0.85', strokeWidth: '1.5' }],
  ['circle', { key: 'seal', cx: '12', cy: '12.5', r: '2.6', fill: SEAL_GOLD, stroke: 'none' }],
]);

// ── Navigation icons (sidebar, header, tabs) ─────────────────
export const NavIcons = {
  plans: CalendarDays,
  place: Home,
  hub: LayoutDashboard,
  // The phone tabs: Place · Today · Mail · Pulse (Mail third, founder decision 2026-11-13).
  today: Sun,
  /** The Pulse tab (named Nearby until the founder's November 7 decision). */
  pulse: Activity,
  moments: CircleDashed,
  nearby: Compass,
  mail: Mail,
  /** Mail from November 1 to December 25 while Christmas cards are open (cardDoors useChristmasMail). */
  christmasMail: ChristmasMail,
  /** @deprecated the door is "Nearby" now; kept for any stale reference. */
  neighborhood: Users,
  feed: Newspaper,
  discover: Compass,
  marketplace: ShoppingBag,
  tasks: Briefcase,
  messages: MessageCircle,
  // Calendarly scheduling hub (personal/home/business via the in-hub pillar switcher).
  scheduling: CalendarClock,
  // Audience destination — unified-IA §3.2: distinct visual cue from
  // every Personal-zone item. Radio matches the megaphone metaphor used
  // in the audience-zone notification stream (P2.3).
  audience: Radio,
  beacon: Radio,
  map: Map,
  connections: Users,
  identity: ShieldCheck,
  myTasks: ListTodo,
  myBids: HandCoins,
  // Legacy aliases (still used in some pages)
  browseTasks: Map,
  postTask: Plus,
  savedTasks: Bookmark,
  offers: Briefcase,
  chat: MessageCircle,
  personalMailbox: Mail,
  payments: CreditCard,
  /** "To pay": invoices and requests a person owes (money loop, December 2026). */
  toPay: Receipt,
  /** "My orders": what a person ordered from businesses' pages (Wave D). */
  myOrders: ShoppingBag,
  /** "Rewards": a person's punch cards and gift cards at businesses (Phase C1). */
  rewards: Gift,
  settings: Settings,
  myHomes: Home,
  myBusinesses: Building2,
  myGigs: ClipboardList,
  myListings: Tag,
  myPulse: Newspaper,
  savedListings: Bookmark,
  professional: Wrench,
  profile: User,
  back: ChevronLeft,
  collapseLeft: ChevronsLeft,
  collapseRight: ChevronsRight,
  menu: Menu,
  notifications: Bell,
  search: Search,
  logout: LogOut,
} satisfies Record<string, LucideIcon>;

// ── Home dashboard icons ─────────────────────────────────────
export const HomeIcons = {
  overview: BarChart3,
  propertyDetails: Building2,
  tasks: ClipboardList,
  issues: Wrench,
  bills: Wallet,
  members: Users,
  scheduling: CalendarClock,
  mailbox: Mail,
  packages: Package,
  documents: FileText,
  vendors: Wrench,
  emergency: CircleAlert,
  record: Landmark,
  owners: UserCheck,
  accessCodes: KeyRound,
  guestPasses: Ticket,
  pets: PawPrint,
  calendar: CalendarDays,
  polls: Vote,
  settings: Settings,
  back: ChevronLeft,
} satisfies Record<string, LucideIcon>;

// ── Business dashboard icons ─────────────────────────────────
export const BusinessIcons = {
  overview: BarChart3,
  profile: Store,
  locations: MapPin,
  catalog: Package,
  pages: FileText,
  postTask: Plus,
  chat: MessageCircle,
  team: Users,
  reviews: Star,
  insights: TrendingUp,
  payments: CreditCard,
  settings: Settings,
  back: ChevronLeft,
} satisfies Record<string, LucideIcon>;

// ── Quick-create FAB icons ───────────────────────────────────
export const QuickCreateIcons = {
  task: ClipboardList,
  issue: Wrench,
  bill: Wallet,
  package: Package,
  member: Users,
  gig: Hammer,
} satisfies Record<string, LucideIcon>;

// ── Quick Access (home) icons ────────────────────────────────
export const AccessIcons = {
  wifi: Wifi,
  door_code: DoorOpen,
  gate_code: Lock,
  lockbox: Package,
  garage: Construction,
  alarm: Siren,
  other: Key,
  key: Key,
  parking: SquareParking,
  entry: DoorOpen,
  emergency: CircleAlert,
  home: Home,
  familyView: Home,
  guestView: User,
} satisfies Record<string, LucideIcon>;

// ── Mailbox nav icons ────────────────────────────────────────
export const MailboxIcons = {
  brand: Mail,
  personal: User,
  home: Home,
  business: Briefcase,
  earn: Wallet,
  counter: AlertTriangle,
  vault: Archive,
  deleted: Trash2,
  map: MapPin,
  community: Megaphone,
  tasks: CheckSquare,
  records: Home,
  earnWallet: Wallet,
  mailDay: MailOpen,
  stamps: Palette,
  memory: Clock,
  travel: Plane,
  sent: Send,
} satisfies Record<string, LucideIcon>;

// ── ProfileToggle icons ──────────────────────────────────────
export const IdentityIcons = {
  personal: User,
  professional: Wrench,
  home: Home,
  business: Building2,
  add: Plus,
} satisfies Record<string, LucideIcon>;

// ── Hub page inline icons ────────────────────────────────────
export const HubIcons = {
  addHome: Plus,
  chat: MessageCircle,
  mail: Mail,
  bills: CreditCard,
  taskDue: CheckSquare,
  packages: Package,
  wallet: Wallet,
  people: Users,
  postTask: Plus,
  invite: Users,
  payout: CreditCard,
} satisfies Record<string, LucideIcon>;

// ── Brand icon ───────────────────────────────────────────────
// The Pantopus octopus stays as text, not an emoji in nav chrome.
// Use this for the brand mark in headers / badges.
export { LayoutDashboard as BrandIcon };
