# Pantopus · A day that takes less work

**The foundation (#6981), merged on December 25, 2026.** What has been built since is in the contracts [10](./10-first-part-contract.md) to [16](./16-home-while-away-contract.md): switched off, and using none of the six tables below yet. Open the [interactive walkthrough](./04-prototype-v2.1.4.html) and press **Next** without accepting anything. Would you miss Pantopus tomorrow? Would you trust it with the same job next week, or a different one?

> On an ordinary Tuesday I can get my coffee, find lunch between meetings, make a plan with friends and get home in time for dinner. I can see what’s already taken care of. When I travel, my plans come with me and my home stays covered.

The strongest promise is continuity. Let someone bring one thing they want — **“What would make today better?”** — do the legwork without another prompt, and carry the result into the next place it matters. A calendar knows when lunch fits. A local listing knows where to eat. Pantopus connects personal intelligence, local businesses, trusted relationships, household coordination, and real-world execution. Sometimes it simply protects the break.

## First-minute experience & North Star metric

- **Minute one (zero prerequisites):** No calendar sync, home verification, friend invite, or Autopilot setup required. Start with **“What would make today better?”** (*Lunch nearby · Something to do · Get something done · See friends*, or in their own words). Deliver one specific, actionable local result. After it has gone well a few times, ask whether to do it regularly. The same question is the one Ask bar on Today.
- **Primary product metric:** **Useful days per person per week** (including useful outcomes that happen without opening the app), measured alongside handled responsibilities, voluntary repeat delegation, cross-category trust, reduced manual checking, and interruption/error counts.

## Vertical build sequence (real product in every PR)

Every implementation PR ships complete backend + iOS + Android + Web UI + permissions + real-app verification behind off-by-default feature flags, so we test the real product inside Pantopus from PR-2 onward rather than testing with paper prototypes alone.

| PR | What gets built (end-to-end across iOS, Android & Web) | What you can experience immediately |
|---|---|---|
| **#6981** *(this PR)* | Hardened 6-table foundation SQL, compatibility requirements (`hub.js`), pre-submit veto alignment (`orders.js` / `orderPayments.js`), unified notification policy (`orderEvents.js`), contracts, and prototypes | Approve the complete product direction and clean foundation schema |
| **PR-2** | Everyday discovery (**“What would make today better?”**), `Today` integration, editable preferences, `hub.js` projection check, and one persistent watch across iOS, Android, and Web | Pantopus proactively finds something useful wherever you are |
| **PR-3** | Real local commerce using existing storefronts, pickup slots, ordering (`pay_at_pickup`, existing card/gift-card tenders), receipts, and unified notification folding | Find lunch, reorder coffee, or reserve an available service with real local businesses |
| **PR-4** | Household coordination, shared shopping, `Your week` review (reversible batch + version-safe Undo), and private **“Who’s got it?”** handoffs | Pantopus organizes shared responsibilities without duplicate work |
| **PR-5** | Friends, golf, restaurants, cards, weather recovery (`Save Saturday`), and zero-pitch `/m/reply/[token]` merchant inquiries | Pantopus coordinates meaningful activities with other people |
| **PR-6** | Forwarding inbox (`u-<token>@in.pantopus.com`), personal documents, `Ahead & Away` travel continuity, and home coverage | Pantopus maintains continuity across destinations |
| **PR-7** | Practice Mode, standing permissions, **pre-submit** veto windows, and bounded financial execution (`autopilot_spend_mandate`) | Pantopus independently handles proven routines after independent verification |

## Review the prototypes in ten minutes

1. **First visit.** Try **Try as a visitor** in the [interactive walkthrough](./04-prototype-v2.1.4.html). Pick an intent, change 45 minutes to 15, or toggle participating businesses off. A newcomer gets a feasible local option before connecting anything.
2. **Tuesday, March 2.** Start at 6:30 AM. Test the **pre-submit veto window** (notice at 7:00, skip/cancel before submission at 7:25, submitted to Mill Café at 7:30 only if untouched; the walkthrough closes at 7:25, but the agreed rule lets a late skip work until the café accepts), try a high price or missing notice, test a garage slot that disappears, inspect lunch, remove Marcus during invitation review, combine errands, protect the evening, preview the card, and jump to Denver and back.
3. **March replay.** Compare one standing routine across 31 days under delegation, practice, pause, and a provider timeout, then toggle **Include household life**.
4. **January scenarios.** Run Participant Mode on Jan 1 (unsupported building, denied alerts, Sam accepting without email vs. verified email, 6 PM handback), Jan 3 weekly review, Jan 8 café/no-café rescue, Jan 26 service verification, and Jan 31 recap.
5. **[Monthly calculator](./05-unit-economics-calculator.html).** Stress-test Everyday, Recovery, Pilot, and Careful (with and without business subscriptions and support time).

**The screens to build are in [08](./08-ui-sketches-all-devices.html)** (iPhone, iPhone Duo, iPad, Android and web, with a phone to tap through), and [the screens and their rules](./07-ui-design-spec.md) explains them. [The build plan for the first part](./09-build-plan-first-part.md) says what to build first, and how. The interactive walkthrough above shows behavior over time. It was made earlier, so its screens and labels are out of date. Then review the [experience specification](./01-behavior-and-quietness-spec.md), [interaction and server contracts](./02-technical-contract.md), [economics](./03-unit-economics-and-pricing.md), and [measurement & rollout guide](./06-first-five-households.md) together.

## Database scope

[PR #6969](https://github.com/WangPantopus/amber-lattice-4729/pull/6969) introduced the [original migration](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql), and [PR #6982](https://github.com/WangPantopus/amber-lattice-4729/pull/6982) reverted it with an [undo migration](../../../supabase/migrations/20261224040100_autopilot_v2_foundation_undo.sql). Both remain unchanged in history.

#6981 adds the hardened [foundation restore migration](../../../supabase/migrations/20261225191842_autopilot_v2_foundation_restore.sql), incorporating all review fixes before merge: explicit `false` opt-in defaults for weekly plan/email, `currency` on mandates and attempts, midnight unresolved-exposure carryover in `reserve_mandate_spend`, pause/Wallet revalidation before replays, single-dispatch claim fencing (`claim_attempt_dispatch`), strict terminal-proof `release_mandate_spend`, unsettled-attempt delete and frozen-terms triggers, explicit SMS/email consent evidence on `MerchantInquiry`, and handoff/place-context columns across the 6 founder-approved tables.

**All four feature flags default off** (`autopilot_week_plan`, `autopilot_keys`, `autopilot_merchant_inquiry`, `autopilot_spend_mandate`). Keep `autopilot_spend_mandate` disabled until PR-7's independent financial verification passes. Future tables, if genuinely needed by a later PR, require explicit founder approval.
