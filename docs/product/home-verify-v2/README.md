# Confirm a home without documents

Approved by the founder on December 24, 2026. Everything here is behind one database switch, `home_verify_v2`, off everywhere until the
founder turns it on, staging included. With it off every answer, screen, notice and job is what it was. This is what the server and the
apps were built to. The server is in `backend/services/homeVerifyV2.js`, `backend/services/fastCheck/` and `backend/services/ownerCheck/`.

## 1. What a person sees with the switch on

1. **Someone who lives there.** The verify sheet has one main button, "Confirm I live here". It opens the phone check:
   number, code, answer. A match is verified. No match says "We couldn't confirm this automatically" and offers the
   other ways: ID, at home tonight, a bill, the landlord (and mail, only where a printer is set up).
2. **ID check, new for residents.** Stripe's page: a photo of the ID and a selfie. If the ID's name fits the account and
   its address is this home, the person is verified.
3. **Someone who owns it.** "Confirm with your ID" comes before "Upload a deed". The name on the ID is compared with the
   county's owner of record. Both match: the owner's tools open after 7 days in which nobody at the home objects.
   No match: a document and a person, as today.
4. **The people already at the home** are told when that 7-day wait starts, and can object. An objection stops it and a
   person at Pantopus decides.
5. **At home.** The second reading has to be at night. The apps take it by themselves when opened at home at night, if
   location is already allowed.
6. **After a sale.** When the county records a sale after someone was verified, they are asked if they still live there.

Never, anywhere: "failed", "rejected" for an automatic check, who the owner of record is, whether anyone else is verified
at the home, that somebody objected or who, or which part of a check missed. The home's history counts too: the claimant can
read it, so an objection writes nothing there.

## 2. Levels (unchanged names)

`none`, `added`, `fast` (the Verified mark), `proven` (full proof). A new fast kind, `id`, gives `fast`. For owners, ID plus
title plus 7 quiet days gives `proven` through the existing claim approval. **For everyone else two automatic checks do not
give full proof yet:** the founder agreed to wait for test results. The server only records which kinds have passed.

## 3. Server contract

All routes `verifyToken`, `Cache-Control: private, no-store`, errors `{ code, error }`.

### 3.1 `GET /api/homes/:id/verify-options?v=2`

`version: 2` comes back only when the app sent `v=2`, `home_verify_v2` is on for the person, and `home_fast_verify` and
`home_instant_claim` are on for them. Otherwise the answer is today's, with no `version`. **The apps' only test for the new
screens is `version === 2`.** Store builds never send `v=2` and keep today's answer.

Everything in today's answer, plus:

```
version: 2
primary: 'phone' | 'id' | 'location' | 'document' | null      the main button's check: the first available, in that order
options: [{ id, available, reason, fast? }]                   ids in order: phone, id, location, document, landlord, mail
evidence: [{ kind: 'phone'|'id'|'location'|'document', at }]  kinds that have passed and still stand
night_check: null | { due_at, from_hour: 21, to_hour: 6, time_zone }   a location mark waiting for its night reading
sale_question: null | { sale_date: 'YYYY-MM-DD', answer_by, answer: null | 'still_here' }  section 3.6
owner: null | {
  claim_id: string | null
  state: 'can_start' | 'id_needed' | 'id_processing' | 'checking_title' | 'waiting' | 'person_review' | 'confirmed'
  id_check_available: boolean                                 the ID service and the property records are both set up
  opens_at: string | null                                     'waiting' only: when the owner's tools open
  title: 'matched' | 'no_match' | 'unavailable' | null
  needs_document: boolean                                     a person can't decide yet without one
}
```

`owner` is null unless the person says they own the home (an owner role or an open owner claim). `verified_by` may be `id`.
Unknown ids, kinds and states must be ignored by the apps, never crash them.

### 3.2 ID check for residents

- `POST /api/homes/:id/fast-check/id/start` `{ platform: 'web'|'ios'|'android' }` → `{ verification_url }`.
  Codes: `FAST_CHECK_*` as today, `ID_CHECK_PROCESSING` 409, `ID_CHECK_UNAVAILABLE` 503.
