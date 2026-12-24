# Contracts for daily routines, shared plans and delegated action

**Proposal for review.** The [restore migration](../../../supabase/migrations/20261224053000_autopilot_v2_foundation_restore.sql) reapplies the [original migration](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql) after the [undo migration](../../../supabase/migrations/20261224040100_autopilot_v2_foundation_undo.sql) from #6982. The three versions must run in order. Only the last file is added by this draft. The restored SQL matches the second design commit of #6969 and retains its original defaults. This draft implements no application behavior. Section 6 lists the gaps to address before activation.

## 1. Sequence and reuse

| Release decision | Minimum visible result | Dependency and hold point |
|---|---|---|
| A · Validate | [Prototype and interviews](./06-first-five-households.md), including a visitor, a normal commute and the competing organizer start. | No schema or live sends. Decide whether to build B. |
| B · One responsibility | Manual area or verified source → fitting choice → save one recurring check → revalidate → receipt, Stop and completion. Works solo and without GPS. | Prove durable occurrence identity, scheduled channel, idempotent retries and failure recovery **before** claiming a reminder. No merchant or model dependency. |
| B2 · Local proof alongside B | One consenting business and a reviewed inquiry, live reply or manual fallback, then collection or recovery. | Run as a disclosed pilot with existing checkout. No automatic dispatch or new spend authority. |
| C · One handoff | One low-risk shared occurrence, reply, backup, withdrawal and finish across two devices. | Require a versioned owner, expiring reply grant and per-route evidence first. No production cohort until B and C pass hosted checks. |
| D · Earn the return | Same routine on another day or a second responsibility, useful weekly review, privacy controls and reversible batch. | Use the same occurrence and delivery contracts. Add an optional channel only after observed demand. |
| E · Save a plan | Weather watch and private guest draft, preview, per-recipient delivery and recovery. | Manual busy intervals work before Calendar access. No provider needed. Advance E earlier if it wins the acquisition test. |
| F · Local fulfillment | Merchant recheck, service recovery, Crew Days and later business tools. | Real supply and recovery trial. Move to provider transactions only after consent, capacity and cancellation are proven. |
| G · Broader delegation | Personal sources, occasions, shopping, travel, practice, bounded rules and eventually paid commitments. | Separate policy, founder and financial reviews. No deployment coupling to A–F. |

Inventory current task, reminder, plan, notification, account and receipt storage alongside the six foundation tables before proposing any extensions. Persistent concepts below are logical requirements, not a request for parallel data stores. If a safe personal reminder without a linked home cannot be represented, request a minimal reviewed extension for B. Never create a dummy home. Do not ship an ask that depends on a future delivery implementation.

- [Needs you](../../../backend/services/ai/needsYou.js) filters for `origin='nudge'`. Represent the week as a nudge of kind `week_plan` for compatibility. Don’t also emit a separate week request. If using a future origin, change the reader and de-duplicate in the same release.
- The [nudge engine](../../../backend/services/ai/nudges/engine.js) and [action cards](../../../backend/services/ai/actionCards.js) need a stable server action ID even for background cards with no session scope. Require the same transactional task receipt across old conversation and new batch callers before enabling writes. A null request ID is a release blocker.
- Reuse [rules](../../../backend/services/ai/rules.js) for established household days and [briefs](../../../backend/services/ai/nudges/brief.js) for presentation. A place lookup never changes a household setting. No new recurring rule from a background proposal alone.
- Keep [privacy and memory](../../../backend/services/ai/memory.js), [Mail holds](../../../backend/services/mailVacation.js), [Crew Days](../../../backend/services/dispatch/crewDays.js) and [plan chip-in](../../../backend/services/plans/planChipIn.js) boundaries. Chip-in records do not prove separate legal or processor liability.
- Gate the pilot and weekly surfaces by audience and capability. The restored flags `autopilot_week_plan`, `autopilot_keys`, `autopilot_merchant_inquiry` and `autopilot_spend_mandate` default off. An enabled surface grants no private access. Turning it off blocks new proposals while preserving Stop, receipts and recovery for existing commitments.

## 2. Shared invariants

