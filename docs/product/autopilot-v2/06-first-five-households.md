# How to measure and roll out Pantopus Autopilot

**Primary metric — Useful days per person per week** (including outcomes that succeed without opening the app). Alongside it, measure handled responsibilities, voluntary repeat delegation, breadth across life categories, reduction in manual checking and coordination, and interruptions/mistakes/unwanted actions.

A person who opens Pantopus twice a week but relies on it every day can be one of our strongest users.

## Build-first validation inside Pantopus

Build each vertical slice (PR-2 through PR-7 in [02-technical-contract.md](./02-technical-contract.md)) behind off-by-default feature flags so we evaluate **real, working iOS, Android, and Web experiences** rather than paper prototypes alone. Use the [offline prototype](./04-prototype-v2.1.4.html) in parallel for quick copy/comprehension checks without slowing down flag-gated engineering.

### Rapid comprehension checks (optional parallel check)

Recruit ten conversations about the last real incident. Include the person who usually follows up, someone they ask, a renter, someone living alone and a frequent organizer. Ask both sides separately. “What slipped? Who remembered? What did you have to check again? How did you know it was done?” Compare with a city alert, a calendar and an ordinary text. Avoid asking whether they like AI.

Run the [offline prototype](./04-prototype-v2.1.4.html) in January scenarios → Participant Mode. Start silently, then offer help and mark where it was needed. Rotate the starting case. No actual names, addresses, documents or payment details. Record whether they can explain the result, correct it and leave. A click in this exercise is usability evidence only.

| Start | Give the person a goal | Look for a failure |
|---|---|---|
| Normal or changed week | “Find out whether anything changes and make sure you remember.” | They mistake a route for an address match, a draft for an alert or a one-off for a recurring promise. |
| Building outside coverage | “Your building has its own schedule. You also have a return due.” | They see a dead end, enter unnecessary personal data or assume city service. |
| Denied permission, failed verification, existing job | “Use another way to be reminded.” | Duplicate reminders, lost state or an unexplained account requirement. |
| Shared link | “Ask for help. Now take the other phone.” Try Yes without email, verified email, decline, withdrawal, silence and a late response. | Either person misidentifies owner, next alert, proof of completion or exposed data. |
| After the first job | “You’re finished.” Stop talking. | They feel obliged to add more. Never count the researcher’s suggested second task. |
| Rain on the outing | “Keep the group together.” Run without a café, then with held seats and an availability check. | Booking sends an unexpected message, anyone thinks a draft was delivered, or the group gets two updates. |

**Decision after ten.** Fix any hidden send, exposure or misunderstood ownership before progressing. If people can’t describe a real recent coordination problem, change the entry promise before building recurring automation. Keep a count of unaided versus coached completions and the benefit compared with their current method.

## Test the ordinary day before the emergency

Run the Everyday life walkthrough twice. Start with an unfamiliar place and fifteen free minutes. Then use an established account without asking the participant to approve anything. Ask where they would have wanted to be interrupted. Change the goal from golf to family time, remove route access, raise the total, try the visitor path without merchants and check the trip from another zone. Switch to March replay. Let the participant predict how many orders and notices happened before showing the totals. Then include household life and ask which benefits would remain if the coffee rule stopped.

| Hypothesis | Observation that supports it | Reason to change course |
|---|---|---|
| Immediate help earns attention | A newcomer finds something they could actually do within a minute, without signing up, then chooses to save a useful constraint. | They have to explain their life first, see a generic feed, or cannot tell what is actually open. |
| A normal day earns repetition | Someone chooses a next check and a later outcome happens with fewer manual steps than their usual routine. | Only a holiday, storm, discount or researcher reminder brings them back. |
| Discovery adds value | A time-fitting outing or meal leads to a reported visit, even in a place with few partners. | Saves rise while visits and relief stay flat. Time or accessibility estimates fail. |
| Trust survives silence | Both adults can explain what happens without a tap, locate a receipt and stop a future run. | They think practice spends money, a confirmed charge means collected, a guest saw a draft or a trip exposed the home. |

