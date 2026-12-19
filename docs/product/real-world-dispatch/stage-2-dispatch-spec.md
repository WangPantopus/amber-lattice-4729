# Stage 2 Build Direction: Unified Real-World Dispatch (Services & Goods)

December 3, 2026 · Status: proposal for founder review (no application code in this change; proposed tables await founder approval)

> **Parent vision:** [Pantopus: The Distribution Center of the Real World](README.md).
> **Prerequisites (Stage 1):** [Fast business onboarding](../fast-business-onboarding/README.md) live in production (`business_claim`, `business_file`), at least one founder-run **Crew Day** completed on live Stripe invoices, and [One Graph: the four shared pieces](../business-graph/00-the-four-pieces.md) merged.
> **Anchored against:** `origin/dev` at `50930bb219`. Apply the [verification-first rules](../../VERIFICATION_FIRST_2026-09-13.md) before writing application code.

---

## 1. Purpose

This document specifies the **one unified execution primitive (`Dispatch`)** that supersedes both `open_gigs` and `marketplace` in Stage 2 and stays forward-compatible with Stage 3 (external AI agents via MCP / A2A / UCP + AP2, 3D spatial scopes, verified-neighbor micro-tasks, and bonded hybrid/robot fleets).

It closes five concrete gaps verified on `dev` (`50930bb219`):
1. **No private way to ask verified individuals for help** (free favors *or* paid care, skills, errands, and tool lending) with opt-in preferences, monthly caps, and private declines.
2. **No private way to request binding quotes from 2–3 specific claimed businesses** without opening a public bidding board.
3. **No 1-tap Direct Rebook or Crew Day route-bundling software** linked to a home's permanent service record.
4. **No agent-handled goods circulation** (draft-then-approve *"Snap & Forget"* selling, demand-first buying, peer tool rentals, or completed payment capture—on `dev`, `listing_offer_checkout` in `backend/routes/pays.js` creates manual-capture holds with no capture caller and is excluded from self-refunds in `backend/services/paymentRefundService.js`).
5. **No polymorphic execution contract** capable of accepting demand from humans *or* external AI agents and routing cleanly to individuals, licensed businesses, local shops, *or* future autonomous fleets.

---

## 2. Two Dispatch Kinds, One Engine

Every physical-world transaction is one `Dispatch` with `dispatch_kind`:
- **`service`** (moves **capability** to a place): favors, paid individual help, licensed trades, Direct Rebook, Crew Days, and Stage 3 hybrid/robot fleets.
- **`item`** (moves **atoms** between places): free street giveaways, `$0` tool borrowing, paid peer rentals (with deposit hold), *"Snap & Forget"* agent sales, and claimed local business catalog stock—optionally chained with a `service` dispatch for local runner or future delivery-bot pickup.

### Supply Pools (Zero Empty Boards)

| Pool | `dispatch_kind` | `fulfiller_type` | Money | Examples | Trust & Eligibility Gate |
|---|---|---|---|---|---|
| **A. Neighbor Favors & Lending** | `service` or `item` | `person` | Always `$0` (never paid) | Borrow a ladder, bring in a package, water plants, jump a car, free moving boxes / produce, Support Train slot | Verified resident (`isVerifiedResident`) on the street or nearby; explicitly opted in; within monthly cap; not blocked |
| **B. Individual Paid Help** | `service` | `person` | Paid (escrow / Stripe Connect) | Dog walking, pet sitting, babysitting, tutoring, moving muscle, yard/snow help, house-watching, elder errands, tech/device setup, solo crafts, parent-approved teen jobs, Stage 3 physical ground-truth micro-tasks | Verified resident (or parent-sponsored minor under state rules); opted into paid help for that category; Stripe Connect payout ready; not blocked; **never routed state-regulated trade work** |
| **C. Licensed Businesses & Crews** | `service` | `business` | Paid (escrow / invoice / Crew Day) | Gutters, roofing, plumbing, electrical, HVAC, tree work, painting, commercial cleaning, landscaping | Claimed business (`business_claim`) with required state license/bond active in `BusinessFile` (e.g., WA L&I, OR CCB); covers `place_ref`; prioritizes businesses neighbors already paid (`BusinessContact`) |
| **D. Verified Local Goods & Rentals** | `item` | `person` or `business` | `$0` or Paid (escrow / deposit hold) | *"Snap & Forget"* household item sale, peer tool/equipment/robot rental, claimed local business catalog checkout | Verified resident seller/lender or claimed local business; seller/lender approves draft & standing price floor once; exact pickup address stays hidden until payment hold clears |
| **E. Bonded Autonomous / Hybrid Fleets** *(Stage 3)* | `service` or `item` | `fleet` *(backed by a `business`)* | Paid (escrow / AP2 mandate / street split) | Street-shared autonomous mower/snowbot, roof-inspection drone, 1-human + N-bot crew, porch-to-porch delivery bot | Bonded & insured operator `business` account; verified hardware/safety class; explicit homeowner access/privacy consent; physical clearance checked against Home Record |

