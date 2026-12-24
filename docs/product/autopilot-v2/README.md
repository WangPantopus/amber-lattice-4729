# Pantopus Autopilot v2.1.4

**Status:** PR-1 foundation (product specification, frozen 6-table SQL DDL, unit economics model, and participant-ready interactive prototype). Runtime endpoints and app surfaces are behind four off-by-default `FeatureFlag` rows and ship in PR-2 through PR-8.

## Documents in this folder

| File | Purpose |
|---|---|
| [01-behavior-and-quietness-spec.md](./01-behavior-and-quietness-spec.md) | Master v2.1.4 behavioral specification: core promise, 7 Independent Truth Answers, 3-Way Payment Verification, permission/pause/spending boundaries, Quietness Contract, and the 4 Green-Light Usability Scenes. |
| [02-technical-contract.md](./02-technical-contract.md) | Frozen SQL DDL (matching [`20261224000000_autopilot_v2_foundation.sql`](../../../supabase/migrations/20261224000000_autopilot_v2_foundation.sql)), Unified Quietness Arbitrator, Phase 1–2 REST API & public Merchant Reply (`/m/reply/:token`) wire contracts, and the PR-1 → PR-8 sequence. |
| [03-unit-economics-and-pricing.md](./03-unit-economics-and-pricing.md) | AI (Claude Sonnet 5.5 vs. Haiku 5.5), Twilio 10DLC SMS, Postmark Pro Inbound, Lob, and Stripe unit economics, `<$25` small-ticket guardrail, consumer & Business Twin pricing, and break-even footprints. |
| [04-prototype-v2.1.4.html](./04-prototype-v2.1.4.html) | Standalone stateful 31-day & 4-scene interactive HTML prototype with clean Participant Mode and Facilitator View (open locally in any browser). |
| [05-unit-economics-calculator.html](./05-unit-economics-calculator.html) | Standalone interactive break-even and margin stress-test calculator (open locally in any browser). |

## Wave 1 ship order

1. **Household Service Recovery** — weather moves, gate access vs. private busy block, and Crew Days / Dispatch.
2. **Save Saturday** — rain backup, zero-pitch merchant reply (`Guaranteed Hold` or `Availability-Only` re-check), named guest retry (`Retry Jordan` / `Contact Jordan`), `I handled this`, and zero inferred attendance.
3. **Household Delegation & Undo** — version-safe per-item Undo that preserves another resident's completed work, minimal-disclosure bins asks, and sticky 6:00 PM fallback.
4. **Quiet Afternoon (`I have some time`) + `Your Week, Handled`** — works with or without a linked home; `Keep it open` silence lock; explicit `Nothing booked or charged`.
5. **Deferred until Wallet pre-funding + core trust are proven** — automated small-ticket coffee orders (`<$25`) and Phase 4 reverse-demand matching.

## Feature flags (all `false` by default in PR-1)

- `autopilot_week_plan`
- `autopilot_keys`
- `autopilot_merchant_inquiry`
- `autopilot_spend_mandate`
