# Pantopus Autopilot — AI, SMS, Mail & Stripe Unit Economics & Break-Even Model

> **Date:** December 23, 2026 · **Grounded in:** [`anthropic.js`](../../../backend/config/anthropic.js), [`stripeService.js`](../../../backend/stripe/stripeService.js), [`assistantBudget.js`](../../../backend/services/ai/assistantBudget.js), and verified 2026 provider rates  
> **Live Interactive Calculator:** Open [05-unit-economics-calculator.html](./05-unit-economics-calculator.html) in any browser to try other numbers. It opens on the careful case.

---

## 1. Verified 2026 Provider Cost Stack

| Provider / Rail | Current Pantopus Config | Verified 2026 Unit Rate | Key Cost Lever |
|---|---|---|---|
| **Claude Sonnet 5.5** *(interactive chat, multi-tool planning)* | `ANTHROPIC_CHAT_MODEL` in [`anthropic.js`](../../../backend/config/anthropic.js) | **$2.00 / MTok** input · **$10.00 / MTok** output · **$0.10 / MTok** cache read · **50% off** Batch API | System-prompt caching cuts repeated prompt reads by **95%** (`$2.00 → $0.10`). |
| **Claude Haiku 5.5** *(background briefs, `Your Week`, email extraction, Business Twin Q&A)* | Set `ANTHROPIC_DRAFT_MODEL=claude-haiku-5-5` *(currently defaults to Sonnet)* | **$0.10 / MTok** input · **$0.50 / MTok** output (≤100K) · **$0.01 / MTok** cache read · **50% off** Batch API | **20× cheaper than Sonnet 5.5.** Single highest-leverage margin optimization in the entire stack. |
| **Twilio US SMS (A2P 10DLC)** *(zero-pitch `/m/reply`, friend polls, urgent alerts)* | `TWILIO_*` in `.env.example` | **$0.0083** base + **$0.0035–$0.0045** carrier fee ≈ **$0.013 / segment** (**$0.026** for 2-segment link text) + **$1.15/mo** per number | Use push notifications for app users ($0); reserve SMS strictly for unclaimed merchants & non-Pantopus guests. |
| **Postmark (Outbound + Inbound)** *(`u-<token>@in.pantopus.com` forwarding)* | `SMTP_HOST=smtp.postmarkapp.com` | **Pro Plan: $16.50 / mo** for 10,000 emails (**$0.00165 / email**); inbound processing included on Pro+ *(Basic $15 plan excludes inbound)* | Upgrade from Basic → Pro ($1.50/mo delta) to unlock the entire personal forwarding inbox rail. |
| **Lob (Physical Mail & Cards)** *(address verification & postal cards)* | `LOB_API_KEY` (`MAIL_CARD_PRICE_LOB=0.905`) | **Developer ($0/mo):** $0.909/postcard, $0.834+/letter · **Startup ($260/mo):** $0.649/postcard | Stay on Developer ($0 base) until volume crosses **1,000 physical pieces/month** (`$260 ÷ $0.26 = 1,000`), then upgrade to Startup. |
| **Stripe Card Processing** | [`stripeService.js`](../../../backend/stripe/stripeService.js) | **2.9% + $0.30** per card charge | **CRITICAL:** On tickets `<$25` (like $6.25 coffee), the $0.30 fixed fee = **7.7% effective drag**. See fix in §3. |
| **App Store / Play Subscriptions** | iOS / Android IAP vs. Web Stripe | **15%** (Apple/Google Small Business Program under $1M/yr; 30% above) vs. **2.9% + $0.30** on web | Bill **Business Twin Pro** strictly via Web Stripe (B2B = **96.7% net**); offer annual web checkout for households alongside mobile IAP. |

---

## 2. Per-User Monthly COGS (Why Deterministic + Haiku 5.5 Routing Wins)

The difference between a **healthy ~88% gross margin** and an **AI cost blowup** is one engineering rule: **95% of background watch checks (weather, slot counts, price caps, deadlines) run in pure Node/Postgres ($0 LLM); Haiku 5.5 writes short briefs/extractions; cached Sonnet 5.5 runs only interactive complex turns.**

| User Archetype | Monthly Activity Profile | Naive All-Sonnet (No Cache) | **Engineered (Haiku 5.5 Draft + Cached Sonnet + Deterministic Watches)** | SMS + Postmark + Infra | **Total Direct COGS / mo** |
|---|---|---|---|---|---|
| **1. Casual Free User** | 8 briefs/weeks, 3 chat turns, 0 SMS | $0.16 | **$0.03** | $0.02 | **$0.05 / mo** |
| **2. Active Free Non-Homeowner** | 20 briefs, 4 `Your Week`, 8 chat turns, 2 SMS polls | $0.48 | **$0.10** | $0.08 | **$0.18 / mo** |
| **3. Paid Autopilot Member (Avg)** | 25 briefs, 4 `Your Week`, 10 forwarded emails, 6 watches, 12 Sonnet turns, 4 SMS | $0.95 | **$0.16** | $0.16 | **$0.32 / mo** *(+$0.75 if 1 physical card included → **$1.07/mo**)* |
| **4. Heavy Power User (Top 5%)** | Daily briefs, 4 `Your Week`, 20 forwards, 10 watches, 35 Sonnet turns (multi-tool), 10 SMS | $2.35 | **$0.48** | $0.30 | **$0.78 / mo** *(>90% margin on $11.99 sub)* |
| **5. Paid Business Twin Pro** | 30 overnight digests, 60 Haiku customer Q&A/quotes, 15 Sonnet turns, 25 SMS | $1.45 | **$0.24** | $0.55 | **$0.79 / mo** *(~99% margin before Stripe on $79/mo)* |

