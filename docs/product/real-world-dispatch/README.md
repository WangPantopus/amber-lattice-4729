# Pantopus: The Distribution Center of the Real World

December 3, 2026 · Status: proposal for founder review (no application code in this change)

> **Companion:** [Stage 2 Dispatch Spec](stage-2-dispatch-spec.md) specifies the concrete product, data, routing, and protocol architecture that supersedes both `open_gigs` and `marketplace`.
>
> **Anchored against:** `origin/dev` at `50930bb219`. Unifies [Street Organizer](../street-organizer-design-2026-09-27.md), [Pantopus Agent](../pantopus-agent-product-design-2026-10-04.md), [One Graph: the four shared pieces](../business-graph/00-the-four-pieces.md), [Fast business onboarding](../fast-business-onboarding/README.md), and the [Home Record](../home-record/README.md). Follow the [verification-first rules](../../VERIFICATION_FIRST_2026-09-13.md) before writing application code.

---

## 1. The North Star

**Pantopus is the distribution center and operating system of the real world—for people and for AI.**

Digital intelligence is becoming abundant and near-free. Physical reality is not. Every day, billions of real-world needs have to cross the gap between **digital intent** (a resident speaking a sentence, a home maintenance trigger, a sensor alert, or an external AI agent) and **physical execution**—moving **capability** (a neighbor lending a hand, a licensed crew fixing a roof, a local helper caring for a parent or pet, or an autonomous robot clearing a driveway) or moving **atoms** (giving, lending, renting, selling, or handing off physical goods between real places).

Today, that gap is broken:
- **Big Tech LLMs (OpenAI, Google, Anthropic, Apple)** are brains in a jar. They have infinite digital intelligence and almost zero verified physical-address graphs, zero private homeowner-owned Home Records, zero street-level social comfort, and zero physical access or escrow rails.
- **2015 Local Marketplaces (Thumbtack, TaskRabbit, Angi, Facebook Marketplace, Craigslist)** force people into noisy public feeds, stranger bidding auctions, *"Is this still available?"* spam, lead-gen fees, fake reviews, and empty local maps.
- **Neighborhood Social Apps (Nextdoor, Facebook Groups)** burned their trust graphs on ads, outrage feeds, and crime panic—nobody will hand them a gate code, a Home Record, or an AI agent with spending authority.

Pantopus already built the missing foundation. When every part of this repository is placed on one map, it is not a bundle of unrelated features—it is a **five-layer Real-World Operating System**:

| OS Layer | Internet / Linux Equivalent | Pantopus Real-World OS | Current State (`dev`, `50930bb219`) |
|---|---|---|---|
| **1. Addressing & Identity** | DNS, IPs, Users, X.509 Certs | Verified Homes (postcard / fast verify), Streets (15–80 homes), Verified People (`Profile with Sources`: *Seen, Signed, Said*), Verified Businesses (17.8M US catalog + WA L&I / OR CCB / IRS / NPPES / FMCSA / state registries), unified `place_ref` | **Mostly built.** `business_claim` and `business_file` merged to `dev`; `place_ref` designed in One Graph. |
| **2. State & Filesystem** | Files, ACLs, Audit Log | **Home Record** (systems, docs, property facts, service history), **Business File** (licenses, bonds, verified dealings), **Known** (sourced local facts), expiring **Access Grants** | **Mostly built.** Home Record blocks live; Business File built; service/goods history write-back is next. |
| **3. Comms & Event Bus** | Signals, Mail, Pub/Sub | Digital **Mail** (address-verified), **Pulse** & **Moments** (calm local signal), **Plans** (time + place), **Messages**, **Support Trains** | **Live / in staging.** |
| **4. Kernel & Distribution Router** *(supersedes `open_gigs` & `marketplace`)* | Scheduler, Syscalls, Packet Router | **Pantopus Agent** + `AgentRule` standing rules + **Real-World Dispatch**—routes both **Services** (favors, paid individual help, licensed crews, Crew Days, future robot fleets) and **Goods** (free items, tool borrowing, peer rentals, agent selling, local shop stock) | **Raw rails exist** (`AgentRequest`, `Payment`, Stripe Connect, `gigs.js`, `listings.js`, `priceIntelligenceService`), currently siloed and launch-gated. |
| **5. Human Sovereignty & Firewall** | `sudo`, Sandboxing, Capability Tokens | Zero ads, zero data sales, addresses hidden until accepted, private helper declines, monthly limits, `Needs you` explicit approvals, real human dispute owner | **Baked into every product decision.** |

