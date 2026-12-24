# The cost of a useful day

Open the [monthly model](./05-unit-economics-calculator.html) locally. All amounts are USD assumptions. No provider rate, conversion rate, partner access, integration or willingness to pay is verified by this design. Replace the inputs with invoices and observed cohorts before a spending decision.

## Price an ordinary routine first

Choose **Everyday** or **Recovery** in the calculator. Both replay **Coffee alone** in the separate March coffee fixture from the [walkthrough](./04-prototype-v2.1.4.html). This deliberately tests a frequent, small order with no assumed revenue. No other purchase, outcome or app session is bundled into it. The optional household overlay has other activities and costs. Price those independently before evaluating its useful-day total.

| March assumption · one solo household | Everyday | Recovery |
|---|---|---|
| Weekdays at home | 23 weekdays less 3 away = 20 | 20 |
| Exceptions | Commute canceled, café unavailable, over cap | Same three, plus one unknown result and one paused day |
| Verified collection days / days without an app open among them | 17 / 17 | 15 / 15 |
| Required notices / incremental checks | 17 / 20 | 16 / 21 including reconciliation |
| Customer purchases settled | $106.25 | $93.75 |
| Processing and incremental provider checks and notices | $8.18 + $0.37 | $7.22 + $0.37 |
| Base variable cost plus support | $0.07 + $0 | $0.07 + $4 |
| Incremental spend / useful household day | $8.62 total · $0.51 per day | $11.66 total · $0.78 per day |

The assumed customer pays $6.25 per collected order. The model deliberately assigns Pantopus 2.9% of the total plus $0.30 per settled payment, zero commission, $0.01 per extra check or notice, and $30/hour for support. Recovery assumes eight minutes of help and authoritative release of the unresolved attempt without a fee. Enter any actual loss or unrecovered fee under disputes. Change processing to zero when the provider bears it. Round for display only. Test the actual agreement before choosing a payment route.

Monthly incremental cost adds household count × (extra checks × cost per check + required notices × cost per notice + collected small orders × processing per order). Small-order receipts use only the commission. Enter background model and messaging costs once. Keep small orders out of completed bookings. Useful days only change the cost denominator. Count each household date once with verified evidence. A day without an open can still contain several notices. Run separate cases for different household patterns before weighting by observed cohort mix.

**Decision.** If a frequent order loses money, test a direct merchant checkout, a lower-cost reminder, or a different routine. Never inflate the apparent value with order volume or rank businesses by commission. Compare provider labor, support per incident and renewal after repeat fulfillment.


## Compare the free reminder pilot

Five active solo households, no sales, a modeled $0.07 of variable cost per active person and no incremental fixed costs imply **$0.35 incremental monthly spend**. The same example allocates $1,500 of overhead and $16.50 of fixed email cost, giving **−$1,516.85**. These are different decisions. If the email plan is new, move its amount into extra fixed spend rather than counting it twice.

The $0.35 omits the largest likely pilot cost. Enter 15 support minutes per household and $30 per hour and the total rises to **$37.85**. Log founder minutes even if nobody draws a salary. Track cost per resolved occurrence and per household returning for the same routine or a different task. With zero outcomes report the spend and no ratio.

## What moves the model

| Input | Calculation and uncertainty |
|---|---|
| People and households | One subscription per paying household including solo. Round household count × paid share for this month. One paid seat per subscription, other members at the free rate. Reprice if everyone receives paid usage. |
| Household receipts | $10 blended monthly equivalent × (1 − 10.2% fee). Suggested $11.99 monthly or $99 yearly is a later test. Annual cash timing and actual channel mix need separate modeling. |
| Business receipts | $79 × (1 − 3.3%) before direct cost. Later test $149 for larger operations. Enter actual billable businesses. Keep count fixed unless a supply growth assumption is deliberate. |
| Direct cost | Lean model assumptions per free person, paid seat and business are $0.04, $0.18 and $0.24. Higher-cost alternative is $0.24, $1.05 and $1.45. Messages add $0.03, $0.16 and $0.55. One included card at $0.65 per paid household is editable. |
| Completed jobs | Jobs per 1,000 active people × people / 1,000 × (ticket × (take rate − processing rate) − fixed fee). At $230, 12% and 3.1% this is **$20.47**. No artificial margin floor. |
| Other transactions | Completed bookings × $11.50 illustrative net. Enter incremental card and travel net per 1,000 separately. Exclude the included card, pass-through spend, unfilled holds, cancellations and duplicate commissions. |
| Support and loss | Add minutes × hourly rate / 60 plus refunds and disputes per active household. Churn illustrates paying households remaining next month with no replacement. It does not change this month’s receipts. |

Monthly contribution equals net receipts less direct costs, support and disputes. Operating result deducts fixed spend. Incremental spend includes direct costs and extra fixed spend, excluding baseline overhead. Break-even uses expected fractional paid share and constant people per household. Fixed business contribution offsets fixed costs. In proportional mode business contribution scales per household instead. No finite growth target covers a positive gap at zero or negative incremental margin.

## Sanity checks

| Scenario | Active households / people | Paying households / businesses | Jobs / bookings / extras per 1,000 | Monthly operating result |
|---|---|---|---|---|
| Pilot | 5 / 5 | 0 / 0 | 0 / 0 / $0 | −$1,516.85 |
| Free at scale | 2,000 / 2,000 | 0 / 0 | 0 / 0 / $0 | −$1,656.50 |
| Careful | 2,000 / 2,000 | 42 / 7 | 7.5 / 19 / $88 | +$131.29 |
| Same usage without business subscriptions | 2,000 / 2,000 | 42 / 0 | 7.5 / 19 / $88 | −$397.93 |

Higher activity changes jobs, bookings and extras to 30, 75 and $350. Hopeful also assumes 15% of households pay and 40 paying businesses. Neither is a forecast. A download-to-paid benchmark cannot establish active-household conversion. Seven accounts in a small market can reverse the sign of the result. Even one extra support minute per household at $30/hour costs $1,000 at that scale.

## Pricing and safeguards for later review

- Keep the complete first task, handoff, correction, receipt, basic weekly review and guest reply free. Test paid convenience only after week-eight retention. Candidates include longer watches, multi-step plan recovery and a monthly goal. Set costed limits before promising unlimited usage.
- Keep a free listing and replies. Ask businesses about paying for measurable recovered capacity, receptionist work and recurring administration. Never sell placement or make a booking contingent on account creation.
- Check actual [model routing](../../../backend/config/anthropic.js), [budgets](../../../backend/services/ai/assistantBudget.js), email tiers, SMS segments, printing and processor fees. Start with deterministic schedules and templates. Cap background calls separately, spread bursts, degrade to plain text and record cost by completed job. Don’t change a model ID from a spreadsheet.
- **Small-ticket tenders (no forced $25 Wallet wall):** On a $6.25 coffee, an assumed 2.9% + $0.30 costs about $0.48 only when Pantopus pays processing at 0% commission. Pantopus's existing pricing and tender stack ([`stripeService.js`](../../../backend/stripe/stripeService.js) `basis: 'own'` vs. `'pantopus'`, [`orderPayments.js`](../../../backend/services/businessCommerce/orderPayments.js) `pay_at_pickup`, loyalty punch cards, and merchant gift cards) already supports multiple ways to price small orders without forcing a customer to pre-fund a wallet before their first coffee. Evaluate observed economics across existing tenders before introducing any tender restriction.
- Before investment add acquisition, taxes, chargebacks, fraud, provider minimums, local supply labor and retention by cohort. Model realized recurring subscriptions separately from transaction volume.