### Graceful Fallback (No "0 Tasks / 0 Items Nearby" Screen, Ever)
If no opted-in individual or local item matches nearby:
- Pantopus **never** renders an empty map or blank marketplace feed.
- For services, it falls back cleanly to Pool C (claimed licensed pros from the 17.8M Business Catalog / Business File) or offers to draft a calm **Pulse** ask.
- For goods, it saves a quiet **Demand Watch** (reusing `savedSearchService.js` concepts) that notifies the person only when a verified local match appears—no scrolling required.

---

## 3. Individual Opt-In: "Ways I Can Help"

Every verified resident controls one private settings screen (default: **everything off**). No public directory ever lists who opted in.

| Section | Options & Rules |
|---|---|
| **Free neighbor favors & lending** | Toggles: *Tools & lending*, *Packages*, *Plants*, *Pets (quick check)*, *Ride / car jump*, *Local advice*. Scope: *My street only* or *Within X miles*. Monthly cap (default: 2/month). |
| **Paid individual help** | Categories: *Pet care*, *Childcare & tutoring*, *Moving & heavy lifting*, *Yard & snow*, *House-watching*, *Elder errands & rides*, *Tech & smart-home setup*, *Skill coaching*, *Quick physical check (Stage 3)*. Optional rough rate (`hourly` or `flat`). Radius (0.5–5 miles), availability windows, and monthly cap. |
| **Agent selling & peer lending rules** | Default pickup windows (e.g., weekends 9 am–5 pm), *"Verified residents only"* toggle, minimum auto-decline floor per item, and optional deposit requirement for peer rentals. |
| **Teen / minor mode** *(after legal review)* | Linked to a verified parent/guardian household; parent approves categories, radius, and every paid booking before acceptance. |
| **Quiet & burnout protection** | Respects `quiet_hours_start_local` / `quiet_hours_end_local`. Auto-pauses when monthly cap is reached. Declining is 1 tap, never asks for a reason, and is never visible to the requester or counted publicly. |

---

## 4. The Universal `Dispatch` Lifecycle

Every physical action—whether a `$0` ladder loan, a `$40` dog walk, a `$90` stroller sale, a `$160` Crew Day gutter job, a `$350` licensed plumbing repair, or a Stage 3 AI-agent roof check—moves through the **same honest state machine**. No state is skipped silently.

```mermaid
stateDiagram-v2
  [*] --> Drafting: intent + photo/voice + Home Record / comps
  Drafting --> Routing: user approves scope, floor or routing targets
  Routing --> OffersReady: 1+ binding quotes, buyer offers, or accept
  Routing --> Unfilled: no match in window (honest handoff / watch)
  OffersReady --> Scheduled: explicit terms approval + payment hold
  Scheduled --> Changed: weather, reschedule, or change order
  Changed --> Scheduled: explicit approval of new terms
  Changed --> Cancelled: declined (hold released, no charge)
  Scheduled --> InMotion: en route / pickup window & access grant active
  InMotion --> ReportedDone: completion proof or handoff confirmed
  InMotion --> NeedsAttention: issue, no-show, damage, or access blocked
  ReportedDone --> Confirmed: requester confirms (or 24h Crew Day window)
  ReportedDone --> NeedsAttention: problem flagged (pauses capture)
  NeedsAttention --> Confirmed: resolved by named Pantopus support owner
  NeedsAttention --> Refunded: cancelled / refunded
  Confirmed --> Recorded: escrow captured + Home Record & Profile updated
  Recorded --> [*]
  Cancelled --> [*]
  Unfilled --> [*]
  Refunded --> [*]
```

### Hard Invariants
1. **Terms digest binding:** Approving a quote, change order, sale price, or rental deposit binds to a digest of the exact terms shown (reusing `backend/utils/requestSessionScope.js`). Any change in price, scope, or date requires fresh approval.
2. **Routing modes:**
   - *Favors, lending, & fixed-price individual asks:* First accepted helper claims it; remaining invited neighbors are silently released with thanks.
   - *Variable-price quotes (licensed trades / custom work):* Up to 3 binding quotes arrive side by side in Today's `Needs you`; requester picks one or declines privately.
   - *"Snap & Forget" agent selling:* Seller approves draft + floor once (`AgentRule`); Pantopus AI answers buyer questions from item facts, politely declines offers below floor, and surfaces only valid offers/pickups for 1-tap approval.
