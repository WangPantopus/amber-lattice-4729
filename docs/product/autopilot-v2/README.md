# Pantopus · One less thing to remember

**Design review 3 · Decision requested before implementation.** Would someone give us a second real responsibility after the first one works? Test that before building a marketplace of agents.

> “I thought it was my turn. You thought it was mine. Now we both know.”

Start with the person who checks the schedule, texts someone else and still has to remember to follow up. They may live with a partner, rent, or run things alone. One verified local change can get them in the door. The reason to return is knowing who took responsibility, whether a reminder exists and what happens if nobody answers. When plans change, preserve as much of the original plan as possible.

## Make the decision in ten minutes

1. Open the [interactive month](./04-prototype-v2.1.4.html) locally in a browser. The filename stays stable for previous links. Start on Jan 1 in Participant Mode. Try the ordinary route or an unsupported building before trying the holiday. Decline app alerts. Find another way to get a reminder.
2. Share the sample link. Switch to Sam, accept without adding an email and inspect Maya’s receipt. Repeat with verified email, silence and a handback. Advance to 6 PM. Who is responsible and who gets a reminder? Mark done and try a different task on Jan 5.
3. Compare Jan 3’s in-app week with the “Save Saturday without a café” start and Jan 8’s merchant scenario. Try a café decline, a held table and availability only. Check who was told. Jump to Jan 26 and 31. Can a scheduled job, an invoice or a booking earn credit by itself?
4. Open the [monthly calculator](./05-unit-economics-calculator.html). Start with no sales, then choose Careful and remove the seven businesses. Enter time spent helping people. Decide how much evidence would justify another build.

Both examples work offline with fictional data. Reload clears choices. Moving forward crosses deadlines. Going back inspects the current scenario, not a reconstruction of past state. Later diary entries illustrate established accounts and require separate permissions. Neither file contacts anyone or collects responses.

## What to approve first

| Decision | Proposed choice | Evidence that could change it |
|---|---|---|
| First promise | Test a local change, a handoff and saving a weekend with comparable audiences. | Organizers rescue outings repeatedly while households prefer their existing alerts. Lead with Plans. |
| First release | One real responsibility, one reliable destination, one private handoff and a clear finish. Include solo and manual entry. | If the useful part ends at lookup, leave it as a free utility. |
| Return | Offer the next thing after a real success. Add Your week inside Today only when several responsibilities compete. | A new notification is justified only if it improves resolution without adding follow-up work. |
| Later | Rescue plans without merchant inventory, then add proven local supply, service recovery, and eventually bounded action. | A provider must demonstrate fulfillment, recovery and positive unit economics before automation. |
| Investment | Free pilot. No new tab, wholesale redesign, broad access, paid placement or automatic spending. | Review retention, recipient burden and support cost at weeks four and eight. |

Read the [experience and full vision](./01-behavior-and-quietness-spec.md), [interaction and server contracts](./02-technical-contract.md), [economics](./03-unit-economics-and-pricing.md) and [pilot and decision rules](./06-first-five-households.md) together. The pilot defines what counts as success. The contract defines what can be claimed.

## Database scope

[PR #6969](https://github.com/WangPantopus/amber-lattice-4729/pull/6969) introduced the [original migration](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql). [PR #6982](https://github.com/WangPantopus/amber-lattice-4729/pull/6982) removed the design files and added an [undo migration](../../../supabase/migrations/20261224040100_autopilot_v2_foundation_undo.sql). Both migration files remain in history.

This draft brings back the seven revised design files and the [restore migration](../../../supabase/migrations/20261224053000_autopilot_v2_foundation_restore.sql). Its SQL is identical to the original. If merged and deployed, it recreates the six server-only tables, functions, trigger, related columns and constraints, and four disabled feature flags. It contains no app or backend implementation.

**Keep all four feature switches off** until the permissions, delivery and financial checks in the [technical contract](./02-technical-contract.md#6-before-activating-the-restored-foundation) are implemented and verified. Future schema changes need their own additive migration.