**Test actual local supply early, if separately authorized.** During the five-household test, invite one willing café, range or service provider in one area to run a transparent, staff-assisted inquiry. Use the business’s existing checkout and the customer’s affirmative approval. No autonomous spending. Run one fulfilled pickup, a refusal, a changed price and a no-response drill with consent. Verify what the customer received and what the provider had to do. Track staff minutes, response time, expiry, lost orders and returns for the same job. Separate rehearsals from genuine demand. Expand only if the provider wants another week and the people involved understand every commitment. Keep the manual or free route open in parallel.

**Compare the attention cost.** In the diary study, show in-app only versus an opted-in brief with the same useful decisions. Never withhold a promised reminder or cancellation right. Record optional interruptions, required notices, service messages, opens, unnecessary follow-ups and days a person wished for less contact. A daily purchase requiring daily interruption may be worse than the existing routine. Offer practice, fewer days or an ordinary review. Pause the candidate if recipients feel pressured or mistakes increase.


## Compare first-minute paths (“What would make today better?”)

| Invitation | Value shown immediately | Outcome to verify |
|---|---|---|
| “Find something great nearby” / “I have 30 minutes here.” | A fitting option from a chosen area and time alone (no calendar, home, or setup required). | A reported outing or fulfilled pickup before the return deadline, then voluntary “Keep an eye out.” |
| “Get lunch before my next commitment” / “Have my usual ready.” | A known place with real storefront availability/pickup slot or manual fallback. | A verified first collection and a voluntary repeat on another day. |
| “Did anything change this week?” | A sourced exception or an honest ordinary week with correction. | The person resolves a real deadline. |
| “Who’s got it?” / “Take care of an errand.” | Enter one responsibility and pass it on without chasing an install. | A response, a clear owner and eventually a reported outcome. |
| “Plan something with friends” / “Keep Saturday together.” | A weather-aware fallback and exact message preview with or without a participating café. | The organizer makes a genuine change and reports what happened. |

Recruit from comparable sources and periods. Rotate messages within the same eligible audience where possible. Keep direct guest links and existing app users separate. Record source, season, holiday versus ordinary week, eligibility, coverage, audience and group size. Show both all arrivals and eligible starts. Don’t compare a high-intent holiday search with an unrelated social impression as if randomized. If a path is rehearsed manually, label it and record labor. Make no claim of a live integration.

The acquisition comparison is **people with a verified first outcome and a second verified outcome on another day by day 14, from a chosen repeat or different responsibility per 100 eligible starters**. This includes people who decline signup, lack coverage or stop after the first answer. Define an eligible start before exposure as a unique non-staff visitor beginning a supported-language trial during the intake period. Use consented, short-lived first-party attribution only. If linkage is unavailable, report observable conversions and unknowns separately. Never join by address or silently fingerprint. Report raw counts per path. Insufficient comparable traffic means no winner yet.

## Five households, then 30–50

1. **Prove the route first.** After a separately approved build, run one complete hosted journey on physical devices with a different recipient. Include fresh install, denied notifications, app killed, cold-open link, lost response, revoked access, quiet hours, time change, duplicate tap and a second adult acting concurrently. Verify delivery evidence and both accounts after relaunch. No real contact without consent.
2. **Two real weeks.** Enroll five households including at least three two-adult households, a renter and someone living alone. Include an ordinary week and a manual or unsupported case. Let each choose real work. Preserve their usual safety net. No founder rescue disguised as product success. Interview acceptors, decliners and people who leave.
3. **Stop conditions.** Pause the affected route on a wrong date, wrong recipient, undisclosed exposure, duplicate action, false completion, missed promised reminder or unwanted send. Contain, explain, correct, reverify with both views and repeat the affected pilot window. Track unknown delivery separately and investigate before expanding. Never suppress an incident by dropping the household.
4. **Expansion decision.** Require two clean weeks, both sides accurately explaining ownership, and at least three of five households voluntarily returning for a verified repeat or a different resolved responsibility on another day. This is a proposed learning threshold. If people need repeated coaching or the recipient inherits more work, repair the flow first. If the repeat signal is absent, test the organizer path before more infrastructure.
5. **Mature cohort.** Follow 30–50 enrolled households for eight weeks without coaching. Count a solo person once and both adults together once. Freeze cohort membership at first saved real responsibility. Keep opt-outs in the starting denominator in aggregate where permitted. Show missing data and the number with a full observation window. Separate cohorts acquired through a planner, a shared link and a lookup.

