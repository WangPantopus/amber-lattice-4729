# Pantopus Autopilot — v2.1.4 Master Behavior, Quietness & Green-Light Spec

> **Status:** **v2.1.4** · PR-1 foundation specification (incorporating all P0/P1/P2 trust walkthrough and interactive review refinements; DDL frozen in [`20261224040000_autopilot_v2_foundation.sql`](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql))  
> **Companion Documents:**  
> - Frozen DDL & API Wire Contract: [02-technical-contract.md](./02-technical-contract.md)  
> - Unit Economics & Pricing Model: [03-unit-economics-and-pricing.md](./03-unit-economics-and-pricing.md)  
> - Stateful 31-Day & 4-Scene Interactive Prototype: [04-prototype-v2.1.4.html](./04-prototype-v2.1.4.html)

---

## 1. Core Promise, Minute-One Utility & Commercial Bridge

### What a New Person Sees First
> **“Know what your home needs this week, and who’s got it.”**

This is the line on the front door. It is true in the first minute, alone, with nothing connected. The promise below is what earns a second month.

### The Promise That Earns Trust
> **“When plans change, I don’t have to start over.”**

A rain alert is trivial. Getting seven friends together anyway—with the right headcount, a willing café, one accurate message per guest, and no second reservation—**and** staying calm and honest when *no café replies* so nobody travels to an unconfirmed table, is what earns lasting trust.

### Minute One (Zero Prerequisites)
- **No home, calendar, payment method, or history required.** A brand-new user can drop a Saturday invitation or enter a city + return time, see a useful backup and what is uncertain, and tap **`Watch this once`**.
- An address is enough for a home. Without one, a town and the forecast are enough.
- Request each permission **only when it improves the plan in front of them**. A one-off photo picker, manual location, or entered deadline stays useful indefinitely.
- Keep full monthly goal setup (**My Ideal Month**) optional and prominently offered once a person sees their first real win.