```mermaid
flowchart TD
  subgraph Demand["1. Demand (Human or AI)"]
    D1["Resident via Pantopus AI / Today"]
    D2["Home Record / Seasonal Street Trigger"]
    D3["External AI Agents via MCP / A2A / UCP + AP2 (Stage 3)"]
  end

  subgraph Kernel["2. Pantopus Distribution Center (The Router)"]
    K1["Scope & Context: Photos to 3D Twin + Home Record + Local Comps"]
    K2["Trust, License & Privacy Firewall: Consent, Caps, State Rules, Mandates"]
    K3["Unified Routing Engine: Zero Public Bidding or Classifieds Spam"]
    K1 --> K2 --> K3
  end

  subgraph Services["3A. Capability Nodes (ex-Gigs)"]
    S1["Opted-In Neighbors: $0 Favors & Mutual Aid"]
    S2["Verified Individuals: Care, Skills, Errands, 5-Min Physical Checks"]
    S3["Licensed Businesses & Crews: Private Quotes & Street Crew Days"]
    S4["Bonded Hybrid / Robot Fleets: Street RaaS (Stage 3)"]
  end

  subgraph Goods["3B. Physical Goods Nodes (ex-Marketplace)"]
    G1["Street Giveaways & Tool Borrowing ($0 Circulation)"]
    G2["Snap & Forget Agent Selling + Peer Tool / Robot Rentals"]
    G3["Claimed Local Business Catalogs (Neighborhood Inventory)"]
  end

  subgraph Settlement["4. Handoff, Escrow & Permanent Memory"]
    R1["Time-Bound Access Grant (Gate / Porch Code to Smart-Lock Token)"]
    R2["Unified Payment Escrow / Stripe Connect / $0 Receipt + Proof"]
    R3["Write-Back: Home Record + Profile with Sources + BusinessContact"]
    R1 --> R2 --> R3
  end

  D1 --> K1
  D2 --> K1
  D3 --> K1
  K3 --> S1
  K3 --> S2
  K3 --> S3
  K3 --> S4
  K3 --> G1
  K3 --> G2
  K3 --> G3
  S1 --> R1
  S2 --> R1
  S3 --> R1
  S4 --> R1
  G1 --> R1
  G2 --> R1
  G3 --> R1
```

---

## 2. What Happens to Gigs & Marketplace in an AGI and Robotics World?

The question *"will gigs and local marketplaces still exist when AI, AGI, and robots are everywhere?"* splits cleanly between **2015 marketplace UIs** (which die) and **physical-world distribution primitives** (which grow 10×).

### 2.1 Services (ex-Gigs): Capability Routing

**What dies:** The open public bidding board (`open_gigs`)—filling out a 6-step form, posting to a public map of strangers, sifting through AI-written bids, haggling in chat, and staring at *"0 tasks nearby."*

**What grows 10×:** Software (AGI) scales at near-zero marginal cost; **atoms, legal liability, physical proximity, and genuine human care do not.**