## Read the results

**Primary measure of everyday reliance.** Count distinct useful household days per enrolled household per seven-day period. A useful day requires at least one genuine resolved occurrence with qualifying evidence. Multiple adults and activities still count once per date. Include zeroes and show the distribution for 0, 1, 2–3 and 4–7 days. Report the share with two or more useful days. Break out one repeated routine, different jobs and different places only with consent. Report both repeat and breadth when the same household shows both, counting it once in the total.

For each useful day, distinguish no observed app open, an app visit, and unknown session evidence. Separately distinguish a new person-initiated request from an existing watch or routine. A person who taps a prepared decision has opened the app without starting a new request. A café scan may prove collection with zero opens. A silent week with no outcome counts zero. Missing telemetry stays unknown. Never use a location trail to infer a visit. Link corrections to the original occurrence date and restate the aggregate if evidence changes.

| Measure | Count and denominator |
|---|---|
| Reach | Entry → answer → correction or manual route → account verification → viable reminder → response. Report abandonment and time to first value at each step. |
| Activation by day 7 | Unique starters with a genuine resolved occurrence / eligible starters old enough. Report first due dates beyond the window separately. |
| Repeat by day 14 | Report the acquisition measure above and repeat among activated users. Split different voluntary jobs, subsequent recurrences and research prompts. |
| Retention | Enrolled households with a qualifying outcome in days 22–28, days 50–56, and both. Report each numerator and mature denominator, plus a common eight-week cohort comparison. |
| Relief | Additional texts, manual checks, recipient burden, time spent, corrections, false alerts, missed commitments, mute and unsubscribe rates, founder minutes and cost per outcome. |
| Guest value | Of links actually opened, how many get a useful answer without help? Separately count voluntary new tasks created by recipients. An invitation alone is no success. |

Day 1 starts at entry for acquisition and enrollment for household retention. Use the cohort’s starting local timezone throughout. Count each occurrence once using a stable ID. A reply can resolve an ownership question while the chore remains open. Don’t double-count the answer and the chore. A recurring delivered alert, app open, review click, approval, draft, booking or automatic reschedule alone earns no outcome. Require an explicit report or evidence appropriate to the job. A user-confirmed change may resolve a scheduling decision without implying attendance. Report errors and later corrections.

Collect only minimal event categories, coarse cohort, phase, timestamps, channel, result codes and pseudonymous occurrence links under a reviewed retention policy. No raw task text, addresses, message bodies, guest emails or tokens in analytics. For eight-week analysis, prefer aggregate cohort counts over extending operational retention.

**Proposed decision at week eight.** At least 40% of mature households resolving something in week eight merits another bounded test if repeat work, guest experience and support cost also hold up. At 12 of 30 the approximate 95% Wilson interval is 25%–58%. Recruitment bias remains. Show counts and the households active in both weeks. Avoid a pricing or global rollout decision from this alone.

If people rely on city alerts and texts, keep lookup free. If outings generate more voluntary repeat use, move Plans forward. If both fail, revisit the problem. Use the early assisted trial to identify supply failures separately from demand. Before scaling café offers, demonstrate real availability, expiry, refusal and repeat willingness with several independent venues. Complete a comparable Crew Day by hand before promising discounts.

**Daily-driver decision.** The 40% gate above tests whether to keep investigating. To expand from one useful tool to additional daily routines, look for at least 30% of the same mature cohort with two or more useful days in **both** weeks four and eight, no unresolved critical incident, and fewer manual checks for both initiator and recipient versus their previous routine. These are proposed thresholds. If use is durable but weekly, keep the weekly product. If one habit dominates, improve that habit before adding categories. If a new city falls short, distinguish missing inventory from poor matching before expanding. Compare [cost per useful day](./03-unit-economics-and-pricing.md), repeat fulfillment and interruptions alongside retention.

**Closing question** — “What did you still have to remember after Pantopus said it would help?”