- `GET /api/homes/:id/fast-check/id` → `{ state: 'none'|'started'|'processing'|'try_again'|'verified'|'no_match', level }`.
  Reads Stripe again, so the app calls it on return and every 3 s for up to 30 s while `processing`.
- Return addresses: web `/app/homes?id_check=<homeId>`; phones the existing `/identity-check/done` page.
- Pass rule: Stripe says verified (document and selfie), the ID's name fits the account's (`billCheck.nameMatches`), and its
  address is this home, unit included (`billCheck.addressMatches`). Adults only.
- Limits: 3 new sessions per person per 30 days; `FAST_CHECK_ID_DAILY_MAX` (default 100) a day for everyone.
- Kept: the session's id and state, the result and date. Never the name, address, birth date or document number.

### 3.3 Phone and location, with the switch on for the person

- Phone: the records answer is read under both of Twilio's spellings, `address_lines_match` and `address_line_match`.
- Location: accuracy still at most 50 m; a reading matches within 30 m plus half its accuracy. The first match marks the
  person. It is confirmed only by a match on a later date between 9 PM and 6 AM in the home's time zone, within 14 days.
  A daytime match before then answers `verified`, never `confirmed`.
- A check that passes while another already stands is added to `evidence`; the shown kind doesn't change, except that a location
  mark still waiting for its night gives way to any other check.

### 3.4 Owners

- The app uses the existing `POST` and `GET /api/homes/:id/ownership-claims/:claimId/identity-check`. With no open owner
  claim it first files one with the existing `POST /:id/ownership-claims` (`claim_type: 'owner'`, `method: 'doc_upload'`).
- When the ID is confirmed, the server looks up the title: it sends the property service **only the address**, compares
  the owner names with the name **on the ID** itself, and keeps matched or not, the service and the date. Never a name.
- Matched means the names agree and the ID shows this home, or a middle name agrees too: a name alone can be someone else's.
- Matched, no verified owner, no other open owner claim, no earlier claim of theirs here objected to or turned down, home not frozen
  or disputed: `waiting`, `opens_at` = 7 days after the home was told. Anything else: `person_review`, as today.
- The `GET` identity-check answer gains `owner` in the shape above, so the status screens need one read.
- At `opens_at` an hourly job checks every condition again and approves the claim the way a reviewer's approval does,
  recorded as automatic. If anything changed, it goes to a person.

### 3.5 The people at the home

- When `waiting` starts, every other adult with current access is told once (bell and push), type `home_owner_waiting`,
  link `/homes/:id/owner-notice?claim=<claimId>`. No name is given.
- `GET /api/homes/:id/ownership-claims/:claimId/owner-notice` → `{ state: 'waiting'|'objected'|'closed', opens_at }`. `objected`
  means a person has it now, whatever the reason.
  Only people with current access other than the claimant; anyone else gets 404.
- `POST /api/homes/:id/ownership-claims/:claimId/objection` `{ reason: 'not_the_owner'|'dont_know'|'other', note? (500) }`
  → `{ received: true }`. The wait stops, the claim goes to a person, the admins are emailed. The claimant sees only
  `person_review`. Repeating it answers the same.

### 3.6 After a recorded sale

- A daily job, only for people the switch is on for: the county record for the home (counties that are live) shows a real
  sale dated after the person was verified. It asks once per sale: type `home_sale_question`, link `/homes/:id/dashboard`.
- `POST /api/homes/:id/sale-answer` `{ answer: 'still_here'|'moved_out' }` → `{ level, needs_check }`.
  `still_here` at `fast` keeps the mark once any check passes after the sale (`needs_check: true` until then).
  `moved_out` returns `{ leave: true }` and the app opens the existing leave-this-home step; nothing is removed here.
- No answer in 30 days: a `fast` mark ends. A `proven` person keeps everything and an admin case opens.

## 4. Words with the switch on

Sentence case, no emoji, never "neighbor" or "neighborhood". `{address}` is the home's own line.

