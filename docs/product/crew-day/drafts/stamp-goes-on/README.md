# Draft: a visit's and a day's `updated_at` always goes on

A draft to be read. No number, applied nowhere, no pull request. It needs nothing that isn't on `dev`.

| File | SHA-256 |
|---|---|
| `DRAFT-b-crew_day_stamp_goes_on.sql` | `47b2e64a2fd700534a0e4cd470edec73fb5c78ae9faf421b190b9e304d90bc04` |

**What it does.** One function and one trigger each on `CrewDayBooking` and `CrewDay`. A write that sets `updated_at` to the same or an earlier time than it found leaves the old one and a microsecond. So of all who read the same row, only one gets through. No table, column, index or row is touched.

**Only for a write that names `updated_at`** (`BEFORE UPDATE OF updated_at`), not for every update. `quietPatch` in `money.js` claims a card without touching the stamp on purpose, and ten more writes don't name it either. With a trigger for every update, a crew's report was refused because the hourly run had looked at the card, or because the home had opened its page.

**Played** on an empty Postgres 17.6 with every migration of `dev` at 85b1702cc6 and the four that were still waiting (770, 820, 821 with 670 below them): 43 checks, both tables, through SQL and REST.

| Scene | Without | With |
|---|---|---|
| Two servers in one millisecond, late write | goes through | refused |
| A clock behind puts the old stamp back, late write | goes through | refused |
| Frozen while five others wrote | goes through | refused |
| 40 at once on one read | more than one | exactly one |
| Waited for another's transaction | goes through | refused |
| `now()` of an older transaction | stamp goes back | stays ahead |
| 60 in a row, each with the answer's stamp | 0 refused | 0 refused |
| Later stamp | kept as sent | kept as sent |
| Doesn't name it; `ON DELETE SET NULL` | stays | stays |
| Rolled back | old stamp, reader may write | the same |

- No caller compares with a stamp that it only sent: 51 conditions read, and played with a form that shifts every stamp, on the real server.
- Rights as for the other functions. The migration check passes, and `plpgsql_check` finds nothing.
- With another write in the way it gives up after 5 seconds and leaves nothing behind.

**To know.** The stamp of a clock that is ahead stays ahead until the real time has caught up. Conditions stay right; what goes by age, such as a yes that wasn't finished after 5 minutes, starts later by as much.

**The way back,** tried, gives the old schema byte for byte, at any time:

```sql
DROP TRIGGER crew_day_stamp_goes_on ON public."CrewDayBooking";
DROP TRIGGER crew_day_stamp_goes_on ON public."CrewDay";
DROP FUNCTION public.crew_day_stamp_goes_on();
```

**Not checked:** a hosted database; plays with two servers at once since this draft.