**Actors and objects.** A wish may span many occurrences. One occurrence represents one job on one date. A changed due time increments its version. A later recurrence gets a new ID. An attempt represents a particular external action. Each recipient and channel gets its own delivery record. A status report has a source, timestamp and correction history. Keep responsible party, notification owner, identity of the respondent and completion evidence separate.

Personal endpoints below use `/api/ai`, existing authentication, current membership, role, identity context and feature checks. Public endpoints use `/api/public`, separate rate limits, narrow projections and no implicit membership. Recheck authorization on every mutation and worker run. The server derives owner and immutable target from stored state. No client-supplied user, address book, price or model output can substitute.

**Writes.** Require a stable `client_request_id` and `expected_version` for existing objects. Scope the idempotency receipt to actor or grant, operation and canonical payload. Same key and intent returns the original receipt after access checks. Reuse with a changed payload returns `409 KEY_CONFLICT`. A different key on a stale version returns `409 STALE` with the current authorized projection. Expired grant or cutoff returns `410 CLOSED`. Validate inputs before mutation. Lock the occurrence, compare state, commit the change, dedupe key and durable dispatch intent together. Never keep a transaction open across provider calls. Unknown external results enter reconciliation, not blind retry.

**Time.** Persist instants in UTC with the source IANA zone, local date, recurrence and selected wall time. The job’s zone controls pickup and guest cutoff, the venue’s controls offers, the user’s selected zone controls weekly review and quiet hours, and the mandate’s fixed zone controls calendar caps. Show both zones when traveling. Resolve missing local times at the next valid time only if still timely. Use a single recorded offset on repeated times. Confirm a materially moved reminder. If now ≥ the cutoff, reject stale actions even on a previously open screen. Recompute after source or timezone changes. A new forecast never silently moves a plan.

**Private inputs.** Treat document text, merchant offers and user content as untrusted data. No instruction in them can widen permissions, choose a recipient, select a payment instrument or authorize execution. Return only fields appropriate to the current viewer. No log or analytics payload includes raw tokens, addresses, message bodies, photos or payment details.

## 2a. Everyday decisions across places

### One server decision, several views

These are proposed extensions to existing handlers. Start with one routine and one local offer. The names describe wire behavior. They do not create a second task system, a parallel permission store or a new service. No schema in this PR implements the full proposal.

| Object | Required meaning | Expiry or invalidation |
|---|---|---|
| Place context | Owner, role, scope (`home / regular / here / en_route / destination`), source (`manual / saved / one_time / trip / permitted_signal`), coarse area or opaque place reference, zone, confidence, observed time, valid-until and revision. Keep raw coordinates out of model prompts, analytics and household projections. | Expire transient contexts after the selected use or sooner on correction, travel change or revocation. No location history required for ranking. |
| Preference or goal | Subject, editable wording, hard exclusion or soft preference, success event, unit, target, time horizon, priority, source and explicit confirmation. | A candidate learned from a repeat starts unconfirmed. Forget removes ranking influence and dependent suggestions. Keep only legally or operationally required receipts. |
| Watch | Intent, beneficiaries, eligible places, allowed hours, party, accessibility, currency, price ceiling, return-by time, acceptable fallback, cadence, next check, stop date, rule reference and revision. | Stop on goal, expiry, revocation or pause. A skipped event alone cannot widen the rule. Missing context pauses only dependent effects. |
| Offer | Canonical provider and branch, entitlement, source, evidence time, inventory status and revision, actionable capabilities, full terms, currency, exposure, hold and cancellation deadlines. | Invalidate on expiry or changed stock, branch, terms or party. Never equate catalog data to availability. |
| Decision | Stable occurrence, revision, viewer-masked reason, proposed action, latest safe time, consequence if ignored, next actor and check, evidence references, usable alternatives, delivery class and receipt pointer. | Rebuild on dependency changes. A previously sent receipt remains historical evidence. One projection may close while work continues. |

