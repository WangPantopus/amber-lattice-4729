# The business graph

November 11, 2026 · Status: written down. Since December 2, 2026 the business
file's steps 2 to 4 (find, claim, prove, the file) are being built from
[fast business onboarding](../fast-business-onboarding/README.md), the founder's
plan that supersedes this folder where the two differ.

Every part of Pantopus connects, and a business can do business wherever the
app has a place for it. This folder is the whole picture, so the build can
start the day the founder says go.

## Read in this order

| | What it answers |
| --- | --- |
| [01-architecture.md](01-architecture.md) | The map: the things, the lines between them, the four questions, the rules, the switches, the new data |
| [00-the-four-pieces.md](00-the-four-pieces.md) | Why four shared pieces, what exists today and what is missing |
| [02-shared-pieces-contract.md](02-shared-pieces-contract.md) | What the four pieces build: data, functions, routes, "done when" |
| [03-business-file-contract.md](03-business-file-contract.md) | What the business file's steps 2 to 6 build |
| [04-build-plan.md](04-build-plan.md) | One order for everything, who builds what, the checks, the traps |
| [05-session-briefs.md](05-session-briefs.md) | A ready-to-paste brief for each build session, and the note for the Plans session |
| [06-design.md](06-design.md) | The screens: which boards, what each shows. All fifteen are drawn, with pictures |
| [07-data-design.md](07-data-design.md) | The business data, measured: how every US business is fetched, stored, indexed, queried and refreshed; the matching test; what it costs; what to add next |
| [08-coverage-survey-waves-2-4.md](08-coverage-survey-waves-2-4.md) | Source-by-source US business coverage survey for Waves 2–4 (terms, size, tie keys, refresh, cost, Wave 0→1 national baseline, and founder decisions) |

Beside this folder:

- [Business Catalog v2](../business-catalog-v2/README.md): the December 20, 2026
  accuracy, coverage, and high-performance serving plan (freshness merge rules,
  Foursquare, `wrong_place` overrides, read-time OSM fallback, NAD validation,
  commercial permit pins, community submissions, website JSON-LD verification,
  worker pools, caching, and HA).
- [The business file plan](../business-catalog-claim-plan-2026-11-11.md): the
  sources, the rules and the six steps. Step 1 is live.
- [Plans with businesses](https://github.com/WangPantopus/skinny-pantopus/pull/3964):
  its own proposal, design, contract and build plan, in an open PR.

## How it came about

- November 11: the founder asked for a business catalog and claim flow that is
  the best in the world. The business file plan was written, and step 1 was
  built and went live the same day.
- November 11, evening: pointing at the Plans PR, the founder said the app
  should connect as one graph and businesses should do business wherever they
  can, and asked how far that is. The four shared pieces were proposed.
- The founder approved them, and said: no building yet; all the designs, the
  architecture and the plans first, so it can be done at once when ready.

## What is decided and what is not

- **Said by the founder:** the four pieces; the one new table for the customer
  record; no build until the founder says go; step 1 of the business file.
- **Taken as the plan answers them, not confirmed one by one:** a customer
  first met through an invoice or booking is the business's own in Plans; the
  statement covers every feature from its first day.
- **Open:** the shared contract's calls S1 to S9; the business file contract's
  calls B1 to B9, among them the second new table, `PublicBusinessRecord`.
- **Not done:** the founder's look at fourteen of the fifteen boards (all are
  drawn; the sample, K2, is approved); the lawyer's and accountant's reads; the
  by-hand test with crews; any build.

The founder's steps are in [NEXT_STEPS](../../../NEXT_STEPS.md), "The business
graph".

## The promises the build must keep

1. With every new switch off, the app is exactly today's app.
2. A person's name, address and home stay private. A business's staff see a
   first name and what was bought.
3. A business never pays twice for a customer it already had, and can see why
   it paid for each one.
4. Every public fact about a business shows its source and its date.
5. Nobody pays to be seen.