3. **Address & access release rule:** During `Routing`, candidates and prospective buyers see only the street/area, anonymized photos, and whitelisted item/property specs. Exact address and time-bound `AccessGrant` unlock **only** in `Scheduled` / `InMotion` (and for paid items, only after payment authorization succeeds) and expire automatically on `Confirmed` or `Cancelled`.
4. **Capture symmetry (fixes legacy Marketplace gap):** Every paid `Dispatch`—service *or* item—captures via One Graph's shared payment service on `Confirmed` (or releases cleanly on `Cancelled` / `Refunded`), with explicit deposit release for peer rentals.
5. **One human owner per problem:** Any `NeedsAttention` transition freezes capture and opens a support case with a named human owner.

---

## 5. Four Future-Proof Primitives (Baked In From Day 1)

Building these four small abstractions into Stage 2 costs almost nothing today and prevents a rewrite when external AI agents, 3D spatial capture, and street robotics arrive in Stage 3:

### 5.1 Polymorphic `origin` and `fulfiller`
Never hardcode "human user posts, human user bids."
- **`origin_type`:** `'user' | 'household' | 'business' | 'external_agent'`
  - Any Stage 3 `external_agent` origin must carry a verifiable `on_behalf_of_user_id` or vetted `partner_org_id` plus a signed spending/consent **Mandate** (AP2 / `AgentRule`).
- **`fulfiller_type`:** `'person' | 'business' | 'fleet'`
  - A `'fleet'` fulfiller always links to a liable `business_user_id` (insurance, bond, dispute owner) and a `fleet_unit_ref`.

### 5.2 Structured `ScopePacket` & `CompletionProof` (Photo Today -> 3D Spatial Twin Tomorrow)
- **`ScopePacket` (JSONB):**
  - `dispatch_kind` (`'service' | 'item'`), `summary`, `category`, `license_required` (server-enforced), `human_required`
  - `home_context_snapshot` (whitelisted non-PII facts from Home Record: year built, stories, sq ft, system model, gate clearance) or `item_specs` (condition, dimensions, local comps, price floor, deposit cents)
  - `media[]`: `{ kind: 'photo' | 'video' | 'spatial_3dgs_patch', file_id, pii_redacted: true, measurements_mm? }`
- **`CompletionProof` (JSONB):**
  - `media[]` (before/after service photos or item handoff/return condition photos; optional C2PA signature & 3D spatial diff in Stage 3)
  - `completed_at`, `notes`, `confirmed_by`
  - **Automatic Write-Back:** On `Confirmed`, service dispatches append to the Home Record (`HomeMaintenanceLog`), business dealings update `BusinessContact` (One Graph Piece 3), and completed dispatches add verified **Seen / Signed** evidence to `Profile with Sources`.

### 5.3 Ephemeral `AccessGrant`
- Decouples physical entry and porch pickup from chat messages.
- Fields: `access_kind` (`'exterior_only' | 'porch_pickup' | 'gate_code' | 'smart_lock_token' | 'person_present'`), `instructions_encrypted`, `valid_from`, `valid_until`, `revoked_at`.
- Today: encrypted gate/porch notes and temporary PINs shown only during the active window and wiped on expiry.
- Tomorrow: upgrades cleanly to ephemeral Matter / HomeKit smart-lock tokens for human helpers, crews, or autonomous robots.

### 5.4 Protocol-Ready Boundary (MCP / A2A / UCP / AP2)
Implement Dispatch operations (`createScope`, `route`, `submitOfferOrQuote`, `approve`, `complete`, `cancel`) with strict, versioned JSON schemas (matching `backend/services/ai/schemas.js`):
- **Stage 2:** Called by Pantopus's web/iOS/Android apps and Pantopus AI (`backend/services/ai/tools.js`).
- **Stage 3 (Inbound):** Exposed via an authenticated **Pantopus Real-World MCP / UCP Server** so external AI agents (Claude, Gemini, ChatGPT, Siri, remote property/insurer agents) can submit service requests or source verified hyperlocal goods under AP2 / Stripe Shared Payment Token mandates.
- **Stage 3 (Outbound):** Claimed local businesses and RaaS fleets connect via **A2A / MCP endpoints** to receive anonymized `ScopePacket`s and return binding quotes or real-time catalog availability.