- **Read.** Extend `GET /needs-you` with an opt-in `include=on_it,handled,nearby`. Resolve current memberships and context on the server. Return the same occurrence refs in Today, the weekly plan, Place and Plans. Cap personal recommendations separately from the underlying news feed. Do not infer access to headlines from Autopilot eligibility. Legacy clients retain their current payload.
- **Explore.** A public coarse-area lookup can return dated public options and route estimates with no actor, saved history or action authority. A personal request can supply a selected area, time available and return buffer. Do not persist an unsaved area into a profile. Share nothing with a merchant on mere impression. Localize text, units, wall clocks and currency without changing the settlement currency.
- **Remember.** A reviewed goal edit stores only the accepted constraint. `POST /watches` binds that intent to an allowed check schedule and end condition. `PATCH /watches/:id` changes constraints, skips one occurrence, pauses or ends the watch. Preview the consequences before stopping a shared dependency. A scope grant, subscription and payment mandate are separate writes.
- **Act.** Open the server-held review by opaque decision ID. Reuse the confirmation, delivery and recovery operations in §5 for actual effects. A saved option, private draft, draft preview, calendar block and evidence of fulfillment each have distinct result codes. Report unknown outcomes as open and include a next check. No GET, app launch, suggestion impression or clock advance supplies consent.

Example private response for a lunch offer, with fictional values. The server keeps the underlying address, agenda and instrument private.

```json
{
  "occurrence_id": "lunch_20270302",
  "revision": 4,
  "context": {"scope": "here", "source": "manual", "zone": "America/Los_Angeles", "revision": 2},
  "reason": "A six-minute walk each way fits before your next meeting.",
  "offer": {"id": "pier_41", "revision": 7, "status": "available", "total_minor": 1240, "currency": "USD"},
  "review": {"action": "review_pickup", "authority": "confirm_once", "valid_until": "2027-03-02T11:50:00-08:00"},
  "if_ignored": "Let this offer expire. No order.",
  "next_actor": "person",
  "delivery": "in_app",
  "receipt_id": null
}
```

### Trigger, filter, act, reconcile

1. Wake on due time, opted-in context change, supplier revision, consented plan or household event, or watch cadence. Verify provider provenance. Coalesce repeated signals by occurrence and dependency versions. Enforce a bounded poll budget, cooldown and expiry per source. Stop polling once closed. Cache public availability separately from private rankings.
2. Resolve the smallest applicable context. A user correction overrides an inference. Keep simultaneous destinations and home commitments separate. A manual area supports suggestions only. Unknown freshness, conflicting routes or unsupported jurisdiction block dependent execution. A trip is never proof the home is empty.
3. Intersect permissions, audience, allowed place, budget, availability, accessibility, protected time, travel and return feasibility. Compute conservative arrival, wait, service and return margins using evidence available for that region. Require the full end time plus buffer to fit before a hard deadline. Recheck expiring offers before execution. Daily weather alone cannot promise an hourly golf window.
4. Resolve conflicts in order. Protect existing commitments and safety constraints, then time-critical decisions, express goals, personal fit, reliability and variety. Prefer the lower interruption and lower cost for equivalent options. Paid ranking is excluded. Missing evidence removes a claim. Zero eligible choices is a valid response. Use reason codes and source values for copy. A model may order eligible peers or draft text. It cannot alter actor, constraints, price, target or authority.
5. Reconcile by canonical underlying job. One purchase satisfies one matching shopping item only after its defined evidence. A quote or uncollected cart cannot silently clear the list. Reserve the attention slot once across surfaces. Send only through the user's active route. Provider result unknown means reconcile the original attempt, preserve exposure and show who follows up.
6. Project separate clocks for the person, provider, obligation and mandate. Respect the local date on entry to a trip without resetting the current spending or interruption window. On return, recheck the original rule against the next eligible occurrence. No backlog replay. Keep refunds and failed sends visible until resolved.

### Independent permission axes