1. **The Human-Presence & Care Premium (Baumol's Cost Disease).** As AI and robots compress commoditized chores toward electricity and hardware lease costs, work where **the human IS the product** skyrockets in relative value: elder companionship, childcare and tutoring, anxious-pet care, post-surgery support, house-watching, bespoke craft, coaching, and neighborly presence. People do not want a corporate franchise or a humanoid robot for these—they want a **verified human two blocks away** whom their neighbors vouch for.
2. **Solo Micro-Entrepreneurs & Verified Individuals.** Mid-tier generic service companies (mostly scheduling, quoting, and billing overhead wrapped around hourly labor) get squeezed by AI and commercial fleets. Individual humans—retirees, craftspeople, students, parent-approved teens, nurses, handypeople, and solo operators using AI or their own utility robots—thrive on Pantopus with zero marketing overhead and unforgeable reputation (*Seen, Signed, Said*).
3. **Legal Liability & Accountability Anchoring.** Neural weights cannot hold a Washington L&I contractor bond, carry liability insurance, inspect a gas line, or stand in court. Claimed, registry-verified businesses and legally accountable individuals remain mandatory liability anchors for regulated trades.
4. **Zero-Latency Physical Presence & Shared Street Robotics (RaaS).**
   - **AI-to-Human ("5-Minute Ground Truth"):** External AI agents (insurers, remote homeowners, out-of-state families, utilities, remote homebuyers, stuck sidewalk bots) lack bodies. A verified neighbor 200 feet away who walks over in 4 minutes to shut a water valve, snap 4 C2PA-signed post-hail photos, or clear a branch blocking a delivery bot beats rolling a truck from 5 miles away.
   - **Shared Street Robot Fleets ("Robot Crew Days"):** Even as domestic and yard robotics mature (2028–2035+), households will not individually buy a roof-moss bot, snowblower bot, tree bot, and plumbing bot that sit idle 95% of the year. Pantopus's Crew Day primitives—verified street boundaries, pet-inside alerts, expiring gate tokens, weather rescheduling, and fractional billing—are the exact OS needed for **shared neighborhood RaaS fleets** and **1-human + N-robot crews**.

### 2.2 Goods (ex-Marketplace): Local Physical Circulation

**What dies:** The Facebook Marketplace / Craigslist classifieds feed (`marketplace`)—writing listings by hand, answering *"Is this still available?"* 40 times, dodging bots and porch no-shows, scrolling empty local feeds, and exposing home addresses to unverified strangers.

**What grows 10×:** Every verified home sits on thousands of dollars of idle physical gear, and every local shop sits on nearby physical inventory that online-only commerce protocols cannot see. On Pantopus, Marketplace mutates into **four agent-handled circulation modes**:

1. **"Snap & Forget" Agent Selling (Zero Chat Spam).** Building directly on [Pantopus Agent — Selling](../pantopus-agent-product-design-2026-10-04.md#selling-stage-3): snap one photo → Pantopus identifies the item and pulls real local comparables (`priceIntelligenceService.js`) → you approve one rule (*"No less than $80, weekend porch pickup, verified people only"*). Your agent answers every buyer question, filters out lowballs and scammers, holds payment in escrow, and unlocks the porch address only after payment clears.
2. **Demand-First Buying & Local Shop Inventory (Push, Not Scroll).** Buyers do not browse empty feeds. A resident—or an external shopping AI via **MCP / UCP**—asks: *"Find a lightly used solid-wood crib within 10 miles under $250 from a verified resident."* Pantopus matches silently against opted-in household inventory and claimed local business catalogs (via One Graph).
3. **Give, Borrow & Peer-to-Peer Tool / Robot Rentals.** Ownership of bulky or occasional-use hardware shifts toward street-level circulation:
   - **Free (`$0`):** moving boxes, garden produce, kids' clothes (quietly in the weekly street digest), and borrowing a neighbor's ladder or folding table.
   - **Paid Peer Rentals (with Stripe deposit escrow):** rent a neighbor's pressure washer, trailer, carpet cleaner, generator, or modular yard/snow robot for `$20/day`—safe because both sides are postcard-verified neighbors.
4. **Dispatch Solves the #1 Failure Mode (Pickup).** Most local item deals die on pickup logistics. Because Goods and Services share **one Dispatch layer**, a verified neighbor already making a run—or (in Stage 3) an autonomous delivery bot—can move the paid item from Porch A to Porch B.

**Strategic flip:** When Pantopus is the Distribution Center of the Real World, **AGI does not cannibalize Pantopus—every external AI assistant becomes a demand pipeline calling Pantopus to move real-world capability and physical goods.**

---

## 3. Product Decisions on `open_gigs` and `marketplace`

Both features stay behind their launch flags ([launch-scope-flags-2026-10-01.md](../../launch-scope-flags-2026-10-01.md)) with one unified rule:

1. **Permanently retire the public browse/bid/classifieds board direction.** Do not plan to flip either `open_gigs` or `marketplace` back on as a standalone public listing/bidding tab.
2. **Freeze, do not delete, the existing code right now.** Both are cleanly gated behind launch flags, create zero active risk while off, and share valuable backend infrastructure with active and upcoming flows. Retire dead public-board UI only *after* Unified Dispatch supersedes them.
3. **Inherit the reusable backend engines—fix known gaps on the unified rail.**
   - *From Gigs:* Stripe Connect Express manual capture, delayed payouts, term-digest approvals (`requestSessionScope.js`), change orders, completion proof, disputes, refunds, and tips.
   - *From Marketplace:* AI photo-to-listing drafting (`create_listing_draft` + `priceIntelligenceService.js`), `locationPrivacy.js`, structured offer/hold rules (`listingOfferService.js`), and saved-demand matching (`savedSearchService.js`).
   - *Legacy gaps not worth patching separately:* On `dev` (`50930bb219`), `listing_offer_checkout` in `backend/routes/pays.js` writes `payment_type = 'gig_payment'` with `gig_id = null`, has no `capturePayment` caller in `listings.js` or `listingOfferService.js`, is excluded from self-refunds (`NON_SELF_REFUNDABLE_META_TYPES`), and listings publish without a seller draft-approval gate. All of these resolve cleanly once paid goods move onto One Graph Piece 4 (`sale_kind = 'dispatch'`) and Dispatch's unified capture lifecycle.
4. **Individuals and Businesses are both first-class nodes across Services and Goods.** Regulated trades route to license-verified businesses; favors, care, skills, errands, household items, and tool lending/rentals route to verified individuals—all through one calm Pantopus AI router.

---

## 4. Avoiding the "Empty OS" Trap: The Three-Stage Sequence

Every real-world distribution center won by establishing **dense local liquidity in one wedge first**, then exposing the rail as a protocol (Visa started in Fresno; Stripe started with 7 lines of checkout; AWS ran Amazon's own retail infrastructure first).

| Stage | Window | Goal | Concrete Proof Gate Before Next Stage |
|---|---|---|---|
| **Stage 1: Verified Nodes & First Money** | **Now → Jan 2027** | Populate verified homes and businesses in the launch area (Camas / Washougal / Portland): turn on `business_claim` & `business_file`, run the first **real Crew Days** on live invoices, and ship **One Graph (the 4 shared pieces)**. Keep `open_gigs` and `marketplace` off. | Real homeowners pay real claimed crews; payouts & refunds clear cleanly; crews ask for more routes; Home Record & `BusinessContact` capture real dealings. |
| **Stage 2: Unified Human Dispatch (Services & Goods)** | **Q1 → Q3 2027** | Ship **Pantopus Dispatch** behind *"What do you need?"* ([Stage 2 Spec](stage-2-dispatch-spec.md)): (1) private individual opt-in for free favors, street offers & tool borrowing; (2) private 2–3 business quotes & 1-tap Direct Rebook; (3) paid individual help; (4) software Crew Days; (5) *"Snap & Forget"* agent selling, peer tool rentals & claimed business catalog checkout. Zero empty boards. | Requests end in real completed outcomes across individuals, businesses, and goods; helper opt-ins stay healthy within caps; capture/refund/dispute flows run cleanly; repeat use without subsidies. |
| **Stage 3: Open Real-World Protocol (AI + Fleets)** | **Late 2027 → 2029+** | Open the Distribution Center via **MCP / A2A / UCP + AP2** mandates: (1) external AI agents dispatch verified physical services and source hyperlocal verified goods (under signed user spending & consent rules); (2) local pros' AI agents quote programmatically from spatial scopes (video/LiDAR/3DGS + Home Record); (3) bonded hybrid/RaaS fleets run **Robot Crew Days** and autonomous porch-to-porch pickups with ephemeral smart-lock tokens. | External agent-originated dispatches complete with zero unauthorized actions, zero privacy leaks, and clean automated settlement. |

---

## 5. Non-Negotiable Principles (The Trust Moat)

Big Tech can copy an LLM wrapper in a weekend. They cannot copy a residential trust graph if Pantopus never breaks these rules:

1. **No public bidding war or spammy classifieds feed, ever.** Every dispatch routes quietly to the smallest set of right nodes.
2. **Favors stay favors.** Unpaid neighbor help, free street offers, and tool lending are never polluted with hidden fees or social debt; paid work, sales, and rentals are explicitly marked paid from the start.
3. **Opt-in, bounded, and guilt-free.** Nobody receives a neighbor ask they didn't opt into. Monthly limits protect generous people, and every decline is 100% private.
4. **Addresses and Home Records stay behind the firewall.** Nothing reveals who lives where, who is away, or home interior details until a verified match is explicitly accepted and (for paid sales/jobs) payment is secured—and access codes expire automatically.
5. **The human decides money and entry.** Whether originated by a resident or an external AI agent, every dollar and every physical access grant is bound to an explicit human approval or signed standing rule (`AgentRule` / AP2 mandate).
6. **Lawful boundaries by default.** Regulated trades (construction, electrical, plumbing, etc.) route to license- and bond-verified businesses from the Business File; personal care, favors, errands, skills, and household items route to verified individuals (with parent sign-off for minors).
7. **Every completed action enriches permanent memory.** Every finished dispatch writes verified proof to the Home Record, updates `BusinessContact`, and adds an unforgeable source to `Profile with Sources`.
8. **Zero ads, zero lead-selling, zero data brokerage.** Pantopus earns only when a real-world paid outcome succeeds (or via optional household/pro memberships)—never by selling homeowner data or letting pros buy top placement.

---

## 6. Open Decisions for the Founder

1. **Record the direction in [NEXT_STEPS.md](../../../NEXT_STEPS.md):** Confirm adding a short decision note officially retiring both `open_gigs` and `marketplace` as standalone public browse/bid/classifieds boards (code frozen, superseded by Real-World Dispatch).
2. **Working names:** Keep "Pantopus Dispatch" as the internal architecture name; in the apps, users see **"What do you need?"** (request/buy/sell/borrow) and **"Ways I can help"** (private individual opt-in).
3. **Stage 2 sequencing:** Confirm the proposed build order in [Stage 2 Dispatch Spec §9](stage-2-dispatch-spec.md#9-phased-build-plan-inside-stage-2) (One Graph 4 pieces → Free Favors & Tool Borrowing → Private Business Quotes & Direct Rebook → Paid Individual Help → Software Crew Days → Agent Selling & Business Catalog Checkout).
4. **Pricing & legal checks before Paid Individual Help and Agent Selling:** Confirm fee rates for individual-to-individual paid help and peer sales/rentals (separate from the 10–15% commercial crew rate), marketplace sales-tax collection rules, 1099-K thresholds on Stripe Connect Express, and minor/teen helper compliance with counsel.
