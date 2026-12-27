# Navigation and UX simplification (December 2026)

The founder asked on December 20, 2026 for Pantopus to be the easiest app to find your way around, with one rule over
everything: **nothing existing is removed or broken; entries move, they never disappear.** This folder summarizes what
was built. The founder's own spec, prototype and session briefs stay outside the repository.

Built on the web, iPhone and Android, in `dev` from December 20 (pull requests below). A second round, December 21 and 22,
compared every screen with the spec and the prototype again, on production's switches, and closed the gaps. No schema or
shared-package change, and no new switch. On the server only words changed (what the assistant knows about the menus, and
where a gift card's message says the cards are) and how the business map reads a wide view. Every new count reads an
endpoint the apps already call; where an older server does not have it, that part hides instead of breaking.

**When a row, tab or button moves, change `backend/services/ai/appGuide.js` in the same pull request.** It is what the
assistant tells people about where things are; both phone apps and the web say which menu they have, so older apps keep
their own directions.

## Search takes people to a screen ("Go to", December 25)

Typing what you want in everyday words finds the screen for it: "my receipts", "when is garbage day?", "invite my wife",
"cancel my booking", "manage my business". A **Go to** row stands over the usual results in the search across everything and in
Order, book & shop, on the three apps. No button moved. A search that asks for no screen ends with **Ask Pantopus AI**, with the
same words in its box, not sent.

- **One list for the three apps:** `backend/services/goTo/destinations.js`, about 130 screens with the words people type for
  them, and every name a screen has in the apps. A name typed whole (`=my posts`) comes before what its words may also mean. No AI: `match.js` reads the words (any order, small words left out, a plural, one slipped letter, a word still being
  typed). `GET /api/go-to?q=` answers with at most three rows. What people type is not kept.
- **Only what the person may open:** each row names the permission, switch or launch key its screen asks for. Somebody without
  a home gets "Add a home · First step for garbage and recycling days"; somebody whose address isn't confirmed gets "Confirm
  your address". With two homes, or a business, the row says which.
- **Where a row opens:** over the search, so Back is the results. A tab, Business Mode and Messages open as their own button
  opens them.
- **When a screen is added, moved or removed,** change its row in `destinations.js` in the same pull request, and for a new `key`
  its place in the apps: `HubTabRoot+GoTo.swift` on the iPhone and `routeForGoTo` in `RootTabScreen.kt` on Android. A row that
  only the phones have (Face ID, the stamp book) is left out on the website in `components/discover/GoTo.tsx`. An app leaves
  out a key it doesn't know.

## The Personal side menu (☰), action first

Top to bottom, the same on all three apps (web: the desktop sidebar's lower part and the phone menu):

- **Context card**: the person's photo or the business's logo (else initials), the whole business name, and an explicit
  **`Switch ⌄`**: Personal, each Home, each Business (with its new-order count), `+ Add a home`, `+ List a business`.
- **`Open <Business> · N new` chip** under it for anyone on a business's team (the most recently used business, or
  "2 businesses"). One tap into Business Mode, on Orders when orders are waiting.
- Seasonal cards (the Christmas card) stay, below the card. A small ✕ hides one for the season on that device; cards are
  still in Mail.
- **`Active now`**, only when something needs the person: for example "1 pickup order ready · 1 bill to pay · 1 quote
  waiting". It opens Orders, bookings & rewards on Active. A new person never sees it.
- **DO:** Order, book & shop · Post or ask · Pay & Wallet (badge for bills to pay) · Tax appeal, with a line under it saying what it is
  for (December 26, 2026).
- **ACTIVITY:** Orders, bookings & rewards.
- **MY PLACES:** My Homes (`Add your home` with none) · My Businesses (`List your business` with none) · Connections.
- **More** (collapsed): every older row the spec did not name, under its own gate. On the phones Search, My Pulse and
  Support Trains (under Activity while one is going on), and Beacon, Discover people, listings, tasks and bids where those
  launch cuts are on; on the web Scheduling, Support Trains, Audience, My Beacon, My posts and Profiles & Privacy.
- **`Settings | Help`** on one line. Help stays one tap from ☰ (Android keeps Google Play's child-safety "Send feedback"
  one tap inside Help).

Mailbox and Profile & Privacy left the phone apps' menus (both are bottom tabs; Privacy is also in Settings), and Profile →
Posts opens My Pulse too. The desktop web sidebar keeps Place, Today, Pulse, Moments, Plans, Mail, Messages in their order;
inside a business the person's own rows fold into one Personal group. The narrow icon menu keeps every row where it was when
it opens under the pointer.

## Two unified screens

- **Orders, bookings & rewards** (web `/app/activity?tab=active|orders|bookings|receipts|rewards`): Active (Pickup orders,
  then Your requests, then Waiting for you with bills and quotes, then Coming up), Orders (with Order again), Bookings
  (with Session packages), Receipts (with "Claim a guest receipt"), Rewards (punch cards, and gift cards while they are
  on). A warm card with "Explore local shops & services" and "Pay or request money" instead of an empty list, in every
  segment. A pickup order's receipt is on the order itself, under Orders. It took over To pay, My orders, Orders &
  receipts, My bookings and Rewards.
- **Pay & Wallet** (web `/app/wallet`): Pay · Request · Scan QR at the top (always), To pay when there is something,
  balance, rows for payment methods and receipts, payouts, recent money. It took over Wallet & Payments (the apps keep the
  device-passcode step).

Old addresses keep working: `/app/invoices` (and its `?view=`), `/app/orders`, `/app/rewards`,
`/app/scheduling/my-bookings` open the matching segment; order, invoice and booking detail links are unchanged.

## Today and Pulse

- **🔍 · + · 💬** top right on Today and today's Pulse. 🔍 opens **Order, book & shop** (next section). **+** opens
  **Create or ask**: Post to Pulse · Post a Moment · Start a Plan · Send a card (the founder, December 23) · Find help or
  quotes (each only while its feature is on), and "Posting for <Business>? Switch to Business" for owners.
- **Today, At home:** a quick strip under the house (Ask Pantopus · Order & Book · Pay · Post), then Needs you, above the
  hours: ready orders, bills, waiting quotes, today's appointments and, for a business's team, new orders come first, and
  the reminders it already had follow. "Nothing needs you today." is said only once everything has answered, never while it
  is read or after a read that failed. Every Today card stays; the hourly card no longer repeats an alert the banner
  already shows.
- **The new Pulse** (`pulse_reinvented` on) keeps its own `+` and chooser (the founder's November design) with the new
  rows added below, and gets a shopping-bag Order, book & shop button beside 💬.

The Personal bottom bar is unchanged (AGENTS.md rules from October 13 to December 3).

## Order, book & shop: one page behind every door

🔍 on Today and Pulse, the strip's Order & Book, the menu's row, the hub's "Explore local shops & services", Pay & Wallet's
"A business" and, while requests are off, Find help or quotes all open the same page, with the business map on or off.

- Search and Map on top; then Order pickup · Book a service · Ask for a quote · Open now, which choose among the list below
  in place; then Order again and punch cards for a person who has them.
- The businesses, each with its own Order, Book or Ask quote. From two letters on, items that match come first.
- "More businesses nearby", under the businesses on Pantopus: places from the map that aren't on Pantopus, to look at only.
- Map is one tap inside, takes the words along and has a way back to the list. A place that is only on the map opens the map
  on that place.
- With no home and no location the map waits for a place instead of searching the whole country.
- On the web the page is `/app/discover?view=list`. The bare `/app/discover` still opens the map, and older addresses keep
  working.

## Business Mode

- **iPhone and Android:** switching into a business swaps the bottom bar for **Home · Orders · Catalog · Money ·
  Customers**, filtered by the person's business permissions (a counter-only member with no `finance.view` sees
  Home · Orders · Catalog · Customers, never Money). ☰ stays on every tab root.
  - Home: what waits comes first, a line each into its own list (new orders, booking requests, quotes asked), each only for
    someone who may open it; then four quick actions that open the thing itself (Take payment · Mark sold out · Send invoice
    or quote · Post a Moment); the existing dashboard below. The setup list folds to one line and stays folded.
  - Orders: Orders · Bookings · Quotes · Inbox, with counts of what waits. Catalog: Items & stock · Hours & booking ·
    Registers, titled "Menu & Hours" for food businesses and "Catalog & Services" otherwise. Money: Counter QR · Pay link ·
    Send invoice first, then the existing Money hub (Invoices and Payments where the Money switches are off). Customers:
    Customers · Reviews · Loyalty & Offers · Insights.
  - The business ☰ is `← Back to Personal` and six setup rows: Public page & profile, Locations & hours, Licenses &
    business file, Team & permissions, Activity & legal, Business settings (and Post a task where gigs are on). Under the
    name: "Open for orders" or "Orders paused" while people can order, and "Live page ↗", or only "Not published".
  - Catalog → Hours & booking → Booking setup opens that business's own booking pages: services, reminders, limits, and
    Payments, which is the business's payout account (for its owner). Someone on the team who may not change services or
    packages sees the lists with a line to ask the owner. A person's own booking pages stay under Scheduling.
  - The app remembers Personal or the business on the device and reopens it on a cold launch only if the person still has
    access. The business header is tinted violet.
  - A personal link or notification opened in Business Mode switches back to Personal first, then opens it; business
    links stay in Business Mode, and a chat opens over the business tab.
  - A business link or notification (a new order) tapped while the app is closed opens Business Mode on that tab; a
    personal one opens in Personal.
- **Web:** the business sidebar pins **Home · Orders & Work · Catalog & Hours · Money · Customers & Growth** with their
  sub-tabs in the page, a collapsible Business setup group, and the same five tabs as a bottom bar at phone width. Every
  old `?tab=` value opens its pillar and sub-tab.

## Pull requests

Web [6269](https://github.com/WangPantopus/amber-lattice-4729/pull/6269), [6271](https://github.com/WangPantopus/amber-lattice-4729/pull/6271), [6273](https://github.com/WangPantopus/amber-lattice-4729/pull/6273), [6274](https://github.com/WangPantopus/amber-lattice-4729/pull/6274), [6275](https://github.com/WangPantopus/amber-lattice-4729/pull/6275);
iPhone [6272](https://github.com/WangPantopus/amber-lattice-4729/pull/6272), [6276](https://github.com/WangPantopus/amber-lattice-4729/pull/6276), [6278](https://github.com/WangPantopus/amber-lattice-4729/pull/6278), [6280](https://github.com/WangPantopus/amber-lattice-4729/pull/6280), [6283](https://github.com/WangPantopus/amber-lattice-4729/pull/6283), [6403](https://github.com/WangPantopus/amber-lattice-4729/pull/6403);
Android [6270](https://github.com/WangPantopus/amber-lattice-4729/pull/6270), [6277](https://github.com/WangPantopus/amber-lattice-4729/pull/6277), [6279](https://github.com/WangPantopus/amber-lattice-4729/pull/6279), [6281](https://github.com/WangPantopus/amber-lattice-4729/pull/6281), [6294](https://github.com/WangPantopus/amber-lattice-4729/pull/6294);
polish from the final walk [6282](https://github.com/WangPantopus/amber-lattice-4729/pull/6282).

Second round: web [6464](https://github.com/WangPantopus/amber-lattice-4729/pull/6464), [6546](https://github.com/WangPantopus/amber-lattice-4729/pull/6546), [6611](https://github.com/WangPantopus/amber-lattice-4729/pull/6611), [6634](https://github.com/WangPantopus/amber-lattice-4729/pull/6634), [6650](https://github.com/WangPantopus/amber-lattice-4729/pull/6650), [6684](https://github.com/WangPantopus/amber-lattice-4729/pull/6684), [6690](https://github.com/WangPantopus/amber-lattice-4729/pull/6690); iPhone [6539](https://github.com/WangPantopus/amber-lattice-4729/pull/6539), [6662](https://github.com/WangPantopus/amber-lattice-4729/pull/6662), [6850](https://github.com/WangPantopus/amber-lattice-4729/pull/6850); Android [6513](https://github.com/WangPantopus/amber-lattice-4729/pull/6513), [6661](https://github.com/WangPantopus/amber-lattice-4729/pull/6661), [6814](https://github.com/WangPantopus/amber-lattice-4729/pull/6814), [6861](https://github.com/WangPantopus/amber-lattice-4729/pull/6861); the
Activity log in words on all three [6488](https://github.com/WangPantopus/amber-lattice-4729/pull/6488); on the server the assistant's words [6449](https://github.com/WangPantopus/amber-lattice-4729/pull/6449), [6463](https://github.com/WangPantopus/amber-lattice-4729/pull/6463) and the business map's wide
view [6544](https://github.com/WangPantopus/amber-lattice-4729/pull/6544).

Each body has its old → new table: where every moved row, tab or button lives now.