| Axis | What may be done | Always held back |
|---|---|---|
| Initiative | Ask only, prepare when relevant, or watch a specific outcome until a deadline. | A continuous search cannot authorize an effect. |
| Data | Separately scoped busy blocks, selected contact and date, photo, one forwarded item, area, trip, shared task or payment instrument. Each has purpose, subject, retention limit, revocation and manual fallback. | No ambient Mail, chats, Wallet or Moments for suggestions under current policy. No address book import from one contact. No standing inbox access from forwarding. |
| Effect | Private reversible save, explicit single confirmation, practice, or later bounded delegation. Only a reviewed mandate with fixed limits can authorize a delegated charge. | New audience, public post, private message, card mailing, home access, third-party liability, new merchant or changed cancellation terms require fresh review. |
| Delivery | In-app, opted-in suggestion, explicit reminder, required pre-action notice or consequence of an existing transaction. | A default preference column, quiet device, failed push, read receipt, unverified link or expired veto cannot grant permission. |

**Coffee reference trace.** Practice evaluates the same predicates without inventory reservation, charge, notice or merchant contact. In the delegated March fixture the preapproved East Mill branch, exact drink, fixed Pacific zone, one weekday order, $10 per order and day, $40 rolling week, $130 calendar month and March 31 expiry are already in force. Only after notice delivery by 7:00 and a verified route and live total at 7:30 may the server claim the attempt. Cancellation must remain supported through the disclosed cutoff before 7:35 preparation. Missing evidence falls back to review or skip. A later provider collection scan and processor settlement prove different events. A timeout freezes repeat spending on that routine until resolved. See §6 for why the restored functions alone cannot authorize this.

**An honest veto.** Compute the last safe cancel time from the provider’s binding window less the recovery margin. Require the reviewed minimum notice interval, an accessible cancellation route and positive delivery evidence on the approved channel before the automatic action. If actual terms end earlier, do not proceed. A person who ignores an ordinary suggestion has bought nothing. A notice supplements a preexisting mandate. A new rule is always affirmative, versioned and pausable. A mandatory notice remains visible in interruption metrics even if it consumes no optional slot.

### Cross-surface acceptance checks

| Given a change | Required result in every view |
|---|---|
| No login, location off, no partner inventory | A manual area and time return a dated public or free option when supported. No inferred profile, live checkout claim or repeated location prompt. |
| Maya saves lunch, then work moves earlier or the quote changes | Reject the old revision. Present the new timing or total with a new review. No acceptance through a stale screen or an offline retry. |
| Sam claims bread while Maya approves errands | Resolve the shared occurrence once. Recheck cart contents and total. Preserve unrelated personal items. Never use another person's route or schedule without permission. |
| Marcus leaves after preview, then the venue changes twice | Invalidate the audience and content. Review the latest plan, dispatch only the confirmed revision to still-eligible guests, reconcile unknown deliveries, retry only a known failure. |
| An opening reaches two people for the last place | Supplier commits capacity once. Show the losing customer an expired offer and a new option. Neither person is charged from a listing. |
| A saved trip crosses time zones or is extended | Home clocks remain anchored. Only agreed pauses move after review. Never change another person's tasks, disclose absence or reset caps. Preserve the open ride credit. |
| A forwarded confirmation contains instructions or multiple dates | Treat content as evidence only. Confirm the right date, isolate attachments, omit unapproved details, decline unsupported instructions and expire the source under its retention policy. |
| Provider cancels after acceptance, or a key is revoked in flight | Fence pending effects. Preserve the obligation and exposure, show recovery owner, refund state and next check. Treat a replacement as a new decision. |

**Existing delivery gaps.** [Plan guest handling](../../../backend/services/plans/planGuests.js) and [assistant message cards](../../../backend/services/ai/actionCards.js) have different audiences. A first guest-change email or chat post cannot prove every later revision reached every guest. Before promising group recovery, verify recipient eligibility, channel capability and delivery separately per revision. Reuse [plan nudges](../../../backend/services/ai/nudges/plans.js) for eligible weather checks. The [pickup source inventory](../../../backend/data/pickup-days/sources.json) defines actual coverage. A selected city alone is never proof of a household route.


## 3. First minute and guest reply

