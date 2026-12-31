# Draft: moving to another open day asks for `hold_attempts` too

A draft to be read. No number, applied nowhere, no pull request.

**Only after #8080** (`20261229400820` and `20261229400821`, both unchanged), **and only together with its caller's line,** commit `5ee75deee43171a4e8d8a1f6b1d1b60bdb9f2868` on `claude/crew-day-move-hold-attempts`. The function's list of values changes, so the older call would no longer find it. Moving to another open day stays switched off until both are in.

| File | SHA-256 |
|---|---|
| `DRAFT-a-crew_day_move_hold_attempts.sql` | `0f4f15f02a696f1f8ce61bcd132766059bf877f0f78c7e2608d6e83cf5d6f50c` |
| `way-back.sql` (for this one and for the draft about `updated_at` together) | `65091b849e62c279885dfdf4fa8bf98132da9cfcb2c8b781d9c522814fc547ce` |

**What it does.** `crew_day_booking_move` moved a visit if its `updated_at` was still the one that was read. Two servers can leave the same one, so a card that took its turn in that moment could be moved over. `hold_attempts` goes up by one with every such turn, and the move asks for both now. It is 820's function word for word but for that line and the new value. No table, column or row is touched.

**Played** on an empty Postgres 17.6 with every migration of `dev` at 85b1702cc6 and 770, 820 and 821: 18 checks.
- Without it, a card's turn with the same stamp is moved over. With it the answer is `changed` and nothing is written; also for a higher number, for null, and while the move waits for the card.
- 40 times at once: a card's turn or the move, never both.
- The function with four values is gone. `anon` and `authenticated` are refused.
- The migration check passes, and `plpgsql_check` finds nothing. The way back gives the old schema byte for byte.

**Not checked:** a hosted database; plays with two servers at once since this draft. **Still owed:** one clean full run of the backend tests on the caller's line. Three runs under heavy load had 5, 7 and 4 failures of 6,657, each time in other files.
