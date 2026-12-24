# Pantopus · Simplified Multi-Device UI & Interaction Design Spec

> **Status:** Complete UI/UX Design Spec (Companion to [01-behavior-and-quietness-spec.md](./01-behavior-and-quietness-spec.md) and [02-technical-contract.md](./02-technical-contract.md))  
> **Interactive All-Device Visual Sketches:** Open [08-ui-sketches-all-devices.html](./08-ui-sketches-all-devices.html) locally in any browser (works 100% offline; switch between iPhone, iPhone Duo Hinge, iPad/Tablet, Android, and Desktop Web, toggle Light/Dark, 100%–150% Dynamic Type, and Offline mode).  
> **Grounded in Pantopus's live UI code:** [`AddressTodayTabView.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/AddressTodayTabView.swift), [`TodayNeedsYou.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayNeedsYou.swift), [`TodayQuickStrip.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayQuickStrip.swift), [`TodayAroundYouColumns.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayAroundYouColumns.swift), [`Color.kt`](../../../frontend/apps/android/data/src/main/java/app/pantopus/android/ui/theme/Color.kt), [`TodayQuickStrip.tsx`](../../../frontend/apps/web/src/components/hub/TodayQuickStrip.tsx), and [Navigation Simplification](../nav-simplification/README.md).

---

## 1. Overarching Design Principle

> **As Pantopus learns more about someone, the amount of work that person has to do should steadily decrease.**

- **Day one:** Discover something genuinely useful in under 30 seconds — with zero account, home, calendar, or configuration required.
- **Week one:** Pantopus remembers confirmed preferences and stops asking the same questions twice.
- **Month one:** Pantopus anticipates routines and prepares decisions quietly in the background.
- **Month six:** Pantopus handles everyday responsibilities within clear user boundaries — and the interface feels **calmer**, not busier, as capability grows.

People should never have to understand how sophisticated the assistant is to benefit from it.

---

## 2. Customer-Facing Vocabulary (Zero Internal Jargon)

Internal architecture names stay in specs and code. User-facing screens across iOS, Android, Web, notifications, and public links use **plain everyday English only**:

| Internal concept | What the person sees |
|---|---|
| Pantopus Autopilot | **My Assistant** |
| Living Radar | **Around you** |
| Continuous Missions / Watches | **On it** |
| My Ideal Life | **My Life** |
| Opt-In Life Keys | **Permissions** |
| Veto Window | **Skip before 7:25** *(always the actual local time)* |
| Agent execution history | **Handled** |
| Business Twin | **Business assistant** |
| Autonomous delegation | **Handle this for me** |
| Home Away Mode | **While I'm away** |
| `terms_digest` / `offer_model` / `mandate` | *Never shown — state concrete terms, deadlines, and limits in plain sentences* |

---

## 3. Product-Wide Design Rules (All Platforms)

| Rule | Standard |
|---|---|
| **Primary action** | One clear primary action per decision |
| **Secondary action** | One visible secondary action whenever possible (rest inside `More` or `Details & why`) |
| **Today** | One spotlight and one compact status strip — never stacked assistant dashboards |
| **Navigation** | Zero new bottom tabs for the assistant; preserve existing `Today · Place · Mail · Pulse · Plans · Profile` and Business Mode `Home · Orders · Catalog · Money · Customers` |
| **Permissions** | Requested in context only when the benefit is immediately visible |
| **Onboarding** | First useful local result before any signup, home setup, or configuration |
| **Repetition** | Remember confirmed preferences; never ask again once confirmed |
| **Explanations** | Plain language up front with `Details & why` collapsed one tap away |
| **Recovery** | Effortless inline `Undo`, in-place `Change this` / `Something went wrong`, or clear next step |
| **Accessibility** | Full Light & Dark mode, 100%–150%+ Dynamic Type without clipping, screen-reader landmarks/labels, `≥ 44 pt` / `48 dp` touch targets, never rely on color alone for deadlines |
| **Loading** | Preserve last-known useful content while refreshing (never flash empty/blank states) |
| **Offline** | Show last-known view with amber `Offline · Last saved view` banner; disable unconfirmed commits and clearly state *"The original plan still applies"* |
| **Completion** | Brief confirmation followed immediately by the next relevant state (or calm silence) |
| **Empty states** | Zero artificial tasks, zero empty promotional boxes — *"You're all set. Enjoy your afternoon."* |