> **One line in `.env`, after a comparison:** `ANTHROPIC_DRAFT_MODEL=claude-haiku-5-5` makes background work about 20× cheaper per token. System prompts are already cached (`systemBlocks` in `llm.js`), and the Batch API would halve the scheduled Sunday work. The same setting also moves the post check, listings and other drafts to Haiku, so compare its answers with Sonnet’s on the same inputs first.

---

## 3. Transaction-Level Unit Economics — & The $6.25 Coffee Trap

Using Pantopus's real fee engine in [`stripeService.js`](../../../backend/stripe/stripeService.js) (`basis: 'pantopus'` = **10% founding / 15% standard**, card fee borne by Pantopus):

| Vertical & Ticket | Gross Sale | Pantopus Fee Rate | Gross Platform Fee | Stripe Fee (2.9%+$0.30) | **Net Profit to Pantopus** | Economic Role |
|---|---|---|---|---|---|---|
| **Coffee Pickup ($6.25)** *(Current default)* | $6.25 | 10% founding | $0.62 | **−$0.48 (7.7%)** | **+$0.14** *(negative if rate <7.7%)* | **Trap if paid per-cup by card** |
| **Coffee Pickup ($6.25)** *(Fixed via Wallet Load or Business-Pays-Card + $0.35 fee)* | $6.25 | $50 Wallet load (3.5% amortized) OR $0.35 flat | $0.35–$0.62 | −$0.22 (amortized) or $0 | **+$0.35 – $0.40** | **Daily habit & retention hook** |
| **Group Dining Confirmation** *(7 seats @ Tidewren / dinner)* | $180 | $3.00 flat booking fee *(or 5%)* | $3.00–$9.00 | $0 *(billed to merchant invoice)* | **+$3.00 – $8.50** | **High-frequency local habit + B2B conversion** |
| **Golf Foursome / Empty-Slot Drop** *(4 × $49)* | $196 | 12% empty-slot fill | $23.52 | −$5.98 | **+$17.54 (8.9% net)** | **High-margin perishable inventory** |
| **Solo Home Service / Dispatch** *(gutters, HVAC, cleaning)* | $220 | 10% founding → **15% std** | $22.00 → **$33.00** | −$6.68 | **+$15.32 → +$26.32** | **Core marketplace profit engine** |
| **4-Home Autonomous Crew Day** *(4 × $155 = $620 GMV)* | $620 | 10% founding → **15% std** | $62.00 → **$93.00** | −$19.20 *(4 holds)* | **+$42.80 → +$73.80** | **Super-engine: saves homes $75/ea + ~$74/afternoon** |
| **Physical Postal Card** *(a-la-carte $3.99)* | $3.99 | Direct sale | $3.99 | −$0.42 − $0.91 Lob | **+$2.66 (67% net)** | **Emotional wedge + holiday spikes** |
| **Weekend Hotel / Travel Booking** *(Partner API 8%)* | $800 | 8% partner commission | $64.00 | $0 *(partner processes card)* | **+$64.00 (~99% net)** | **High-ticket upside in Phase 5** |

> **Small-Ticket Card Guardrail (Locked Before Phase 3):** Never let Pantopus absorb Stripe's `2.9% + $0.30` on `<$25` storefront orders (`coffee`, `bakery`, `small hardware`). Use either: (1) **Pre-funded Pantopus Wallet / Merchant Gift Card** (already built in [`orderTender.js`](../../../backend/services/businessCommerce/orderTender.js) — one $50 load cuts card fee from 7.7% to 3.5%), or (2) **business-borne card fee + modest flat platform fee ($0.35–$0.50)** on small tickets.

---

## 4. Recommended Pricing Architecture

### Consumer Tiers (Homeowners & Non-Homeowners Alike)
| Tier | Price | What's Included | Net Monthly Contribution / Paid Sub |
|---|---|---|---|
| **Free** | **$0** | Full Pantopus app (Today, Place, Mail, Pulse, Plans, Business directory, Dispatch quotes), Morning Brief, `Your Week, Handled`, 2 active `On it` watches, manual 1-tap actions. | Direct COGS ~$0.05–$0.18/mo (funded by Crew Day / service / booking commissions). |
| **Pantopus Autopilot** *(Household or Solo)* | **$11.99 / mo** or **$99 / yr** ($8.25/mo) | Unlimited active watches, **My Ideal Month** outcome subscriptions, **Automatic Plan B**, **Reverse Local Commerce**, **Personal Forwarding Inbox**, **Practice Mode + Dynamic Veto Rules**, household fairness routing, plus **12 included physical card stamps/yr**. | **$9.67 / mo** (monthly) or **$6.31 / mo** (annual) after blended App Store/Web fees (~10.2%), AI/SMS ($0.32), and 1 avg physical card ($0.75). One $75 Crew Day saves ~9 months of subscription cost. |