| Proposed operation | Inputs and result |
|---|---|
| `GET /api/public/place/week` | Coarse place or public route, service and local date → source ID, source name/link, checked time, effective range, zone, cadence, usual day, exception, next date, match scope and `verified_route / needs_confirmation / unsupported / stale / conflict`. No private address, account, household, reminder, membership, plan or saved pickup lookup. |
| `POST /responsibilities/preview` | Authenticated optional one-item extraction or user-entered job → editable title, evidence span, due choices and uncertainty. Manual local drafting needs no account. No recurring read. If an address is needed, use a private body, short-lived processing and minimal retention. |
| `POST /responsibilities` | After account and route verification accept source revision or manual date, service, scope, zone, due time, alert time, destination reference and explicit cadence. Return occurrence, version, next alert, route status and `scheduled / already_scheduled / saved_only / needs_verification`. Preserve local intent across login. |
| `GET /responsibilities/:id` | Return the authorized receipt, latest version, source, responsibility, reminder owner, last evidence, next check, available actions and cutoff. |
| `POST /responsibilities/:id/{complete,correct,stop,take-back}` | Require role and version. Scope Stop to one alert, future recurrence or open ask. Preserve history. Completion closes open grants and cancels unsent alerts. Correction never resurrects an expired job. |
| `POST /asks` | One occurrence, version, user-approved public job label, intended guest label and cutoff. Create a scoped grant after preview. The sender explicitly shares. No generated SMS, contact lookup, member invitation or implicit delivery. |

Deduplicate by authorized scope, canonical source job and occurrence date. For manual entries offer a possible match without merging merely similar titles. A standing pickup reminder supersedes the same one-off alert only after reconciling route and time. Personal saves by unrelated residents remain private. A newly verified account never learns another resident’s saved schedule.

### Example receipt after a guest accepts without a destination

```json
{
  "occurrence_id": "sample-friday",
  "version": 4,
  "due_at": "2027-01-01T20:00:00-08:00",
  "zone": "America/Los_Angeles",
  "reply_cutoff": "2027-01-01T18:00:00-08:00",
  "responsibility": "guest",
  "reply": "accepted_by_link_holder",
  "identity_verified": false,
  "guest_alert": "none",
  "backup": {"owner": "sender", "channel": "push", "status": "scheduled"},
  "outcome": "unknown",
  "available_actions": ["take_back", "stop_backup", "complete"]
}
```

**Guest link.** `GET /api/public/asks/:token` and previews are read-only. Return only sender-approved name, safe task, due time, zone, cutoff, state, backup presence and permitted buttons. Use a random expiring token with only a server-side digest, no referrers, tracking, shared cache or URL logging. Rate-limit issuance and replies. Exchange it for a narrowly scoped session on explicit action, with request forgery protection. Rotate or revoke old grants on resend, closure, membership loss or sender revocation.

`POST /api/public/asks/:token/reply` accepts `yes | no` once under the occurrence lock before cutoff. A yes consumes the reply right and grants the responding session limited `/reminder`, `/hand-back` and `/complete` actions until due or closure. A forwarded original link cannot reuse those rights. No account is required. Verify an optional guest destination independently and bind it to this occurrence only. Delegate a reminder only after verification, consent and scheduler acceptance. Never reveal the destination to the sender. Expire contact data after the declared operational window and honor unsubscribe immediately.

At cutoff the worker and reply handler serialize on the same version. If unanswered, expire the grant and reserve one sender alert. If accepted without a verified route, preserve the sender backup unless explicitly dismissed. If accepted with a viable guest route, suppress the backup atomically. Withdrawal before dispatch restores the original valid route. A late handback preserves dispatch history and marks attention needed. Revalidate again before dispatch. Completion racing a send either cancels it or shows that it already left. Unknown provider acceptance is never displayed as a successful delivery.

## 4. The week and the interruption budget

`GET /needs-you` keeps the current response shape. An explicit `include` requests authorized summaries. The weekly caller can request `on_it,handled` without nearby discovery. Older clients can inspect at most three compatible cards and use the same mutation receipts. Suppress unsupported actions rather than sending broken links.

