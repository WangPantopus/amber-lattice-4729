# Contracts for daily routines, shared plans and delegated action

**Foundation contract (#6981).** The hardened [restore migration](../../../supabase/migrations/20261224053000_autopilot_v2_foundation_restore.sql) reapplies the six foundation tables after the [original migration](../../../supabase/migrations/20261224040000_autopilot_v2_foundation.sql) and [undo migration](../../../supabase/migrations/20261224040100_autopilot_v2_foundation_undo.sql) from #6982, incorporating all pre-merge SQL fixes (explicit opt-in defaults, midnight unresolved-exposure carryover, `currency`, frozen terms and unsettled-delete guards, `claim_attempt_dispatch`, strict terminal release proofs, explicit merchant SMS consent evidence, and handoff/place-context fields). This PR adds no runtime code. Section 6 lists compatibility and verification gates before enabling flags.

## 1. Vertical build sequence and reuse

Every implementation PR ships a complete vertical slice — backend, permissions, iOS, Android, Web UI, and real-app verification — behind off-by-default feature flags so each release is testable end-to-end inside Pantopus.

| PR | Complete vertical slice (iOS + Android + Web + Backend) | Verification & hold gate |
|---|---|---|
| **#6981** | Hardened 6-table foundation SQL, compatibility checklist, unified notification & pre-submit veto contracts, and prototypes | Fresh-DB replay, `plpgsql_check` lint, pgTAP contracts, PostgREST baseline; zero runtime changes. |
| **PR-2** | Everyday discovery (“What would make today better?”), `Today` integration (`?include=on_it,handled,nearby`), editable preferences, `hub.js` projection compatibility, 8-day weather, and one persistent watch | Verify deployed iOS/Android decoding of `/api/hub/preferences`, morning/evening brief regression, and real-app persistence across iOS Simulator, Android Emulator, and Web. |
| **PR-3** | Real local commerce on existing storefronts, pickup slots, ordering (`pay_at_pickup`, card, gift card, loyalty), receipts, and unified notification folding across `engine.js` + `orderEvents.js` | End-to-end checkout, acceptance, ready/completed folding, and zero regression on existing storefront orders/payments. |
| **PR-4** | Household coordination, shared shopping, `Your week` review (reversible-only batch + per-item version-safe Undo), and private “Who’s got it?” handoffs (`/api/public/asks/:token`) | Two-person household + non-account recipient phone: verify Sam's turn vs. reminder separation, 6 PM cutoff, backup preservation, and Undo preserving partner edits. |
| **PR-5** | Friends, golf, restaurants, cards, weather recovery (`Save Saturday` with and without a café), separate `/confirm` vs. `/send`, named single-guest retry, and zero-pitch `/m/reply/[token]` merchant inquiries | End-to-end Maya ↔ merchant ↔ guests with Guaranteed Hold & Availability-Only recheck, `merchant_inquiry_guard`, and zero leaked guest PII. |
| **PR-6** | Personal forwarding inbox (`u-<token>@in.pantopus.com` zero-tool sandbox), “Give to Pantopus” share sheet, `Ahead & Away` travel continuity, and home coverage (reusing `mailVacation.js`) | Prompt-injection neutralization, raw MIME purge, Work vs. Personal billing wall, timezone anchoring, and non-disclosure of home absence. |
| **PR-7** | Practice Mode, standing permissions, **pre-submit** veto windows, and bounded financial execution (`reserve_mandate_spend` + `claim_attempt_dispatch` + `release_mandate_spend`) | Independent verification of midnight carryover, simultaneous pause/purchase, partial refunds, unsettled-delete block, and merchant accept-after-cancel handling before enabling `autopilot_spend_mandate`. |

Start from the six founder-approved foundation tables alongside Pantopus's existing task, reminder, plan, notification, order, payment, and receipt tables. Never create a parallel task or payment system or a dummy home. If a later PR genuinely requires an additional table that existing stores cannot cleanly serve, propose it with explicit founder approval in that PR rather than forcing awkward storage workarounds.

- [Needs you](../../../backend/services/ai/needsYou.js) filters for `origin='nudge'`. Represent the week as a nudge of kind `week_plan` for compatibility. Don’t also emit a separate week request. If using a future origin, change the reader and de-duplicate in the same release.
- The [nudge engine](../../../backend/services/ai/nudges/engine.js) and [action cards](../../../backend/services/ai/actionCards.js) need a stable server action ID even for background cards with no session scope. Require the same transactional task receipt across old conversation and new batch callers before enabling writes. A null request ID is a release blocker.
- Reuse [rules](../../../backend/services/ai/rules.js) for established household days and [briefs](../../../backend/services/ai/nudges/brief.js) for presentation. A place lookup never changes a household setting. No new recurring rule from a background proposal alone.
- Keep [privacy and memory](../../../backend/services/ai/memory.js), [Mail holds](../../../backend/services/mailVacation.js), [Crew Days](../../../backend/services/dispatch/crewDays.js) and [plan chip-in](../../../backend/services/plans/planChipIn.js) boundaries. Chip-in records do not prove separate legal or processor liability.
- Gate the pilot and weekly surfaces by audience and capability. The restored flags `autopilot_week_plan`, `autopilot_keys`, `autopilot_merchant_inquiry` and `autopilot_spend_mandate` default off. An enabled surface grants no private access. Turning it off blocks new proposals while preserving Stop, receipts and recovery for existing commitments.

## 2. Shared invariants

**Actors and objects.** A wish may span many occurrences. One occurrence represents one job on one date. A changed due time increments its version. A later recurrence gets a new ID. An attempt represents a particular external action. Each recipient and channel gets its own delivery record. A status report has a source, timestamp and correction history. Keep responsible party, notification owner, identity of the respondent and completion evidence separate.

Personal endpoints below use `/api/ai`, existing authentication, current membership, role, identity context and feature checks. Public endpoints use `/api/public`, separate rate limits, narrow projections and no implicit membership. Recheck authorization on every mutation and worker run. The server derives owner and immutable target from stored state. No client-supplied user, address book, price or model output can substitute.

**Writes.** Require a stable `client_request_id` and `expected_version` for existing objects. Scope the idempotency receipt to actor or grant, operation and canonical payload. Same key and intent returns the original receipt after access checks. Reuse with a changed payload returns `409 KEY_CONFLICT`. A different key on a stale version returns `409 STALE` with the current authorized projection. Expired grant or cutoff returns `410 CLOSED`. Validate inputs before mutation. Lock the occurrence, compare state, commit the change, dedupe key and durable dispatch intent together. Never keep a transaction open across provider calls. Unknown external results enter reconciliation, not blind retry.

**Time.** Persist instants in UTC with the source IANA zone, local date, recurrence and selected wall time. The job’s zone controls pickup and guest cutoff, the venue’s controls offers, the user’s selected zone controls weekly review and quiet hours, and the mandate’s fixed zone controls calendar caps. Show both zones when traveling. Resolve missing local times at the next valid time only if still timely. Use a single recorded offset on repeated times. Confirm a materially moved reminder. If now ≥ the cutoff, reject stale actions even on a previously open screen. The one exception is skipping a standing order, which stays open until the business accepts (see the coffee trace in 2a). Recompute after source or timezone changes. A new forecast never silently moves a plan.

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

**Coffee reference trace (aligned with `orders.js` and `orderPayments.js`).** Practice evaluates the same predicates without inventory reservation, charge, notice or merchant contact. Because Pantopus's existing storefront engine ([`orders.js`](../../../backend/services/businessCommerce/orders.js) lines 952–957) allows buyer cancellation only while `pending_payment` or `placed` and [`orderPayments.js`](../../../backend/services/businessCommerce/orderPayments.js) captures payment immediately upon merchant acceptance, **the guaranteed veto window must close before submission**. In the delegated March fixture, the preapproved East Mill branch, exact drink, fixed Pacific zone, one weekday order, USD $10 per order and day, $40 rolling week, $130 calendar month, and March 31 expiry are in force. Required advance notice is delivered by 7:00 AM with a **pre-submit veto window until 7:25 AM**. Only after 7:25 passes untouched, with a verified route and live total at 7:30, may the server reserve spend, claim single dispatch (`claim_attempt_dispatch`), and submit the order to the café. Missing evidence, price overrun, or a tap before 7:25 stops submission cleanly ($0 charged). **A late skip still works until the café accepts** (founder, December 24). From 7:25 until the dispatch claim, it moves the attempt to `cancelled_before_send`. After submission, it uses the buyer’s own cancel, which `orders.js` allows while the order is `pending_payment` or `placed`. If it arrives while `dispatch_state` is `claiming`, wait for the result of the submission and then cancel. Say “skipped” only after the cancel succeeds, and release the reserved amount only on the release proofs below. A business with `auto_accept_prepaid` on accepts at once, so its late window ends at submission. Nothing in the app promises more than 7:25. Post-acceptance cancellable advance orders require a separate merchant agreement and supporting order states later. A timeout freezes repeat spending on that routine until resolved.

**An honest pre-submit veto.** Compute the veto cutoff strictly before outbound submission (`veto_executes_at < submission_at`), requiring the reviewed minimum notice interval, an accessible cancel/skip route, and positive delivery evidence on the approved channel before submission. Fence cancellation against `claim_attempt_dispatch` so a last-second tap can never race an outbound order. A tap that loses that race becomes a cancel of the placed order, not a refusal. A person who ignores an ordinary suggestion has bought nothing. A notice supplements a preexisting mandate. A mandatory notice remains visible in interruption metrics even if it consumes no optional slot.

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

Route briefs, suggestions, requested reminders, consequential updates, and storefront order events ([`orderEvents.js`](../../../backend/services/businessCommerce/orderEvents.js) — `order_accepted`, `order_ready`, `order_completed`) through one unified notification policy. Key by recipient, logical event, occurrence and revision. Before selecting a channel, reconcile identical causes across briefs, legacy nudges, watches, and active order events so an ordinary morning can collapse into one calm update (e.g. *“Your coffee is ready at Mill Café. Your first meeting starts at 9, and you’re on schedule.”*) while never suppressing required safety, cancellation, or mandatory transactional notices. Evaluate current permissions, unsubscribe, prior attempts, local quiet hours, protected windows, deadline and viability. Reserve the optional daily slot atomically across workers. Respect the [attention rules](./01-behavior-and-quietness-spec.md). Avoid sending empty weeks and duplicate Monday retries.

Separate `planned → queued → provider_accepted → delivered` from `suppressed / failed / unknown`. Record timestamps and channel per attempt. Only evidence of delivery supports “delivered.” A manual share carries no such evidence. Preserve sent events through correction, retries, Undo and later silence. A local-day projection is never the production ledger. Bound retention and redact destinations. The [pilot](./06-first-five-households.md) requires both aggregate interruptions and per-channel outcomes.

## 5. Plans, business and execution

`GET /watches/:watchId` projects wish, occurrence, permissions, provider commitment, financial exposure, delivery and outcome independently, including the next actor, latest check, deadline, untouched behavior and stop condition. `POST /watches/:watchId/keep-open` records an explicit quiet interval. Record private busy time without sharing event details.

**Provider selection.** Prefer native availability with real inventory control, then an authorized partner, then a transparent manual handoff. An unaffiliated listing is discovery only. The organizer authorizes each business and the exact fields sent. Check purpose, route, current consent evidence and revocation immediately before contact. A claimed page alone is insufficient. Serialize on canonical venue identity, respect cross-customer quiet requests and allow at most one live unclaimed inquiry. Release expired capacity and close stale rows before accepting another.

**Merchant link.** `GET /api/public/merchant-inquiries/:token` is a minimal read-only view. Use the same narrow token handling as guest links. `POST` actions `/offer`, `/confirm-availability`, `/withdraw`, `/decline` and `/quiet` require active rights and version. Quiet remains available after a decision via a separate suppression right. The view returns the organizer’s first name, the group size, the day and the time, and nothing else about the organizer or the guests. The organizer’s own sheet lists the same fields before anything is sent, so what they read is what the business sees. Bind venue, headcount, slot, zone, amount, currency, hold type, cancellation policy and expiry to one immutable revision. A counteroffer requires fresh user review. No acquisition pitch. Only a verified inventory commitment can be called a hold.

**Customer confirmation.** `POST /attempts/:attemptId/confirm` binds the reviewed digest, current version, actor and action key. For a guaranteed hold, require valid inventory and provider confirmation. For availability only, move to `awaiting_recheck` with an explicit deadline. At or after 11:15 both sample offers close. Late acknowledgments enter reconciliation. Never imply a table from a timeout. Preserve the walk and offer a private jacket or cancellation draft when nothing is secured.

**Guest update.** A separate `POST /attempts/:attemptId/send` requires a reviewed audience revision and exact text digest. A changed time, recipient set or draft invalidates confirmation. The send key is per audience member, content version and channel. `POST /attempts/:attemptId/deliveries/:deliveryId/retry` targets a known failure only. Reconcile unknowns first. A draft never contains the sender’s whereabouts, schedule or reason unless the person typed it themselves. `/reached-directly` records the organizer’s report independently. No delivery or reservation implies attendance. `POST /attempts/:attemptId/outcome` records an explicit report or qualifying evidence, with source and corrections. A savings claim also needs actual settlement and a comparable alternative.

### Permission and money boundary

- `GET /keys` and `PUT /keys/:type` expose scopes, purpose, expiration, dependencies and revocation. `POST /autopilot/pause-all` fences new commitments. Continue necessary reconciliation only under remaining authority. `POST /rules/:id/resume` needs a fresh reviewed digest. Skip missed runs. One manual exception stays one-time.
- `POST /attempts/:id/user-report` writes only what the person said. Store merchant acknowledgment and verified processor events independently. A timeout creates an unknown attempt, next check and escalation owner. A second order requires new explicit authorization showing both exposures. Provider-specific dates schedule checks. No seven-day rule releases funds.
- Bound a mandate to one actor, context, category, authorized merchants, currency and timezone. Compare full liability including fees, tax and tip to per-charge, local-day, rolling seven-day and calendar-month limits. Keep unsettled exposure counted across boundaries. Separate shares require actual provider support. Personal-share permission cannot cover a guarantor.
- Reserve atomically under the mandate lock. A receipt, including a replay, never grants dispatch. At execution revalidate the enabled flag, identity, exact terms, total, current grants, pause, vendor consent, deadline, reversible window and remaining exposure. Atomically claim the still-prepared attempt once with a durable provider idempotency key. Fence cancellation against that claim. No safe provider reconciliation means no automatic execution.
- A refund has separate states: reported by the person, requested from the business, and confirmed by Stripe. Show “Refund requested” until Stripe confirms it, and “coming back” only after. While a refund for a standing order is requested and undecided, the server holds that rule’s next orders. This is a rule to build: `reserve_mandate_spend` counts only `none`, `pending_verification` and `authorized` as unresolved, so a payment already captured doesn’t hold anything by itself. A refused refund ends the hold.
- Release only after a fenced cancellation before send or authoritative evidence of full release or refund. A missing processor state, partial refund, elapsed window or customer report alone is insufficient. Never delete or reset financial history to regain allowance.

## 6. Compatibility, hardened SQL invariants & activation gates

### Backward-compatibility verification (required even with all flags off)

Adding columns to `public."UserNotificationPreferences"` changes the row returned by [`hub.js`](../../../backend/routes/hub.js) (`GET /api/hub/preferences`, which runs `select('*')` / `to_json(p)` and spreads `...data`). Even with all four `FeatureFlag` rows disabled, **PR-2 must verify tolerant decoding on currently installed iOS and Android versions and explicitly gate or project unflagged Autopilot preference fields** so legacy clients stay safe.

Every implementation PR must run regression checks covering:
1. Existing installed iOS and Android app versions against the updated backend.
2. Existing notification preferences, quiet hours, and prior opt-outs.
3. Morning and evening briefings (`morning_brief_push_mode` defaults `'push'`).
4. `Today`, `Plans`, and household tasks.
5. Existing business storefront orders (`orders.js`), payments (`orderPayments.js`), and order notifications (`orderEvents.js`).
6. Turning Autopilot flags back off after an account has started using them (preserving Stop, receipts, and recovery on open items).

### Hardened invariants enforced in `20261224053000_autopilot_v2_foundation_restore.sql`

The hardened migration in this PR closes every SQL gap identified during review before merge:

| Requirement | Enforced in `20261224053000` | Remaining service / PR-level gate |
|---|---|---|
| **Explicit weekly opt-in** | `week_plan_enabled` and `week_plan_email_enabled` default `false`. | PR-2/PR-4 require explicit user opt-in and verified destination before any push/email; gate unflagged fields in `hub.js`. |
| **`Needs you` compatibility** | `AgentRequest.origin` widened additively; existing `'nudge'` preserved. | PR-4 emits weekly review as `origin='nudge', kind='week_plan'` (or updates `needsYou.js` atomically in the same PR). |
| **Guest handoff security** | `DeliveryOutcome` adds `occurrence_version`, `reply_session_hash`, `reply_session_expires_at`, `guest_reminder_channel`, `guest_reminder_verified_at`. | PR-4 enforces single-responder lock, CSRF-protected session exchange, and independent channel verification before suppressing sender backup. |
| **Merchant SMS/email consent** | `MerchantInquiry` drops bare `'claimed_business'` and requires `contact_consent_basis` (`explicit_merchant_opt_in` or `wrote_to_us_first`), `contact_consent_scope`, `contact_consent_evidence`, and `contact_consent_at`, plus `merchant_inquiry_guard()` cross-customer lock. | PR-5 verifies live consent provenance and suppression status before outbound contact. |
| **Immutable terms & currency** | `AgentSpendMandate` and `AgentAttempt` carry `currency`; `AgentAttempt` carries `business_id`, `spend_category`, `terms_digest`, `terms_snapshot`, `dispatch_state`, `dispatch_idempotency_key`, `processor_resolution_ref`, `verified_return_cents`; `agent_attempt_freeze_reserved_terms` trigger blocks mutation while reserved. | PR-7 validates live merchant terms & price immediately before reservation and dispatch claim. |
| **Pause, Wallet & replay safety** | `reserve_mandate_spend` locks `AgentSpendMandate`, `UserNotificationPreferences FOR SHARE`, and `AgentPermissionKey FOR SHARE` **before** any replay return, validates frozen terms, `single_guarantor` vs `group_payment_mode`, and active watch/deadlines, and returns `dispatch_claimed = false`. | PR-7 requires `claim_attempt_dispatch` before any provider submission so replays can never double-submit and simultaneous pause/purchase serialize cleanly. |
| **Midnight carryover & strict release** | `reserve_mandate_spend` counts **all unresolved reservations (`processor_payment_state IN ('none', 'pending_verification', 'authorized')`) across every active window** (carrying yesterday's unresolved $6.25 past midnight against today's $10 daily cap). `release_mandate_spend` releases **only** on `dispatch_state = 'cancelled_before_send' AND processor_payment_state = 'none'` OR verified `released`/`refunded` with `processor_resolution_ref` and `verified_return_cents >= reserved_cents`. | PR-7 reconciles merchant acceptance arriving after cancellation via Stripe refund/dispute flows; keeps `autopilot_spend_mandate` off until independently verified. |
| **Financial history delete guard** | `agent_attempt_prevent_unsettled_delete` trigger blocks deletion of `AgentAttempt` rows while `reservation_state = 'reserved'` or `processor_payment_state IN ('pending_verification', 'authorized')`. | PR-7 implements account-deletion workflow that settles/resolves open exposure and retains minimal required financial evidence before removing account rows. |

**Acceptance scenarios for implementation review**

| Race or failure | Required outcome |
|---|---|
| Two household pages, background retry and a changed batch | One canonical task and one effective receipt. Undo preserves later edits and completions. |
| Guest scanner, forwarded link, parallel replies and 6 PM worker | Reads have no effects. One response wins. Exactly one eligible reminder or an explained suppression. |
| Quiet hours, changed route, missing eighth forecast day, revoked membership | No fabricated forecasts, fallback privacy leaks, duplicate pushes or silent relocation. |
| Two offers for the last slot, changed time, withdrawn capacity or late recheck | No duplicate confirmation, stale send or charge. Show who must act next. |
| Midnight rollover with unresolved $6.25, simultaneous pause/purchase, partial refund, or late merchant accept | Unresolved amount stays counted past midnight ($12.50 blocked under $10/day cap); pause serializes with claim; partial refund cannot release cap; late accept triggers reconciliation. |
| Refund requested on a captured order, then confirmed, refused or never answered | “Refund requested” until Stripe confirms. The rule’s next orders wait, with the reason shown. Confirmation or refusal ends the wait, and no answer leads to a dated next step. |
| A skip at 7:27, during submission, at 7:31 before the café accepts, and just after it accepts | The first three cancel once, with no charge. The last is refused and shows what was charged. Accept and cancel can’t both win. |
| A business that hasn’t agreed to be contacted | No inquiry is sent. Offer to call or open its page. |
| Completion without invoice, invoice without completion or unanswered attendance question | Distinct states and no phantom savings or goal credit. |

An existing flag, table, or RPC is no proof of a working product. Verify the real environment across iOS, Android, and Web before enabling any flag beyond internal beta accounts. Never edit applied migrations in place.