---

## 6. Reusing Existing Code vs. Retiring `open_gigs` & `marketplace`

Verified against `origin/dev` (`50930bb219`):

| Existing Module / Table | Action in Stage 2 | Notes |
|---|---|---|
| `Payment` + [One Graph Piece 4](../business-graph/00-the-four-pieces.md#piece-4-the-sale-and-the-fee) | **Reuse & extend** | Record `sale_kind = 'dispatch'`, `sale_id`, fee rate/basis, and payout time on the shared payment service |
| `backend/stripe/stripeService.js`, `processPendingTransfers.js`, `walletService.js`, `stripeWebhooks.js` | **Reuse** | Manual capture, 48-hour hold, dispute freeze, refunds, tips; fixes legacy `listing_offer_checkout` missing-capture and self-refund gaps by unifying onto one capture path |
| `backend/utils/requestSessionScope.js` | **Reuse** | Bind every quote, offer, change-order, and payment approval to exact terms digest |
| `backend/services/blockService.js`, `backend/utils/homePermissions.js` (`isVerifiedResident`) | **Reuse** | Fail-closed bidirectional blocks; strict verified-residency gate (never provisional `computeTrustState` fallback) |
| `backend/services/homeRecord/` & `HomeMaintenanceLog` | **Extend** | Supply whitelisted home facts to `ScopePacket`; write confirmed service proof back to Home Record |
| Fast Business Onboarding (`BusinessFile`, license registries) + `BusinessContact` (One Graph Piece 3) | **Reuse** | Enforce state license/bond eligibility when `license_required = true`; prioritize businesses neighbors already paid; enable catalog checkout |
| `backend/services/ai/agentService.js`, `tools.js`, `schemas.js` + `AgentRequest` / `AgentRule` | **Extend** | Reuse photo-to-listing drafting (`create_listing_draft`), `AgentRule` standing floors/caps; add unified `draft_dispatch`, `route_dispatch`, `rebook_dispatch` tools |
| `backend/services/marketplace/priceIntelligenceService.js`, `locationPrivacy.js`, `listingOfferService.js`, `savedSearchService.js` | **Reuse pieces** | Inherit local price comps, approximate-location privacy masking before acceptance, atomic offer transitions (`moveOffer`), and quiet demand-watch matching |
| Public `open_gigs` browse/map/bid UI & `marketplace` public classifieds feed UI (`urgentFanoutService`, `no-bid-nudge`, `listings.js` instant-publish public feed) | **Keep frozen; retire after Stage 2 proves out** | Do not invest in open-bidding or classifieds-feed UI; sunset only after legacy records finish and Stage 2 is live |

---

## 7. Proposed Data Additions (Awaiting Founder Approval)

No new tables are created without founder approval. Stage 2 adds **three focused tables** (beside One Graph's already-proposed `BusinessContact` table) behind one database `FeatureFlag` (`real_world_dispatch`, default off):

1. **`HelperPreference`** (1 row per user): private opt-in categories for free favors/lending and paid individual help, radius, rough rate guidance, monthly caps, current month count, pause switch, selling/lending defaults, minor/parent-link flag. Never publicly queryable.
2. **`Dispatch`** (1 row per real-world service or item transaction): `dispatch_kind` (`'service' | 'item'`), `origin_type`, `origin_user_id`, `external_mandate_ref`, `home_id`, `place_ref`, `route_mode` (`'favor' | 'individual_paid' | 'business_quote' | 'crew_day' | 'direct_rebook' | 'item_free' | 'item_borrow' | 'item_rent' | 'item_sale' | 'business_catalog' | 'fleet'`), `crew_day_group_id` (nullable), `parent_dispatch_id` (nullable—chains a pickup/delivery `service` to an `item` dispatch), `status`, `scope_packet` (JSONB), `accepted_fulfiller_type`, `accepted_fulfiller_id`, `terms_digest`, `price_cents`, `deposit_cents`, `payment_id`, `completion_proof` (JSONB), `access_grant_encrypted`, `access_expires_at`, `support_case_id`.
3. **`DispatchInvite`** (1 row per privately routed candidate or matched buyer/seller, typically 2–5 per dispatch): `dispatch_id`, `candidate_type` (`'person' | 'business' | 'fleet'`), `candidate_id`, `status` (`'sent' | 'declined' | 'quoted' | 'accepted' | 'released' | 'expired'`), `quote_cents`, `quote_scope_notes`, `proposed_window`, `responded_at`. Declines stay private to the candidate and audit logs—never returned to the requester.

---

## 8. Privacy, Safety & Legal Boundaries

### Who Sees What

| Information | Requester / Seller | Invited Candidate / Prospective Buyer (Before Accept) | Accepted Fulfiller / Paid Buyer (Active Window) | Neighbors / Public | External AI Agent (Stage 3) |
|---|---|---|---|---|---|
| Exact street address | Yes | **Never** (street/area only via `locationPrivacy`) | Yes, expires after job/pickup | **Never** | Only if requester explicitly scoped it |
| Access notes / gate PIN / lock token | Yes | **Never** | Yes, time-bound (`valid_from`..`valid_until`), encrypted | **Never** | **Never** |
| Helper opt-ins, price floors & decline history | Own settings only | **Never** | **Never** | **Never** | **Never** |
| Home Record specs | Full | Whitelisted job facts only (e.g., 2 stories, 1998) | Whitelisted facts + completion write-back | **Never** | Never raw Home Record; structured outcome only |
| Payment details | Stripe only | Never | Payout amount via Stripe Connect | Never | Mandate receipt & status only |

### Safety & Compliance Gates Before Launch
1. **Regulated Trade Guardrail:** Server-side classifier enforces `license_required = true` for construction, plumbing, electrical, roofing, HVAC, and tree felling—preventing unlicensed individuals from receiving regulated jobs.
2. **External AI Safety (Stage 3):** Prompt-injection firewall (all scope text, item descriptions, and media treated strictly as data), mandatory signed human spending/consent mandate before routing, zero unauthorized surveillance tasks (no photographing private property without owner consent), and instant per-partner kill switch.
3. **Legal Review Checklist (before paid individual help, paid goods, & Stage 3):**
   - Independent-helper terms & fee structure for casual individual help and peer rentals.
   - Minor/teen helper rules (parental approval, prohibited categories, state labor compliance).
   - Marketplace facilitator sales-tax obligations for paid goods and business catalog checkout.
   - 1099-K reporting thresholds via Stripe Connect Express.
   - Liability & certificate-of-insurance rules for bonded autonomous/hybrid fleets (`fleet` -> liable `business`).

---

## 9. Phased Build Plan Inside Stage 2

Each step is small, gated behind `real_world_dispatch`, and verified end to end on web, iOS, and Android:

1. **Step 2.0 — Prerequisites:** `business_claim` / `business_file` live; 1+ founder Crew Day settled on live invoices; **One Graph (4 shared pieces)** merged.
2. **Step 2.1 — Helper Opt-In, Free Favors & Tool Borrowing (Wave 1):** Ship `HelperPreference`, `Dispatch`, `DispatchInvite` for Pool A (`favor`, `item_free`, `item_borrow`—all `$0`). Proves quiet routing, private declines, monthly caps, and street circulation with zero payment friction.
3. **Step 2.2 — Private Business Quotes & 1-Tap Direct Rebook:** Wire Pool C (`business_quote`, `direct_rebook`) into Pantopus AI (*"What do you need?"*) + Home Record + Business File + unified Stripe escrow/capture + automatic Home Record write-back.
4. **Step 2.3 — Paid Individual Help:** Enable Pool B (`individual_paid`) on the same rail for non-regulated categories (pet care, tutoring, moving muscle, house-watch, errands, tech setup) with Stripe Connect Express onboarding and `Profile with Sources` updates.
5. **Step 2.4 — Software Crew Day Bundling:** Add `crew_day_group_id` route grouping, per-home confirmed quotes, weather reschedule flows, and 24-hour post-proof capture.
6. **Step 2.5 — "Snap & Forget" Agent Selling, Peer Rentals & Business Catalog Checkout (Wave 2):** Enable Pool D (`item_sale`, `item_rent`, `business_catalog`) behind Pantopus AI using photo comps, `AgentRule` price floors, One Graph capture/refunds, and optional chained runner pickup (`parent_dispatch_id`).
7. **Step 2.6 — Sunset Dead `open_gigs` & `marketplace` Feed UI:** Once Steps 2.1–2.5 are proven in production, remove the retired public gig-board and classifieds-feed screens while keeping historical records readable.
8. **Stage 3 — Open the Distribution Center:** Expose the authenticated MCP / A2A / UCP + AP2 inbound/outbound protocol for external AI agents, 3D spatial scopes, verified-neighbor 5-minute physical tasks, and bonded street RaaS fleets.