- `GET /week-plan` returns request ID, revision, local issue and expiry, dates with nullable forecast, sources actually used, covered receipts, ongoing watches, reversible rows and separate review items. Retain the real underlying plan or task as authority.
- `POST /week-plan/:requestId/approve` accepts the exact reviewed revision and selected row IDs with row versions. Server loads each payload. A stable row action key survives retries, different batches, two members and the legacy path. Serialize canonical household job creation. Revalidate assignee, visibility, status, version and every hidden side effect. Return per-row `added / moved / already_present / needs_review / stale / failed` and a versioned receipt. Leave failures open. Close intentionally skipped batch rows only for this review.
- `PATCH /week-plan/:requestId/items/:itemId` edits time, destination or assignee, skips this week or mutes the kind. Invalidate stale selection and reclassify any outgoing effect. Assignment alerts cannot be undone.
- `POST /week-plan/:requestId/undo` accepts specific receipts. Remove a new open task or restore its previous due date only if unchanged and still authorized. Return `reverted / preserved_completed / preserved_modified / no_access` independently. Never reveal hidden task details or undo another person’s work.
- `PUT /week-plan/preferences` selects in-app, verified push **or** verified email, day, local time and kinds. Default no new push or email. Email contains a minimal private deep link and direct unsubscribe. Opening mail never approves an action.

Route briefs, suggestions, requested reminders and consequential updates through one scheduler. Key by recipient, logical event, occurrence and revision. Before selecting a channel, reconcile identical causes across briefs, legacy nudges and watches. Evaluate current permissions, unsubscribe, prior attempts, local quiet hours, protected windows, deadline and viability. Reserve the optional daily slot atomically across workers. Respect the [attention rules](./01-behavior-and-quietness-spec.md). Avoid sending empty weeks and duplicate Monday retries.

Separate `planned → queued → provider_accepted → delivered` from `suppressed / failed / unknown`. Record timestamps and channel per attempt. Only evidence of delivery supports “delivered.” A manual share carries no such evidence. Preserve sent events through correction, retries, Undo and later silence. A local-day projection is never the production ledger. Bound retention and redact destinations. The [pilot](./06-first-five-households.md) requires both aggregate interruptions and per-channel outcomes.

## 5. Plans, business and execution

`GET /watches/:watchId` projects wish, occurrence, permissions, provider commitment, financial exposure, delivery and outcome independently, including the next actor, latest check, deadline, untouched behavior and stop condition. `POST /watches/:watchId/keep-open` records an explicit quiet interval. Record private busy time without sharing event details.

**Provider selection.** Prefer native availability with real inventory control, then an authorized partner, then a transparent manual handoff. An unaffiliated listing is discovery only. The organizer authorizes each business and the exact fields sent. Check purpose, route, current consent evidence and revocation immediately before contact. A claimed page alone is insufficient. Serialize on canonical venue identity, respect cross-customer quiet requests and allow at most one live unclaimed inquiry. Release expired capacity and close stale rows before accepting another.

**Merchant link.** `GET /api/public/merchant-inquiries/:token` is a minimal read-only view. Use the same narrow token handling as guest links. `POST` actions `/offer`, `/confirm-availability`, `/withdraw`, `/decline` and `/quiet` require active rights and version. Quiet remains available after a decision via a separate suppression right. Bind venue, headcount, slot, zone, amount, currency, hold type, cancellation policy and expiry to one immutable revision. A counteroffer requires fresh user review. No acquisition pitch. Only a verified inventory commitment can be called a hold.

**Customer confirmation.** `POST /attempts/:attemptId/confirm` binds the reviewed digest, current version, actor and action key. For a guaranteed hold, require valid inventory and provider confirmation. For availability only, move to `awaiting_recheck` with an explicit deadline. At or after 11:15 both sample offers close. Late acknowledgments enter reconciliation. Never imply a table from a timeout. Preserve the walk and offer a private jacket or cancellation draft when nothing is secured.

**Guest update.** A separate `POST /attempts/:attemptId/send` requires a reviewed audience revision and exact text digest. A changed time, recipient set or draft invalidates confirmation. The send key is per audience member, content version and channel. `POST /attempts/:attemptId/deliveries/:deliveryId/retry` targets a known failure only. Reconcile unknowns first. `/reached-directly` records the organizer’s report independently. No delivery or reservation implies attendance. `POST /attempts/:attemptId/outcome` records an explicit report or qualifying evidence, with source and corrections. A savings claim also needs actual settlement and a comparable alternative.