---

## 4. Simplifying `Today` Inside Pantopus's Real Chrome

Pantopus's existing `Today` already carries the header (`☰` · date/place · `🔍 · + · 💬`), the `At home | Around you` switch, the living Sky/House hero, the 4-pill `TodayQuickStrip` (`Ask Pantopus · Order & Book · Pay · Post`), `Needs you`, `Your day` brief, hourly strip, Plans, Agenda, Conditions, and Ballot.

**Instead of adding new cards**, the assistant upgrades the single existing `Needs you` slot directly beneath `TodayQuickStrip` into one calm, adaptive block with **three distinct states** (plus the truly quiet state):

### 4.1 Five-Tier Spotlight Priority + Escape Hatch
Pantopus's existing [`TodayNeedsYou.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayNeedsYou.swift) already surfaces live business orders, ready pickups, bills, quotes, mail, and household responsibilities. Nothing urgent can ever be buried.

Every eligible item ranks in strict priority order:
1. **Immediate consequence or expiring pre-submit skip window** *(e.g. new business order waiting, pickup ready at counter, `Skip before 7:25 AM` coffee, expiring contractor offer)*
2. **Existing commitment needing attention** *(e.g. Sam needs the sports bag by 7:40 AM, unpaid bill due today, rain threatening a confirmed plan)*
3. **Someone waiting for your response** *(e.g. two friends waiting to join Saturday, Sam's handoff question, merchant counter-offer)*
4. **Time-sensitive personal opportunity** *(e.g. "45 minutes before your next meeting · Thai lunch ready in 10", Friday golf opening matching a goal)*
5. **Optional suggestion** *(e.g. `Your week is ready`, free nearby walk)*

**Escape hatch rule:**
- Show **exactly one Spotlight row** at the top.
- When additional items compete, show a single compact pill underneath: **`2 more need you · next by 7:40`** (showing the count and nearest other deadline).
- **Never rotate or replace the spotlight automatically while the person is reading it.**

### 4.2 Compact Status Pill Strip (One Line Only)
Directly beneath the Spotlight row sits one horizontal pill strip showing **only nonzero items**:
- `N more need you` *(only when > 1 item needs attention)*
- `On it · N` *(active background watches / routines)*
- `Handled · N` *(today's receipts, skips, and completed actions — with 1-tap `Undo` and `Something went wrong`)*
- `Your week` *(only while the weekly review is active, Sunday through Wednesday)*

### 4.3 Contextual 2-Pill + `More` Chooser (And True Quiet)
When nothing urgent needs attention:
- **Contextual moment:** Show **one concise sentence** (e.g. *"You have 45 minutes before your next meeting."*) plus **2 context-aware pills + `More`** — stable for the entire session so buttons never jump under the user's thumb:
  - **Morning:** `Coffee` · `On my way` · `More`
  - **Lunchtime:** `Lunch` · `Free time` · `More`
  - **Friday afternoon:** `Golf` · `Friends` · `More`
  - **Saturday morning:** `Explore` · `Family` · `More`
  - **Traveling:** `Nearby` · `Eat` · `More`
- **Direct personal opportunity (once learned):** Replace the generic chooser with one specific, immediately useful card: *"You have 45 minutes before your next meeting. Pier Kitchen is six minutes away and can have lunch ready in ten."* `[Review lunch] [Something else]`
- **Truly quiet state:** When time is protected or nothing helpful fits, show simply: **`You're all set. Enjoy your afternoon.`** Zero artificial tasks, zero empty containers. Discovery stays one tap away in `Around you` or `Ask Pantopus`.

---

## 5. Universal Interaction Language (3 Questions × 3 Presentation Modes)

Every decision across Pantopus answers the exact same **three questions** in plain words:
1. **What's happening?** *(title, place, time, total, and who sees it)*
2. **What happens if I leave it alone?** *(explicit silence default — e.g. "Nothing ordered or charged" or "Orders at 7:30 AM · charged on acceptance")*
3. **What can I do right now?** *(1 primary button + 1 secondary button, with `Details & why` collapsed below)*

Match the **presentation weight** to the stakes so simple actions stay fast and big commitments get breathing room:

| Situation | Presentation Mode | Examples |
|---|---|---|
| **Simple, reversible action** | **Inline action + Undo** *(no sheet!)* | Mark a household task done (`Undo` bar appears cleanly), skip a single suggestion, save a free walk privately |
| **Decision requiring review** | **Three-part bottom sheet** *(phone)* / **trailing pane** *(Duo/iPad/Web)* | Pre-submit coffee skip (`Skip before 7:25`), Pier Kitchen lunch order (\$12.40), Café 9 AM hold, Crew Day \$145 quote, Mom's \$4 printed card, Sam's bins handoff |
| **Complex planning or high-stakes commitment** | **Full screen** *(phone)* / **spacious detail pane** *(Duo/iPad/Web)* | `Your week` (8-day review + batch), `While I'm away` multi-provider trip (\$1,840+), `My Assistant` control hub, `Resume automation` terms review |

Price, recipients, cancellation consequences, and irreversible effects are **always visible before confirmation**.

---

## 6. Almost-Invisible `My Assistant` & In-Context Learning

`My Assistant` lives cleanly in the existing Personal side menu (`☰`) and the header icon of `Ask Pantopus`. It has **three simple tabs only**:
1. **Active** — Everything Pantopus is currently doing or watching, grouped cleanly (`Morning`, `Home`, `Weekends`, `People & travel`) with one prominent **`Pause all`** switch at the top (explicitly stating which open orders/bookings remain untouched).
2. **My Life** — Plain-English goals (*Play golf twice a month*, *Keep weeknights free after 6*, *Lunch under \$15*) and saved regular places (`Home`, `Work`, `Denver trip`).
3. **Permissions** — The 7 opt-in permissions (`Calendar`, `Contacts`, `Photos`, `Forwarding`, `Wallet`, `Location`, `Household`) plus spending limits, each showing plain-English status (`Off`, `Busy times only`, `Selected dates only`). Restoring revoked spending permissions always opens a read-only **Resume review** before reactivating rules.

**Design goal:** Most users rarely need to visit `My Assistant` because Pantopus teaches rules **naturally at the moment of success**:
- After ordering lunch or coffee: *"Check again tomorrow at 11:30?"* `[Check tomorrow] [No thanks]`
- After several successful weekday coffees: *"Want me to have this ready on weekday mornings?"* `[Set it up] [No thanks]`
- After saving a golf outing: *"Keep an eye out for Friday afternoon openings?"* `[Yes] [Just this time]`
- After protecting an evening twice: *"Keep weeknights free after 6?"* `[Remember this] [No thanks]`

---

## 7. First-Class Correction & Recovery Experience

Every suggestion, active routine, and `Handled` receipt exposes effortless in-place correction — **zero hunting through settings**:

- **`Not today`** — Skips this occurrence only; leaves future rules untouched.
- **`Change this`** — Opens an immediate inline picker (e.g., *"That isn't my usual coffee"* → pick Oat cortado / Drip coffee / Iced latte → choose **`Just today`** or **`Remember as my usual`**) and explicitly states whether an already-submitted order is affected (`Nothing sent yet — updated for 7:30` vs. `Today's order #27 was already accepted; change applies starting tomorrow`).
- **`Stop suggesting this`** — Mutes that specific kind immediately without disabling `Today` or `Your week`.
- **`Something went wrong`** — Logs the user's report truthfully without fabricating financial facts (*"You reported this to us · Payment status: \$6.25 hold awaiting confirmation from your bank — we'll keep checking"*), shows last check / next check, and provides direct next steps (`Contact café`, `Request refund`, `I handled this`).

---

## 8. Unified Notification & Lock-Screen Privacy Spec

Pantopus's existing storefront notifications ([`orderEvents.js`](../../../backend/services/businessCommerce/orderEvents.js): `order_accepted`, `order_ready`, `order_completed`), morning/evening briefings, household reminders, and assistant alerts coordinate through **one unified policy**:

1. **One notification per meaningful event** — Update an existing notification in place rather than stacking 5 alerts for one coffee. Example calm morning update:
   > **Pantopus · 7:40 AM**  
   > **Your coffee is ready at Mill Café.** Your first meeting starts at 9, and you're on schedule.
2. **Pre-submit actionable alert (when a delegated rule runs):**
   > **Pantopus · 7:00 AM**  
   > **Ordering your oat cortado (\$6.25) at 7:30.** Tap to skip before 7:25.  
   > `[Skip today]`  `[Change drink]`
3. **Zero noise:** No push for routine background preparation, no promotional nudges disguised as assistance, no redundant completion pings when the user already completed an action in-app.
4. **Lock-screen privacy:** Conceal sensitive details (dollar totals, personal addresses, recipient names, medical/financial items) when the device is locked or privacy previews are set to compact (*"Pantopus · 1 morning update ready"*).
5. **Protected time respected everywhere** — Never break a quiet evening or `Keep it open` window with an optional suggestion.

---

## 9. Adaptive Multi-Device Architecture (All 5 Form Factors)

Built directly on Pantopus's existing [`TodayAroundYouColumns.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayAroundYouColumns.swift) (`readingWidth = 560 pt`, `minimumPage = 360 pt`, `PlaceHinge`) and Jetpack Compose adaptive window classes:

| Form Factor | Layout Pattern | Key Continuity & Ergonomics Rules |
|---|---|---|
| **iPhone** (`375–430 pt`) | Single column (`Today` + real header & bottom bar); inline Undo for simple tasks; 3-part bottom sheet for review; pushed screen for `Your week` / `My Assistant` / trips | `≥ 44 pt` tap targets; full Dynamic Type wrapping up to AX5; quick strip fits 4 pills cleanly from `390 pt` |
| **iPhone Duo** *(Folded / Upright / Open Sideways)* | **Folded / Upright:** Single centered column (`max 560 pt`). **Open Sideways (`hinge != nil`):** Two distinct pages separated cleanly across the hinge (`leadingWidth = hinge.minX`, `trailingX = hinge.maxX`) — **zero UI crosses the hinge**. Left = `Today`; Right = active detail (`Your week`, Review sheet, `On it`, Correction, or `Around you` pick). | Folding or rotating preserves the open decision, unsaved edits, and scroll position via `TodayScreenSpace`. Selecting a new item swaps the single trailing pane (never stacks panels). |
| **iPad & Android Tablet / Foldable** | Adaptive two-pane split targeting `~380–410 pt` leading column + `~560–600+ pt` trailing detail pane (fluidly adapting to smaller Split View / Stage Manager windows, collapsing cleanly below `720 pt`) | Wider screens give the **current task more room** (e.g. full 8-day `Your week`, multi-provider trip timeline, side-by-side comparison) — **never** duplicate dashboards or fill empty space with noise. |
| **Android Phone** (`360–412 dp`) | Material 3 Compose parity using `PantopusColors` (`primary600`, `home`, `business`, `warmAmber`), tonal pills, bottom sheets, and bottom snackbar `Undo` | `≥ 48 dp` touch targets; edge-to-edge system bar insets; exact copy parity with iOS |
| **Desktop & Mobile Web** | **Desktop (`≥ 1024 px`):** Existing Pantopus left sidebar untouched (`Place · Today · Pulse · Plans · Mail · Messages`); main canvas splits `Today` + persistent right **Focus Panel** (`Your week`, active Review, `On it`, Correction). **Mobile Web (`< 768 px`):** Matches iPhone/Android parity. | Deep links (`/app/week`, `/app/assistant`, `/ask/:token`, `/m/reply/:token`) work cleanly on first paint; zero modal overload on desktop |

---

## 10. Equally Simple `Business assistant` (Inside Business Mode)

Inside Pantopus's existing violet-header **Business Mode** (`Home · Orders · Catalog · Money · Customers` — zero new tabs, zero extra admin software):

- **Top of Business Home (Overnight Digest Card):**
  > **Good morning, Alex.**  
  > 12 orders prepared overnight. Two tables filled from cancellations. **One request needs your decision.**  
  > `[Review request]`  `[See overnight summary]`
- **In-Context Rule Learning (Zero Configuration Forms):**
  - After Alex manually approves filling a last-minute cancellation twice: *"Would you like me to offer unfilled tables at 10% off during the final hour?"* `[Set limits]` `[No thanks]` — owner sets exact floor price, hours, and stop date in 3 taps.
- **Zero-Pitch Public Merchant Reply (`/m/reply/:token`):** For unclaimed or non-app local businesses — one active clock, party size & window, 3 big buttons (`Offer 9:00 AM` · `Another time` · `Can't take it`), optional `Don't send requests` quiet button, and a polite claim link *only after* a real customer confirms.

---

## 11. The 10 Core Screens & 5 Critical Stress-Test Scenarios

All 10 core screens and all 5 stress-test scenarios are interactive inside [08-ui-sketches-all-devices.html](./08-ui-sketches-all-devices.html) across every device form factor:

### 10 Core Screens
1. **`Today`** (Busy morning · Proactive lunch · Truly quiet · First visit — inside real Pantopus chrome)
2. **`Around you`** (Contextual `2 + More` by time of day + 1 timed pick + free alternative above headlines)
3. **`Universal 3-Part Action Sheet`** (Inline + Undo · 3-Part Bottom Sheet across 4 variants · Full-Screen / Detail Pane for trips)
4. **`Correction & Recovery`** (`Not today` · `Change this` · `Stop suggesting` · `Something went wrong`)
5. **`Your Week`** (8-day weather strip with `—` fallback · reversible batch + per-item Undo · separate outward reviews)
6. **`On it & Handled`** (Next actor · clock · `"What happened?"` 7-truth receipt · single-guest `Retry Jordan` / `Contact Jordan`)
7. **`My Assistant`** (`Active` + `Pause all` · `My Life` · `Permissions` + read-only `Resume review`)
8. **`While I'm away`** (Dual-timezone Denver/Camas view · home coverage without absence exposure · preserved credits)
9. **`Public Links`** (`/ask/:token` Sam's zero-account handoff & `/m/reply/:token` zero-pitch merchant reply)
10. **`Business Assistant & Lock Screen`** (Business Mode morning digest + in-context rule learning + unified folded Lock-Screen notifications & privacy preview)

### 5 Stress-Test Scenarios (Anti-Complexity Gate)
1. **The Overwhelmed User** — 12 competing items across 3 businesses, 2 households, and an upcoming trip. Proves `Today` stays at **1 spotlight + `11 more need you`** with clean priority grouping on tap.
2. **The Disappointed User** — Café declined, contractor canceled, and a \$6.25 hold is still pending verification. Proves calm, honest recovery with zero blame or confusion.
3. **The Completely New User** — No account, no home, no permissions, no connected services. Proves instant local value in 10 seconds.
4. **The Experienced 6-Month User** — 20 standing instructions and 6 months of history. Proves `My Assistant` stays legible in 3 seconds with clean category grouping and safe `Pause all`.
5. **The Traveling Offline User** — Different timezone (MT vs. PT), unfamiliar city, offline connectivity, and home responsibilities continuing safely. Proves zero broken buttons, zero fabricated inventory, and safe offline locking.