### Five Rhythms = Five Views of One Plan
`Right now` · `Today` · `This week` · `Ahead & Away` · `My life` are **five views of the exact same underlying commitments**, never five separate to-do lists.
- Resolving an item on `Today` immediately updates the Morning Brief, `Your week`, Trip view, and Monthly Recap.
- An active item (e.g., Saturday's rain watch or a pending ride credit) **outlives Wednesday** even after Sunday's weekly review closes.
- **Zero tab-bar changes:** Inherits Pantopus's real app navigation, side menu, and feature switches (remembering that a renter can link a home and a homeowner can have none linked).

### "What Would Make This Worth Doing?" (Goal Truthfulness)
Ask once, in context, with a sensible editable default. The person's definition determines what qualifies as success:
- **Outdoor golf (2×/mo):** A covered range visit saves the hangout with friends while leaving outdoor rounds at **`1 of 2`** until another outdoor round happens—unless the person explicitly taps **`Count the range too`** (which counts the range toward the goal while preserving the accurate history: `✓ One outdoor round · ✓ One range session, counted by you`).
- **Free afternoon (`I have some time`):** Offers one realistic outing with leave-by time and return buffer, a free alternative, and **`Keep it open`**. Once declined or kept open, Pantopus **protects the window with zero replacement pitches**.
- **Whole occasion (Mom's birthday):** Models **actual dependencies** (dinner depends on sister's arrival time; the printed card and 4 PM flowers do *not* unless their wording or timing references dinner).
- **Protected windows (Sundays 12–5 PM):** Suppresses even a great discount during protected hours; counts exceptions (such as return travel) openly.
- **Home access (Gutters):** Checks *who can provide gate access* before proposing a rescheduled time. Another resident living there (Sam) grants **zero** access authority on Maya's behalf.
- **Never infer a preference from someone's inability to attend.**

### Keeping the Commercial Engine Connected
Trust and restraint win retention; Pantopus's existing local commerce rails ([`stripeService.js`](../../../backend/stripe/stripeService.js), [`crewDays.js`](../../../backend/services/dispatch/crewDays.js), [`orderTender.js`](../../../backend/services/businessCommerce/orderTender.js)) fund it cleanly:
- **Crew Days & Dispatch:** Real completed services (e.g., Fernhollow $145 settled on Tue Jan 26 vs. $220 like-for-like solo quote; never claiming savings on an unconfirmed quote).
- **Zero-Pitch Merchant Reply → Business Twin:** Independent shops accept, counter-offer with a real time picker, limit party size, or quiet future inquiries **without creating an account or seeing a pitch**. Only *after* a genuinely useful exchange completes does Pantopus invite them to set up Business Mode.
- **Financial Guardrails Carried From Unit Economics:** `ANTHROPIC_DRAFT_MODEL=claude-haiku-5-5` + prompt caching for background tasks, deterministic checks first, and Wallet/Gift-Card or business-borne card fees on `<$25` tickets.

---

## 1A. Six Tests Every Feature Has to Pass

A review on December 23 found that the first version proved Pantopus is safe, not that anyone would want it. Each problem became a rule. A feature that fails one doesn't ship until it passes.

| # | The problem | The rule | Where it shows |
|---|---|---|---|
| 1 | Nothing made a new person want it | **One useful answer in the first minute.** Type an address, see something true about this week, tap one reminder. No account until there is something to send. | Scene 0 (January 1), with a home and without one |
| 2 | Doing nothing got you nothing | **Nothing ends at nothing.** Silence never spends and never speaks for you. But when an offer lapses, the card shows the next step, ready to tap, and an open job goes into Sunday’s plan by itself. | January 8 (the message to six friends), January 21 and 24 (the gutters) |
| 3 | It leaned on cafés, crews and courses we don’t have | **It works alone first.** Every scene has a path that needs only the person and people already in it. A business makes it better, never possible. | The table below |
| 4 | Too quiet can mean forgotten | **Quiet about offers, reliable about promises.** Five kinds of message always arrive (section 4). | January 1, and Sunday’s email |
| 5 | General assistants are a hard place to compete | **Ours or not at all.** Each feature must use something a general assistant doesn’t have: this address’s verified facts, a second person at home who can say yes, or neighbors and local businesses who agreed. | The test below |
| 6 | People saw nothing until the fifth of eight PRs | **Every PR after this one changes something a person can see.** The next one reaches the apps people already have. | Build order in [02](./02-technical-contract.md), section 5 |

### Working Alone First
| Scene | Alone, from day one | Better when it’s there | Switched on when |
|---|---|---|---|
| Rain on a plan | A message ready for the guests: still on, or called off | A café with a table | Three cafés nearby have agreed in person, and at least half of ten requests made by hand were answered within the hour |
| Home jobs | A task, a date, a reminder, and who has it | A crew’s offer | One Crew Day finished by hand on a real street |
| Golf and other outings | What the person tells us, and the cancellation date they booked with | A course that bills players separately | The course says so in writing |
| Free afternoon | A free place, the forecast and a leave-by time | A paid option | Its price and hours were checked that week |

The numbers are proposals until the first requests made by hand give real ones.

### Ours or Not at All
Pantopus is not a general assistant, and doesn’t call itself one on screen. People see “Your week”, not “Autopilot”, which promises more than something that asks first. It doesn’t summarize email, answer general questions or plan trips from nothing: others do that, some for free, and family assistants that tried closed this year ([Ollie](https://techcrunch.com/2026/10/30/ollie-a-privacy-focused-ai-assistant-is-shutting-down/), [Milo](https://joinmilo.substack.com/p/hellogoodbye)). When an idea needs none of the three things in rule 5, leave it to them.

---

## 2. The 7 Independent Truth Answers (Replacing Any Single Linear Ladder)

A single linear progress enum (`Found → Available → Held → Confirmed → Fulfilled`) breaks as soon as real life splits apart (e.g., an ongoing golf wish stays active across multiple attempts while one booking is confirmed, its payment is pending, and 5 of 6 guests received the update while 1 delivery failed).

Pantopus tracks **seven orthogonal facts** independently (keeping plain words like *Available*, *Offered*, *Held*, *Confirmed* strictly for individual provider offers):

| # | Independent Question | Concrete Example | Required Evidence & Rules |
|---|---|---|---|
| **1** | **What is the ongoing wish?** | Play outdoor golf twice in Jan · `1 of 2` done | User's explicit definition, deadline, protected windows, and qualifying completions. |
| **2** | **What are we trying this time?** | Sun Jan 10 round · 3 players · 8:20 AM PT | Unique **attempt ID** (separate from recurring wish/subscription ID), participants, exact terms, local clock. |
| **3** | **What can Pantopus do right now?** | Look for backups; ask before contacting or paying | Applicable **nonfinancial** permission AND **spending** permission, both re-validated at decision time. |
| **4** | **Did somebody actually reserve it?** | Café offered 9 AM until 11:15 (no seats reserved yet) | Provider's hold/confirmation receipt + expiry. Search results show availability only; **Offer ≠ Reservation**; supports **no-hold** (`availability_only`) bookings explicitly. |
| **5** | **Who could owe how much?** | $49 for Maya (separate player liability) vs. $196 single guarantor | Actual financial exposure incl. deposits & cancellation penalties, stored separately from budget reserves, card auths, captures, and refunds. |
| **6** | **Who knows what happened?** | Café confirmed; 5 of 6 guests reached; 1 pending | Separate provider ack and **per-recipient delivery receipts**. On partial failure offer **`Retry Jordan`** and **`Contact Jordan`** (direct outreach tracked separately from delivery status)—never resend to 5 people to fix 1. Support **`I handled this`** recorded separately from provider receipts. |
| **7** | **Did it actually happen?** | Maya & Devon played; Mom confirmed card arrived | Attendance or explicit human confirmation. A calendar entry or delivered messages never prove attendance; printer dispatch says **`Mailed`**, never **`Arrived`**. |

### Critical Failure & Recovery Protocols (v2.1.4)
1. **Separate 3 Sources of Financial & Fulfillment Truth (`user_reported` ≠ `merchant_reported` ≠ `processor_verified`):**
   - A user tapping *"Staff voided hold"* or *"Staff made it"* records a **user-reported statement** only—it **never** marks a Stripe card hold released or settled until the payment processor confirms. Show: *"You reported this to us · Payment status: $6.25 hold still awaiting verification. We'll check for its release."*
   - Unresolved holds always show an explicit follow-up plan (last checked, next automatic check, and 7-day bank auto-release window `hold_auto_drop_at`), and after the 7-day window elapses without capture, reconcile honestly to `expired_window` instead of hanging forever.
2. **A Lost Reply Means `Unknown` + Two-Step Duplicate Confirmation:**
   - An accepted HTTP request, a payment authorization, and a prepared item are **three distinct events**.
   - On missing reply/timeout: show **`"The café hasn't confirmed. Don't reorder yet. I'll check again by 7:56."`**
   - Reordering while an earlier order is unresolved requires an explicit second confirmation sheet showing possible double total (`Original $6.25 pending + New $6.25 = Possible total $12.50`) with `[Place another order · $6.25]` vs. `[Wait for the first order]`.
3. **Define Merchant Inventory Commitment Explicitly (Two Valid Models):**
   - **Guaranteed Hold Offer** *(default for short ≤35-min offers like Tidewren 10:40 → 11:15)*: Merchant explicitly holds capacity until the single offer expiry; after offering, hide earlier inquiry deadlines so the owner sees only one clock.
   - **Availability Indication (`availability_only`)**: Explicitly tells both sides capacity is not held and moves through a genuine `awaiting_recheck` confirmation step with the merchant before messaging guests or showing seats as confirmed.
4. **Zero Inferred Attendance, Explicit Booking State & Fact-Preserving Goals:**
   - Delivery of 6 guest messages never implies *"All seven met."* Ask cleanly (`Did everyone make it? [Yes] [Some did] [We didn't go]`).
   - Selecting a paid suggestion (e.g., $18 heated range) must state explicitly: **`"Estimated $18, payable there. Nothing booked or charged."`**
   - Changing what counts toward a goal never rewrites history: show **`"Golf goal · 2 of 2: ✓ One outdoor round · ✓ One range session, counted by you."`**
5. **Named Failed Recipients, Minimal Disclosure & Honest Delegation:**
   - Always name the specific guest whose message failed (`"Jordan's message wasn't delivered"` with `[Retry Jordan]` and `[Contact Jordan]`), and keep that recovery action available the next morning if unresolved. Tapping `[Contact Jordan]` opens direct call/text handoff and marks `user_reached_directly = true` while honestly leaving Pantopus's own delivery state as `failed`.
   - Never disclose a household member's absence unnecessarily when asking a partner for help (say `"Could you put the bins out tonight? Just this once"`, never `"while I'm away"`), clearly distinguish human-written vs. Pantopus-generated requests, immediately close the partner's open ask if the requester takes the task back, update the title cleanly if the partner declines, and own the 6:00 PM unanswered-request check so the sender doesn't have to remember it.
6. **A Backup Needs a Recovery Plan & Real Resume Review:**
   - Prefer an atomic provider modification; never say `"Swapped"` until both sides agree.
   - Restoring revoked permissions (Location + Wallet) NEVER resumes spending automation in one tap—it must open a real read-only terms review (`usual item, cap, trigger, start time, skipped missed runs`) with `[Resume automation]` vs. `[Stay paused]`.
7. **Wave 1 Launch Ordering (Both Trust & Unit Economics Agree):**
   - Lead Wave 1 with **Household Service Recovery (Crew Days / Dispatch) + Save Saturday + Household Delegation + Quiet Afternoon** (highest user value, highest trust, highest margin). Defer **automated daily $6.25 coffee** until after Wallet pre-funding and core trust are proven.

---

## 3. Permissions, Silence, Pause, Spending & Honest Practice Mode

### 3.1 Nonfinancial Authority vs. Spending Authority
| User Action | Permitted Automatically | Always Requires a Separate Decision |
|---|---|---|
| **Share one email, photo, or document** | Extract a draft for *that single item* and cite its source | Start recurring monitoring, read other files, share facts, contact anyone, or spend |
| **Research or prepare** | Rank options and draft locally | Send a quote/inquiry, disclose location/address, hold scarce capacity, or invite a friend |
| **Authorize a specific inquiry** | Contact that **one named business** with approved fields only | Contact a second merchant, reveal an address, or accept a paid offer |
| **Authorize a standing rule** | Run its exact conditions while every input & limit stays valid | Widen scope, add payers, swap items, accept new terms, or switch Work/Personal identity |
| **Pause or revoke** | Stop affected future runs, mark dependent drafts stale, keep receipts visible | Cancel an already-confirmed booking, repeat an uncertain payment, or auto-resume stale work |

### 3.2 Exact Behavioral Rules
- **Silence & Dynamic Deadlines:**
  - Every step states its default if untouched (e.g., *"If you leave this, the offer expires. Nobody else has been asked. Your walk stays at 9."*).
  - **Existing obligations vs. new spend:** Silence may preserve a pre-existing booking the user already made (such as a $196 four-player golf booking made earlier in the week), and cards must clearly establish that origin (`You reserved four spots on Wednesday at $49 each · Pantopus hasn't made a new purchase`) and confirm explicit acknowledgment (`You kept all four`). Silence may **never** create a new financial commitment without prior authorization.
  - **Lapsed offers surface calmly in-app without a push:** When an untouched offer expires (such as Fernhollow's Tuesday $145 offer lapsing at noon Thursday), show a calm status row on `Today` after expiry (**0 pushes**, noting `Nothing was booked and $0 was charged`) so the user never wonders whether the offer is still open or gone.
  - **Consistent single clock per scene:** Never display an offer as still reviewable after its expiry timestamp or show expired text before the expiry clock has passed.
  - **Explicit actor attribution on group changes:** Never claim Pantopus released another person's spot when the organizer never touched the phone. If the course supports separate player liability, state clearly **`"Marcus canceled his spot directly"`** and ask the organizer whether to keep 3 players or invite a 4th; if the organizer is the sole guarantor ($196), all 4 spots remain untouched and waiting for the organizer's explicit tap.
  - Real deadline = earliest of: supplier cancellation cutoff, preparation lead time, travel cutoff, or permission expiry, minus execution buffer.
  - **Unknown cancellation terms fail a free-cancellation rule automatically.**
  - A last-minute discount (like a $38 same-day tee time) can **never** silently relax two independent constraints (missed 24h free-cancel cutoff + $152 single-guarantor liability).
  - If a rule requires advance notice and that notice cannot be delivered (e.g., blocked by quiet hours with no pre-surfacing window), **skip the run**.
- **Pause & Revocation:**
  - Pausing stops **new** automatic commitments while keeping essential status checks on already-open commitments under remaining permitted scope.
  - While paused, a person can still manually approve a single action—labeled **`"One time only · Autopilot stays paused."`**
  - On resume, re-evaluate current opportunities and **skip missed runs** (never fire stale backlog).
  - Revoking a dependency (e.g., turning off Location or Wallet) immediately disables dependent rules, explains the exact missing permission, preserves manual links (*"Paused. You can still open the menu."*), and requires an explicit terms review before re-enabling if both permissions are later restored.
- **Spending Precision:**
  - Explicitly distinguish **per-transaction**, **daily**, **rolling 7-day**, and **calendar-month** limits (with explicit timezone, tax, tip, fee, pending-hold, and refund rules) and reserve against all applicable limits atomically.
  - A confirmed taste preference, a connected Wallet, and a time-value setting (e.g., $20/hr, where $11 for 50 min = **$13.20/hr**) each convey **zero spending authority** on their own.
  - **Hard Identity Wall:** A Work busy block can be checked privately for conflict with a Home appointment without any Work details crossing into Home/Fernhollow or any Household details crossing into Work.
- **People & Privacy Boundaries:**
  - A contact entry never grants access to a relative's flight—use volunteered updates only.
  - A shared household task never grants access to a partner's commute, calendar, or gate access.
  - An explicit review can support a private invitation to comment on Pulse—never a first-person endorsement drafted from a receipt.
  - Any public post or Moment previews final text, audience, photo, and location first, and defaults to a private draft / post-return share if travel dates could be exposed.
- **Honest Practice Mode (No Fabricated History):**
  - Brand-new users see a clearly labeled **Sample** or **Forward Trial** (*"Sample only. I don't know which mornings you leave yet"*).
  - Historical replays show only days with real usable evidence, explicitly label unknowns, and never pretend a current menu proves prices or hours from four weeks ago.

---

## 4. The Quietness Contract (Attention Ceiling & Honest Interruption Counting)

1. **Reliable About a Few Things, Quiet About the Rest.** Two kinds of message, counted apart.
   - **Messages that always arrive**, because the person asked for them or someone is waiting: the reminder the night before pickup; the Sunday plan, by notification and by email, in any week with something in it; an answer from someone they asked; a job that is still theirs when nobody took it; a deadline today on something they already booked. Each can be stopped on its own. Quiet hours move them earlier, never drop them.
   - **Everything else is a suggestion**, and waits in the app unless it earns one of the day’s two.
   - **The morning brief keeps arriving as it does today** (the founder’s decision of October 17). Reading it only in the app is a choice the person makes, never the default.
   - *(The prototype’s script, not a measurement: with the reminders turned on and nothing else touched, Maya gets 14 suggestions and alerts plus 4 reminders in 31 days.)*
2. **Hard Push Ceiling & Sticky Sent Ledger:** Use Pantopus's existing ceiling (one morning brief and at most 2 suggestions a local day) as a **ceiling, not a target**.
   - Every delivered push writes a sent record that nothing later changes, kept 90 days like the assistant’s other steps; acting on or dismissing an item later (such as handling bins after a 6:00 PM reminder) **never** erases that push from interruption metrics.
   - Combine related decisions within a 20-minute window while preserving individual deadlines.
   - Skip the Sunday plan in a week with nothing worth doing.
   - Respect quiet hours strictly: surface deadlines *before* quiet hours begin when possible, or follow the disclosed default. A push can never grant permission.
3. **Calm UI Hierarchy & Clean Human Copy:**
   - **`Today`:** Leads with the decision carrying the nearest meaningful consequence; routine successes collapse into **`Handled`**; quiet days have **zero manufactured recommendations**.
   - **`Your week`:** Keeps the reversible unassigned batch; puts one personally meaningful plan above chores when one exists; skips items another person completed and reports **per-item Undo results** (*"Removed prep reminder. Kept 'Downspout check' — Sam already finished it"*).
   - **`On it`:** Always states *who has the next move*, *when Pantopus checks again*, *what happens without a reply*, and *the end condition*.
   - **`What happened?`:** Answers *"Why did you do that?"* in one plain sentence (rule, source, time, result, remedy) with **`Skip once`**, **`Change this rule`**, and **`Pause`** at the right scope.
   - **Zero Internal Jargon on User Screens:** Never show terms like `"2D model"`, `"deduplicated"`, `"epistemic guard"`, or `"terms_digest"` inside the app UI. Every switch has an accessible label and visible current state, text wraps cleanly at large dynamic type, and deadlines are stated in words (never muted color badges alone).
4. **Measurement:** Occasional receipt check **`"Was it worth interrupting you?"`** + track completed plans, disruptions resolved before cutoff, times users had to check elsewhere, duplicate actions, unresolved charges, unsolicited merchant contacts, and quiet days. **A month with fewer nudges can be the better month.**

---

## 5. Codebase Feasibility (`origin/dev`)

| Existing `dev` Module | Feasibility Constraint Respected in Architecture |
|---|---|
| [`needsYou.js`](../../../backend/services/ai/needsYou.js) | Currently filters open nudge proposals; long-lived watches and `On it` extend `GET /api/ai/needs-you?include=on_it,handled` additively so deployed 2.2/2.3 apps receive byte-identical payloads. |
| [`planChipIn.js`](../../../backend/services/plans/planChipIn.js) | Supports payment links and participant reporting only—charging only one player's $49 share requires provider-level support for separate player liability, otherwise liability belongs to a single guarantor. |
| [`backend/mcp/tools/index.js`](../../../backend/mcp/tools/index.js) | Exposes read tools and prepared handoffs—proving an exclusive last-slot hold across channels requires a competing booking-side lock, not just a second read. |
| [`dispatch/crewDays.js`](../../../backend/services/dispatch/crewDays.js) | Already cleanly separates offers, holds, and changed terms—reused directly. |
| [`mailVacation.js`](../../../backend/services/mailVacation.js) | Supports a personal Mail hold with explicit exclusions—explain clearly what continues (household & excluded mail) before activation. |
| [`memory.js`](../../../backend/services/ai/memory.js) | Strictly limits background use—every new background source undergoes purpose-specific privacy review, and `/privacy` copy publishes accurately as each wave ships. |

---

## 6. The First Minute and the 4 Green-Light Scenes (Prototype Verification Protocol)

Start with **Scene 0**, then run the **4 scenes** in [04-prototype-v2.1.4.html](./04-prototype-v2.1.4.html) (using clean **Participant Mode**, advancing time with **`Later today`**, and asking *"If you closed Pantopus right now, what would you expect to happen next?"* before advancing dates) with a busy organizer, a hesitant household partner, a person without a linked home, and a small-business operator—**including a second run where they leave the phone untouched**:

0. **The first minute (Jan 1).** Give someone the phone and say nothing. Can they get from the address to “Garbage is Saturday this week, not Friday” and turn on the reminder by themselves? Then ask: *“Would you keep this? What would you miss if it stopped?”* Run it with a home (Maya) and without one (Devon). Then ask Sam “Who’s got the bins?” and answer from Sam’s phone. **If people shrug here, the other scenes don’t matter.**
1. **Save Saturday (Jan 8–9):** Café offers 9 AM or alternate time (under either Guaranteed Hold or Availability-Only re-check), offer expires cleanly at 11:15 when advancing to 2:00 PM / 5:00 PM, or 1 of 6 guests (`Jordan`) misses the update (`Retry Jordan` / `Contact Jordan`). Every participant must know who is expected where, who still needs a message, and whether seats are actually reserved.
2. **Protect the Household (Jan 19–21):** Crew moves dates during Maya's work trip; Sam declines bins (or Maya takes them back and closes Sam's ask, or 6:00 PM unanswered fallback fires with sticky push count); Maya undoes prep batch after Sam checks downspout; or Maya leaves the Tuesday offer untouched until expiry. Zero leaked trip details, zero forced Sam assignment, zero accidental $145 charge.
3. **Recover Breakfast (Jan 7 & Jan 18):** Pause immediately after coffee order while café confirms late (reconciles once; rule stays paused), OR outcome stays `Unknown` (clear reference, 3-way payment verification separating `You reported this to us` from processor verification, 7-day hold drop window, two-step reorder confirmation). Rewind to Jan 18: turn Location back on while Wallet stays off (manual menu works; paid rule blocked); turn both back on → real read-only Resume Review sheet before reactivating.
4. **Win a Quiet Afternoon (Jan 13 & Jan 27):** First-time no-home user declines paid option (`Nothing booked or charged`) and taps **`Keep it open`** → zero replacement pitches until 4:30 PM. Adjust time-value slider across **$13.20/hr** on Jan 13 (`Get 50 minutes back for $11`). End on Jan 31 verifying accurate history when toggling `Count the range too` and asking **`"What did you still have to keep in your head?"`**