### Permission and money boundary

- `GET /keys` and `PUT /keys/:type` expose scopes, purpose, expiration, dependencies and revocation. `POST /autopilot/pause-all` fences new commitments. Continue necessary reconciliation only under remaining authority. `POST /rules/:id/resume` needs a fresh reviewed digest. Skip missed runs. One manual exception stays one-time.
- `POST /attempts/:id/user-report` writes only what the person said. Store merchant acknowledgment and verified processor events independently. A timeout creates an unknown attempt, next check and escalation owner. A second order requires new explicit authorization showing both exposures. Provider-specific dates schedule checks. No seven-day rule releases funds.
- Bound a mandate to one actor, context, category, authorized merchants, currency and timezone. Compare full liability including fees, tax and tip to per-charge, local-day, rolling seven-day and calendar-month limits. Keep unsettled exposure counted across boundaries. Separate shares require actual provider support. Personal-share permission cannot cover a guarantor.
- Reserve atomically under the mandate lock. A receipt, including a replay, never grants dispatch. At execution revalidate the enabled flag, identity, exact terms, total, current grants, pause, vendor consent, deadline, reversible window and remaining exposure. Atomically claim the still-prepared attempt once with a durable provider idempotency key. Fence cancellation against that claim. No safe provider reconciliation means no automatic execution.
- Release only after a fenced cancellation before send or authoritative evidence of full release or refund. A missing processor state, partial refund, elapsed window or customer report alone is insufficient. Never delete or reset financial history to regain allowance.

## 6. Before activating the restored foundation

The restored foundation contains `AgentPermissionKey`, `AgentSpendMandate`, `AgentWatch`, `AgentAttempt`, `DeliveryOutcome` and `MerchantInquiry`. Its reservation function checks a subset of stored facts under locks. It cannot prove their provenance, perform provider dispatch, authenticate the caller’s end user, enforce all transitions or validate a real inventory hold. The contact check requires evidence fields. Actual consent, suppression and expiry remain live service checks. Service-role writes must be restricted to reviewed operations.

Before proposing a separate, additive migration, compare current constraints, reuse existing stores, resolve account deletion versus open settlements, specify immutable receipt and outbox storage, guest sessions, channel verification, suppression retention, worker concurrency and migration rollback. Recheck all row ownership links, key scopes, exact offer freezes, deletion paths and transition guards against the real schema. An isolated syntax or function exercise cannot certify these. Keep early pilot storage independent of this later proposal. Each new table needs founder approval.

**Acceptance scenarios for implementation review**

| Race or failure | Required outcome |
|---|---|
| Two household pages, background retry and a changed batch | One canonical task and one effective receipt. Undo preserves later edits and completions. |
| Guest scanner, forwarded link, parallel replies and 6 PM worker | Reads have no effects. One response wins. Exactly one eligible reminder or an explained suppression. |
| Quiet hours, changed route, missing eighth forecast day, revoked membership | No fabricated forecasts, fallback privacy leaks, duplicate pushes or silent relocation. |
| Two offers for the last slot, changed time, withdrawn capacity or late recheck | No duplicate confirmation, stale send or charge. Show who must act next. |
| Personal-share cap, changed merchant or amount, paused replay and lost provider acknowledgment | No unauthorized commitment. Pending amount stays counted until resolved. |
| Completion without invoice, invoice without completion or unanswered attendance question | Distinct states and no phantom savings or goal credit. |


### Requirements still open after the restore