- **Sheet.** Title "Confirm you live here". Text "It takes about a minute. We check your name and this address against
  records, only when you ask." While a bill or lease that a person reads is the only way: "A bill or lease works. It needs your name
  and this address, and a person at Pantopus reviews it." Main button "Confirm I live here". Under it "Other ways to confirm".
- **Rows.** "Use my phone" / "We text a code, then check that your name, number and address belong together." ·
  "Use my ID" / "A photo of your ID and a selfie. Your ID needs to show this address." · "I'm at home now" / "We check your
  phone's location once, and once more on another night." · "Use a bill or lease" / "It needs your name and this address." ·
  landlord and mail rows keep today's words. Last row, plain link: "I need to keep my address private".
- **Phone.** "What's your mobile number?" "We text you a code. Then we ask a records service one thing: do your name, this
  number and {address} belong together?" Consent line: "We send your name, this address and your number to Twilio, our
  checking service. It answers match or no match. We keep only that."
- **No match, any check.** Title "We couldn't confirm this automatically". Text "That's common after a move, on a family
  phone plan, or when your ID shows an older address. Nothing changed. Pick another way." Then the ways left.
- **ID.** Title "Confirm with your ID". "Stripe takes a photo of your ID and a selfie to check they match. We compare the
  name and address on it with your account and this home." "We keep yes or no and the date, never your ID or its number."
  Button "Continue to Stripe". Waiting: "Checking your ID. This usually takes under a minute." Try again: "Stripe couldn't
  read that. Try again in good light." Verified line on the done screen: "Your ID shows {address}." Mark: "by ID · {date}".
- **Location, second reading.** "We'll check once more on another night, when you open Pantopus at home between 9 PM and
  6 AM. If that doesn't happen within 14 days, the Verified mark comes off until it does."
- **Owner start.** "Confirm with your ID" / "No deed needed. We compare the name on your ID with the county's owner of
  record." · "Upload a deed or tax bill" / "A person at Pantopus reviews it." Consent: "Stripe checks your ID. We send only
  this address to a property-records service and compare the owner's name ourselves. We keep yes or no, never the name."
- **Owner waiting.** Title "You're confirmed as the owner of record". "Your owner tools open on {date}. We tell anyone on
  Pantopus at this home. If nobody objects, there's nothing else to do." The same words for everyone: they never say whether
  anyone is there. Checks shown: "ID confirmed", "Name matches the county record", "Opens {date}".
- **Owner, no match.** "We couldn't match your name to the county record. That's common with a trust, a company or a recent
  sale. Add a deed, closing statement or tax bill and a person will review it." Button "Add a document".
- **Owner, with a person.** "A person at Pantopus is looking at this. We'll tell you when it's done."
- **Notice to the home.** Title "Someone confirmed they own your home". Body "Their ID matches the county's owner of record
  for {address}. Their owner tools open on {date}. Tell us if that isn't right." Page: the same words, buttons "That's
  fine" (closes the page) and "This isn't right". Reasons: "They don't own this home", "I don't know anything about this",
  "Something else". After: "Thank you. We stopped it, and a person at Pantopus will look." Opened again, by anyone, in state
  `objected`: "A person at Pantopus is looking at this." It never says that someone objected.
- **Sale question.** "County records show this home was sold on {date}. Do you still live here?" Buttons "Yes, I live
  here", "I moved out". After yes at `fast`: "Confirm once more to keep your Verified mark."
- **Private address page** (opening it records nothing and makes no request): title "Keeping your address private".
  "Some people need their address kept out of records checks, for example in an address confidentiality program. Don't use
  the phone, ID or location checks. A lease or bill works. When you add it from here, only a person at Pantopus reads it. You can
  cover the account numbers. You can also write to help@pantopus.com. You don't have to tell us why." Button "Add a lease or bill":
  the existing upload with `read_by=person` in its form, which is never read automatically, nor is any document
  added to that claim later (the server sees to that). The choice is kept on the device only.

## 5. Left out on purpose

Wallet licences (Apple and Google must approve first, and neither Washington nor Oregon has one), bank links, voter files,
Melissa, LexisNexis, Whitepages and other people-search companies, full proof for non-owners from two automatic checks, a mailed
notice while there is no printer.
