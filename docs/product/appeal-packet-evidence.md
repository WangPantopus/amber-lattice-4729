# When the Tax appeal packet may be sold

Decided by the founder on December 26, 2026: if there isn't enough evidence for a home, we don't take the money. This page has the
rule for places whose boards go by sales (Clark County, WA first), what it was measured on, and what it leaves. The code is
`sold` and `strongEvidence` in `backend/services/propertyRecords/similarHomes.js`, and `facts` in `backend/services/appealPacket.js`.
Counts only here: no real home is named.

## The rule

A sale counts only when the sold house is like the home on every line the county's file has: same assessment area and kind, within 15% of
its living area, 50% of its lot, 10 years of its age, one grade of its construction quality and one bathroom, in the same condition, with
as many stories, and with a basement only if the home has one (a finished one only if the home's is). It sold alone, within a year of January 1, and the county doesn't mark
the sale as other than market value. The closest come first, by all of that and the date. The price has no part in the order.

The packet is offered only when all of these are true:

1. There are three such sales or more.
2. Each of the three closest sold for less than the county's value of the home, both as it stands and per square foot.
3. The middle one of the three is more than 5% less, both ways.
4. At least two of the three are of the home's grade or better. A plainer house selling for less proves nothing.
5. All the close sales together (up to ten) put the county's value more than 5% too high.
6. The home's own sale near that day, if there was one, wasn't at the county's value or more.
7. The county values it above similar homes on its street. Boards in Washington don't count this. It was in the rule before, and whether to
   keep it is the founder's to decide.

## What it was measured on

Clark County's file of December 22, 2026. For each value year, 2024 to 2026, the rule was asked about houses that sold later that year,
with only other houses' sales until June 20 to go by, as an owner filing in June would have them. Then its answer was set beside what the
house really sold for.

| Houses that sold | How many | Sold for less than the county's value | 5% less or more |
|---|---|---|---|
| All of them | 15,994 | 19% | 8% |
| Offered by the rule until December 26 (typical price of ten sales, 5%), without the street | 1,791 | 30% | 13% |
| Offered by the rule above, without the street | 43 | 63% | 49% |

So the old rule was only a little better than chance. The new one is right far more often, but not always, and 43 houses is a small number:
the 63% could be anything from about half to three quarters. A higher bar than 5% didn't do better. The words must never say that an owner
will win.

## How many homes it leaves

Of 156,113 houses, with the county's 2026 values:

| | With sales until June 20 | With the whole year's sales |
|---|---|---|
| Have three close sales | 67,075 | 74,114 |
| The sales are strong evidence (1 to 6) | 366 | 545 |
| Also above their street (7): offered today | 83 | 127 |

## Do it again

Every year, once the new values are in, and before switching on another county: the same test on that county's own file. A county whose
worksheet hasn't been read (`filing` in `backend/data/appealPrograms.js`) sells nothing, whatever the switch file says.