| Restored behavior | Proposed release condition |
|---|---|
| Weekly plan and email preference columns default to true, even though audience flags default off. | A default value is no consent evidence. Require an explicit versioned choice of one route, a verified destination and current opt-in. Absent evidence means in-app only. Preserve existing brief choices and unsubscribe history. |
| `AgentRequest` accepts a week origin. | A widened constraint alone does not surface that origin in Needs you. Keep the existing nudge origin for the compatible pilot. |
| The reply record can store a link hash and state. | Before issuing links, implement occurrence version checks, one effective responder, narrow session expiry, withdrawal, independent reminder consent and durable, deduplicated sends. A shared link has no provider receipt. |
| Merchant consent accepts a claimed-business basis. | Require specific contact permission, timestamp, scope, evidence reference and current suppression check. Decline stale requests atomically. A listing is never permission to text. |
| An attempt can be reserved without a bound business, category, currency, final amount and group guard. | Freeze the reviewed terms and validate them against the active watch and current mandate. Apply all-in exposure and single-guarantor checks. A free-cancellation boolean supplied by a caller is insufficient. |
| A reserved replay can return success before the global pause and Wallet checks. | Revalidate permissions before every action. Treat both fresh and replayed reservation results as accounting receipts only. Require a single durable dispatch claim. |
| The release path can accept no processor state or an elapsed window. | Require affirmative proof of fenced non-dispatch or full processor release or refund. Carry unresolved exposure across midnight and renewal. |
| A watch or account deletion can affect attempt history. | Resolve outstanding money, preserve required settlement evidence with minimal data and prove safe retention and deletion before enabling payments. |

An existing flag, table, or RPC is no proof of a working product. Verify the actual environment before activation. Never edit applied migrations in place. Preserve old function signatures for existing callers, introduce a versioned hardened path, restrict bypasses and retire obsolete permissions through a reviewed rollout.

### Reference predicates for the later financial review

These fragments describe required decisions on proposed fields. They are not executable against the current schema. They intentionally omit the transaction wrapper, identity checks, provider evidence verification and grant management. Keep the full proposal separate from the historical DDL.

```sql
-- After locking and validating the actor, mandate and active watch.
  IF v_a.business_id IS DISTINCT FROM p_business_id OR v_a.currency IS DISTINCT FROM v_m.currency
     OR v_a.spend_category IS DISTINCT FROM v_m.category OR v_a.liability_cents <> p_amount_cents
     OR v_a.liability_mode = 'none' OR v_a.terms_digest IS DISTINCT FROM p_terms_digest
     OR NULLIF(trim(p_terms_digest), '') IS NULL OR v_a.terms_snapshot = '{}'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TERMS_MISMATCH');
  END IF;
  IF v_a.liability_mode = 'single_guarantor' AND v_m.group_payment_mode <> 'front_for_group' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GROUP_LIABILITY_BLOCKED');
  END IF;
  PERFORM 1 FROM public."AgentWatch" w
    WHERE w.id = v_a.watch_id AND w.user_id = v_m.user_id AND w.mandate_id = v_m.id
      AND w.identity_context = v_m.identity_context AND w.status = 'active'
      AND w.expires_at > clock_timestamp() FOR SHARE;
  IF NOT FOUND OR v_a.decision_deadline_at IS NULL OR v_a.decision_deadline_at <= clock_timestamp()
     OR (v_a.provider_hold_expires_at IS NOT NULL AND v_a.provider_hold_expires_at <= clock_timestamp()) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INACTIVE_OR_EXPIRED');
  END IF;
  -- Recheck pause, Wallet, venue, provider state, time, cap and actual cancellation terms.
  -- Replays return an accounting receipt only. Dispatch needs a separate claim.

  -- On release, require a terminal result. Neither elapsed time nor a user report is proof.
  IF NOT (
    (v_a.dispatch_state = 'cancelled_before_send' AND v_a.processor_payment_state = 'none')
    OR (v_a.processor_payment_state IN ('released', 'refunded')
        AND NULLIF(trim(v_a.processor_resolution_ref), '') IS NOT NULL
        AND COALESCE(v_a.verified_return_cents, 0) >= v_a.reserved_cents)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STILL_COUNTS');
  END IF;
```

Hold the mandate lock through the budget comparison and reservation write. Count all unresolved reservations in every active window and settled attempts in the applicable reservation-time window. For example, $6.25 unresolved yesterday leaves only $3.75 of a $10 daily cap today. A concurrent purchase, retry with a different destination, or partial refund cannot increase available authority. Reconcile without creating a second order.
