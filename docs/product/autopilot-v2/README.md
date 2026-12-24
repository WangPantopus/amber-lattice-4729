# Pantopus · A day that takes less work

**Founder review 4 · Product proposal.** Open the [interactive walkthrough](./04-prototype-v2.1.4.html) and press **Next** without accepting anything. Would you miss Pantopus tomorrow? Would you trust it with the same job next week, or a different one?

> On an ordinary Tuesday I can get my coffee, find lunch between meetings, make a plan with friends and get home in time for dinner. I can see what’s already taken care of. When I travel, my plans come with me and my home stays covered.

The strongest promise is continuity. Let someone bring one thing they want, do the legwork without another prompt, and carry the result into the next place it matters. A calendar knows when lunch fits. A local listing knows where to eat. Pantopus should find the meal that fits today, respect the budget, recheck the kitchen and own the follow-up if the order falls through. Sometimes it should simply protect the break.

## Review it in ten minutes

1. **First visit.** Try as a visitor. Change 45 minutes to 15, or remove participating businesses. A newcomer should get a feasible option before connecting anything. Return to Maya. The established account has permissions a visitor has never granted.
2. **Tuesday, March 2.** Start at 6:30. Try the morning untouched, cancel before prep on a second run, then restart with a high price or missing notice. Try a garage slot that disappears, inspect the optional Pulse reply, review lunch, remove Marcus during invitation review, combine errands, keep the evening free and preview the physical card. Change My Ideal Life and see what disappears. Skip ahead to Denver and back.
3. **March replay.** Compare one standing routine across 31 days under delegation, practice, pause and a provider timeout. Check the number of notices, verified outcomes and charges. Choose **Include household life** and inspect March 2 and 16. A high number of useful days from one habit says little about demand for the rest of the product.
4. **January scenarios.** Keep the full household stress test. Start Jan 1 in Participant Mode, try an unsupported building, a private task, denied alerts and a link reply with no channel. Check both sides at 6 PM. Compare Jan 3’s week, Jan 5’s second task, Jan 8’s café and no-café paths, Jan 26’s service evidence and Jan 31’s recap.
5. **[Monthly calculator](./05-unit-economics-calculator.html).** Price the March routine, then the recovery. Compare Pilot and Careful with zero paying businesses. Include founder time.

Download the HTML files together and open locally. Both work offline. All data, permissions, provider messages and outcomes are fictional. Playback controls sit outside the phone. The Tuesday, March replay and January clocks are independent. Advancing crosses deadlines. Restart day resets Tuesday, January has its own reset, and reload clears everything. No live orders, user research, location collection or sends.

## What to build first if approved

| Question | Recommendation | Evidence that changes the decision |
|---|---|---|
| What attracts someone today? | Test “I’ve got 30 minutes here,” an ordinary repeat responsibility, a sourced local change and keeping friends together. Let the entry link open the answer. | Compare real useful outcomes per starter and time to value within eligible audiences. Retain the best entry for each audience if they differ. |
| What should work end to end? | One dependable local routine in one area, plus a solo option anywhere. First show a fitting choice. Let the person save when to check again. Recheck and report the result. Try one willing business with explicit confirmation and a manual fallback alongside the household pilot. | If no one returns for the routine, improve fit or change the job. If reliable fulfillment is missing, narrow the offer to a verified handoff. |
| Why keep it? | Tomorrow’s useful result with less chasing. Make repeats and genuinely different responsibilities equally visible. Private handoffs, weather recovery and a weekly review reuse those same decisions. | Check week four and eight reliance, missed promises, interruptions, support and recipient effort before adding categories. |
| Where does this lead? | Today, Around you, Autopilot, My People, local commerce and Ahead & Away cooperate across home, regular places, temporary visits and travel. Keep the current navigation. | Introduce an authority or data source only when a demonstrated need warrants it. No automatic spending in the first release. |

Read the [experience specification](./01-behavior-and-quietness-spec.md) for the normal day and the difficult month, [contracts](./02-technical-contract.md) for what can safely run, [economics](./03-unit-economics-and-pricing.md) for the cost of reliable execution, and [pilot](./06-first-five-households.md) for the decision criteria. **This draft seeks a decision on the product and experiments.** Building, enabling flags and conducting live tests are separate steps.


## Database scope

[PR #6969](https://github.com/WangPantopus/amber-lattice-4729/pull/6969) introduced the [original migration](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql). [PR #6982](https://github.com/WangPantopus/amber-lattice-4729/pull/6982) removed the design files and added an [undo migration](../../../supabase/migrations/20261224040100_autopilot_v2_foundation_undo.sql). Both migration files remain in history.

This draft brings back the seven revised design files and the [restore migration](../../../supabase/migrations/20261224053000_autopilot_v2_foundation_restore.sql). Its SQL is identical to the original. If merged and deployed, it recreates the six server-only tables, functions, trigger, related columns and constraints, and four disabled feature flags. It contains no app or backend implementation.

**Keep all four feature switches off** until the permissions, delivery and financial checks in the [technical contract](./02-technical-contract.md#6-before-activating-the-restored-foundation) are implemented and verified. Future schema changes need their own additive migration.