### Business Tiers (Local Shops, Golf Courses & Contractors)
| Tier | Price | What's Included | Net Monthly Contribution / Paid Biz |
|---|---|---|---|
| **Free Business Page** | **$0 / mo** | Claimed listing, zero-pitch `/m/reply/:token` requests, standard Business Mode storefront/invoices/quotes. Pay **only** transaction fee when Pantopus brings a completed sale. | Zero barrier to supply growth. |
| **Business Twin Pro** | **$79 / mo** *(Solo/Café/Crew)* · **$149 / mo** *(Multi-bay Golf / Multi-crew)* | Overnight AI receptionist, automated cancellation & empty-slot drops, **Reverse Commerce** demand matching, automated **Crew Day** route bundling, repeat-customer win-back, and priority verified placement in **Pantopus MCP**. | **$75.66 / mo** (at $79 via Web Stripe, **95.8% net margin**). Could pay for itself with one extra job, if Pantopus brings one. |

---

## 5. Break-Even, in Three Cases

None of these sales are measured. The first version of this page used only the hopeful case and called it conservative. It isn’t, so all three are shown, and **plans should use the careful one** until real numbers replace it.

Per 1,000 monthly active users and about 60 local businesses:

| | Hopeful | Published conversion rates | Careful |
|---|---|---|---|
| Members paying ($8.33 net each) | 150 (15%) | 21 (2.1%) | 21 (2.1%) |
| Businesses on Twin Pro ($75.66 net) | 20 (a third) | 3.6 (6%) | 3.6 (6%) |
| Home jobs a month ($22 net) | 30 | 30 | 7.5 |
| Bookings a month ($11 net) | 75 | 75 | 19 |
| Cards and travel | $350 | $350 | $88 |
| Free members’ running cost | −$85 | −$98 | −$98 |
| **Net a month** | **$4,513** | **$2,184** | **$808** |

| To cover each month | Hopeful | Published conversion rates | Careful |
|---|---|---|---|
| **$1,500** (servers and services) | 330 active users | 690 | 1,860 |
| **$40,000** (a team of 3–4) | 8,900 | 18,300 | 49,500 |
| **$140,000** (a team of 10) | 31,000 | 64,100 | 173,200 |

**Where the rates come from**
- **2.1%:** the median share of downloads that pay within 35 days in apps with a free version ([RevenueCat, 2026](https://www.revenuecat.com/state-of-subscription-apps)). It is a share of downloads, not of active users, so the real figure could be higher once people stay.
- **6%:** our own arithmetic from Yelp’s published figures on claimed businesses that pay for ads, in the December growth report.
- **Jobs and bookings:** guesses in every column. The careful case takes a quarter of the hopeful one.

**What this leaves out:** refunds, support, disputes, and members who leave. RevenueCat’s median keeps 28% of yearly and 8% of monthly subscribers after a year, so a member’s first year is not every year.

**What follows from it:** the subscription doesn’t carry the company early. Don’t charge people before week-eight numbers show they stay.

---

## 6. Hard Financial Guardrails to Bake Into Code

1. **Enforce Model Tier Split in Code:** Route all background jobs (`brief.js`, `weekPlan.js`, `inboundAutopilot.js`, `merchantInquiry.js`, Business Twin Q&A) strictly to `DRAFT_MODEL` (`claude-haiku-5-5`) with prompt caching + Batch API where non-urgent. Reserve `CHAT_MODEL` (`claude-sonnet-5-5`) for active user chat turns.
2. **Per-User Hard AI Ceiling (Already in [`assistantBudget.js`](../../../backend/services/ai/assistantBudget.js)):** Keep per-user daily caps (e.g., Free = 15 chat turns + 4 background calls/day; Paid Autopilot = 100 chat turns + 12 background calls/day) so no runaway loop or abuser can burn more than ~$1.50/mo per user.
3. **Small-Ticket Payment Floor:** Enforce `cardFeeBorneBy = 'business'` or Wallet/Gift-Card tender on any storefront order `<$25` so Pantopus never runs negative net margin on small tickets.
4. **SMS Guard:** No text goes to a business that hasn’t agreed first, and a business with no account has one open request at a time across all customers (both enforced in Postgres: `merchant_inquiry_contact_consent`, `merchant_inquiry_guard`). Cap texts at `max 10 SMS/user/month` on Free (30 on Paid).
5. **Lob Tier Trigger:** Stay on Lob Developer ($0/mo) until monthly physical mail exceeds 1,000 pieces, then switch to Startup ($260/mo, saving $0.26/piece).
