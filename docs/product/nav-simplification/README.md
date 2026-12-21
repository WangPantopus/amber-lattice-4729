# Navigation and UX simplification (December 2026)

The founder asked on December 20, 2026 for Pantopus to be the easiest app to find your way around, with one rule over
everything: **nothing existing is removed or broken; entries move, they never disappear.** This folder summarizes what
was built. The founder's own spec, prototype and session briefs stay outside the repository.

Built on the web, iPhone and Android, in `dev` from December 20 (pull requests below). Client-only: no server, schema or
shared-package change, and no new switch. Every new count reads an endpoint the apps already call; where an older server
does not have it, that part hides instead of breaking.

## The Personal side menu (☰), action first

Top to bottom, the same on all three apps (web: the desktop sidebar's lower part and the phone menu):

- **Context card** with an explicit **`Switch ⌄`**: Personal, each Home, each Business (with its new-order count),
  `+ Add a home`, `+ List a business`.
- **`Open <Business> · N new` chip** under it for anyone on a business's team (the most recently used business, or
  "2 businesses"). One tap into Business Mode, on Orders when orders are waiting.
- Seasonal cards (the Christmas card) stay, below the card.
- **`Active now`**, only when something needs the person: for example "1 pickup order ready · 1 bill to pay · 1 quote
  waiting". It opens Orders, bookings & rewards on Active. A new person never sees it.
- **DO:** Order, book & shop · Post or ask · Pay & Wallet (badge for bills to pay).
- **ACTIVITY:** Orders, bookings & rewards.
- **MY PLACES:** My Homes (`Add your home` with none) · My Businesses (`List your business` with none) · Connections.
- **More** (collapsed): every older row the spec did not name, under its own gate (Search, My Pulse, Support Trains,
  Beacon, listings, tasks and bids where those launch cuts are on, web Scheduling and Audience).
- **`Settings | Help`** on one line. Help stays one tap from ☰ (Android keeps Google Play's child-safety "Send feedback"
  one tap inside Help).

Mailbox and Profile & Privacy left the phone menus (both are bottom tabs; Privacy is also in Settings); My Pulse is in More (and Profile → Posts).
The desktop web sidebar keeps Place, Today, Pulse, Moments, Plans, Mail, Messages in their order.

## Two unified screens

- **Orders, bookings & rewards** (web `/app/activity?tab=active|orders|bookings|receipts|rewards`): Active (what needs
  you: ready pickup orders, bills, waiting quotes, upcoming bookings), Orders (with Order again), Bookings, Receipts (with
  "Claim a guest receipt"), Rewards (punch cards, and gift cards while they are on). A warm card with "Explore local
  shops & services" and "Pay or request money" instead of an empty list. It took over To pay, My orders, Orders &
  receipts, My bookings and Rewards.
- **Pay & Wallet** (web `/app/wallet`): Pay · Request · Scan QR at the top (always), To pay when there is something,
  balance, payment methods and payouts, recent money. It took over Wallet & Payments (the apps keep the device-passcode
  step).

Old addresses keep working: `/app/invoices` (and its `?view=`), `/app/orders`, `/app/rewards`,
`/app/scheduling/my-bookings` open the matching segment; order, invoice and booking detail links are unchanged.

## Today and Pulse

- **🔍 · + · 💬** top right on Today and today's Pulse. 🔍 opens **Order, book & shop** (search, Order pickup · Book a
  service · Ask for a quote · Open now, Order again and punch cards when the person has them, the business map when it is
  on). **+** opens **Create or ask**: Post to Pulse · Post a Moment · Start a Plan · Find help or quotes (each only while
  its feature is on), and "Posting for <Business>? Switch to Business" for owners.
- **Today, At home:** a quick strip under the house (Ask Pantopus · Order & Book · Pay · Post), and Needs you also lists
  ready orders, bills, waiting quotes, appointments and, for a business's team, new orders. Every Today card stays; the
  hourly card no longer repeats an alert the banner already shows.
- **The new Pulse** (`pulse_reinvented` on) keeps its own `+` and chooser (the founder's November design) with the new
  rows added below, and gets a shopping-bag Order, book & shop button beside 💬.

The Personal bottom bar is unchanged (AGENTS.md rules from October 13 to December 3).

## Business Mode

- **iPhone and Android:** switching into a business swaps the bottom bar for **Home · Orders · Catalog · Money ·
  Customers**, filtered by the person's business permissions (a counter-only member with no `finance.view` sees
  Home · Orders · Catalog · Customers, never Money). ☰ stays on every tab root.
  - Home: urgent banner (new orders), four quick actions (Take payment · Mark sold out · Send invoice · Post a Moment),
    the existing dashboard below.
  - Orders: Orders · Bookings · Quotes · Inbox. Catalog: Items & stock · Hours & booking · Registers, titled
    "Menu & Hours" for food businesses and "Catalog & Services" otherwise. Money: the existing Money hub (Invoices and
    Payments where the Money switches are off). Customers: Customers · Reviews · Loyalty & Offers · Insights.
  - The business ☰ is `← Back to Personal` and six setup rows: Public page & profile, Locations & hours, Licenses &
    business file, Team & permissions, Activity & legal, Business settings (and Post a task where gigs are on).
  - The app remembers Personal or the business on the device and reopens it on a cold launch only if the person still has
    access. The business header is tinted violet.
  - A personal link or notification opened in Business Mode switches back to Personal first, then opens it; business
    links stay in Business Mode.
  - A business link or notification (a new order) tapped while the app is closed opens Business Mode on that tab; a
    personal one opens in Personal.
- **Web:** the business sidebar pins **Home · Orders & Work · Catalog & Hours · Money · Customers & Growth** with their
  sub-tabs in the page, a collapsible Business setup group, and the same five tabs as a bottom bar at phone width. Every
  old `?tab=` value opens its pillar and sub-tab.

## Pull requests

Web [6269](https://github.com/WangPantopus/amber-lattice-4729/pull/6269), [6271](https://github.com/WangPantopus/amber-lattice-4729/pull/6271), [6273](https://github.com/WangPantopus/amber-lattice-4729/pull/6273), [6274](https://github.com/WangPantopus/amber-lattice-4729/pull/6274), [6275](https://github.com/WangPantopus/amber-lattice-4729/pull/6275);
iPhone [6272](https://github.com/WangPantopus/amber-lattice-4729/pull/6272), [6276](https://github.com/WangPantopus/amber-lattice-4729/pull/6276), [6278](https://github.com/WangPantopus/amber-lattice-4729/pull/6278), [6280](https://github.com/WangPantopus/amber-lattice-4729/pull/6280), [6283](https://github.com/WangPantopus/amber-lattice-4729/pull/6283), [6403](https://github.com/WangPantopus/amber-lattice-4729/pull/6403);
Android [6270](https://github.com/WangPantopus/amber-lattice-4729/pull/6270), [6277](https://github.com/WangPantopus/amber-lattice-4729/pull/6277), [6279](https://github.com/WangPantopus/amber-lattice-4729/pull/6279), [6281](https://github.com/WangPantopus/amber-lattice-4729/pull/6281), [6294](https://github.com/WangPantopus/amber-lattice-4729/pull/6294);
polish from the final walk [6282](https://github.com/WangPantopus/amber-lattice-4729/pull/6282). Each body has its old → new table: where every moved row, tab or button lives now.
