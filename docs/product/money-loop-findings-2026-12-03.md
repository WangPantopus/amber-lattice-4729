# Where paying, invoices and fees were before the money loop (December 3, 2026)

This is the investigation that led to the money loop build ([NEXT_STEPS](../../NEXT_STEPS.md), "Money loop"). It
describes the apps **before** that build: `dev` at 50930bb219, production (master deace937bb) and the store apps
(`ios-v2.2.0`, `android-v2.2.1`, both inside master). The web was walked in a browser against a local backend with
made-up people; the phones were traced in code. The build changed most of what is listed here.

## Three states of the code
- Production and the store apps (iPhone 2.2.0, Android 2.2.1): a person's Wallet with an Invoices list, a business's
  Invoices and Payments screens, fee 15% (10% founding cap), no crew refund, no pay links.
- `dev` since December 3 ("Wave A money", PRs 5685, 5686, 5687, 5690, 5696, 5697): same entry points, plus a business
  "Money" screen (invoices and payment links, statement, people you know, payouts, crew refunds, tips, counter QR)
  that only appears once one of four per-business switches is on (`business_pay_links`, `business_invoice_tips`,
  `business_invoice_refunds`, `business_statement`); all four are off. New on dev even with the switches off:
  an invoice is refused until Stripe's sign-up is finished (409 "Set up payouts for this business before sending
  invoices."), and the fee rule changed (below).
- No launch-cut key hides invoices, payments or payouts (launch-scope flags, call 6). `open_gigs` hides tasks and
  their tips; `plans_paid` (off) hides paying inside Plans.

## Paths (same on dev, production and the store builds unless said)
| | Web | iPhone and Android |
|---|---|---|
| Household: pay an invoice | bell → "Invoice Received" → Pay (2 clicks). Or avatar (top right) → Wallet → Invoices → the invoice → Pay (4). Or Settings → Payments & Payouts → Invoices | notification tap → Pay. Or ☰ → Wallet & Payments (last row under "Your Stuff") → Invoices → the invoice → Pay |
| Household: find old invoices | avatar → Wallet → Invoices (To pay / Paid) | ☰ → Wallet & Payments → Invoices |
| Crew: send an invoice | "Personal ▾" (top left) → the business → Invoices tab → New Invoice | ☰ → My Businesses → the business → scroll to the bottom, "Money & legal" → Invoices → new |
| Crew: Stripe sign-up | the business → Payments tab → Set up payouts (owner only) | the business → "Money & legal" → Payments |
| Fees | "Platform fee $x" on an invoice row, only after it is sent and the row is opened | same |
| Pay a business without an invoice | none (dev: `/pay/<token>` and `/pay/b/<username>` pages exist, switch off) | none |
| Pay a person | none outside tasks (hidden) and paid Plans (switch off) | none |

Seen in the browser: the first screen after sign-in and the sidebar (Place, Today, Pulse, Plans, Mail, Messages,
Connections, My posts, Settings) carry no money word. The business page shows Follow, Message, Endorse. The crew's
inbox conversation with the household has no invoice control. New Invoice shows no fee, no "you get", no payout
timing, and no payout warning; with Stripe unfinished the refusal comes only after pressing Send. After a stand-in
payout row was added locally the $160 invoice went out with "Platform fee $3.20". The household got the bell notice at
once; Today, the chat with the crew and Mail showed nothing (the bill row exists with delivery set for 7:00 the next
morning Pacific). Wallet opens on "Earnings Balance $0.00 / No funds to withdraw" with the Invoices row under it.

## Fee rule (backend/stripe/stripeService.js `priceSale`, services/businessMoney/shared.js `feeBasisFor`)
- Production: every invoice at the business's rate: 15%, or 10% for a founding business; Pantopus pays the card fee.
- dev: an invoice tied to a Pantopus task keeps that rate. Any other invoice (a household that messaged the business,
  which is the Crew Day case) is the business's "own" customer: 2% and the business pays the card fee (2.9% + 30¢);
  0% in a founding business's founding year. The household never pays a fee on top.
- Payout: 48 hours after payment, then Stripe to the bank. Said only on Settings → Payment Settings ("typically up to
  48 hours") and, on dev, on the statement.
- Nowhere public: `/pricing` and `/terms` say nothing about what a business pays. The founding banner says "permanent
  founding status" and no number.

## Small defects seen (not fixed)
- Web, business Payments tab: "Until you set one up, invoice payments go to your personal wallet." False on dev.
- Web, New Invoice: the payout requirement shows only as an error after Send (phones on dev show "Set up payouts
  first" before).
- PR 5711's checklist line says 15% / 10%: true for production, not for dev.
- "Money signals" under Place (web) is about the home, not payments; it is the only "Money" word a person sees.
