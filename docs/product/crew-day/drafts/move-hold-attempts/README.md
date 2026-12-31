# Draft: moving to another open day asks for `hold_attempts` too (third revision)

A draft to be read. No number of its own. The second revision (`b188063172c8fc9749be6a537701fb3005f4ab5d25c5944d58e9efdf91d8d26d`) was approved as `20261229401120` and stands in #8359. This one differs from it in two locks and a comment.

**Why.** Each line of a visit's history (a message, a note, a yes) holds the visit and then its day for its foreign keys, `FOR KEY SHARE`. The move locks the days first and the visit second, `FOR UPDATE`, which has to wait for those. So the two can wait for one another, and the database ends one of them. Seen on two real servers: 3 of 25 simultaneous rounds ended with "deadlock detected" and an error for the home. Nothing was moved or held wrongly. In a fixed sequence it was the history line that was lost.

**The change:** `FOR NO KEY UPDATE` for both days and the visit, as `20261229400821` does for the same reason. It still keeps out every other writer, and lets a line that only points at the visit pass. The move changes no key.

**Played:** in the fixed sequence one of the two is ended with `FOR UPDATE`, and both go through with this. All 43 checks on the empty database are right. 40 simultaneous rounds on two real servers had no deadlock; the approved version had none in 40 either that time, so those rounds alone prove nothing.

## What the second revision repaired

**The gap.** The claim to hold a card (`claimHold` in `money.js`, on `dev` today) asks for `hold_attempts` alone, not for `updated_at`. The first revision moved a visit without raising that number. So the run that places holds could read a visit on its old day, the home moved it to a day far ahead, and the run then held its card at once. Played on a real server: it did. #8308 closes the same gap for a new date by letting every move raise the number.

**The change, two lines of SQL text and a comment:** the move raises `hold_attempts` by one in the same write. Nothing else differs from the first revision.

**Only after #8080** (`20261229400820` and `20261229400821`, both unchanged). Moving to another open day stays switched off until this file and its caller are in. The caller: `5ee75deee43171a4e8d8a1f6b1d1b60bdb9f2868` with `d05c2c1875bed5f732690ce78342a7c1d6725851` on top, both on `claude/crew-day-move-hold-attempts`.

| File | SHA-256 |
|---|---|
| `DRAFT-a-crew_day_move_hold_attempts.sql` | `9760f553f817fdbf5454a8fc909c58c267f4b7d1e97c07e3032cb18dd5b7171e` |
| `way-back.sql` | `5bf23816beb86b0bbf74dea36b5f70e01067200b42582608d765e322526fd2af` |

**What it does.** `crew_day_booking_move` moved a visit if its `updated_at` was still the one that was read. Two servers can leave the same one, so a card that took its turn in that moment could be moved over. `hold_attempts` goes up by one with every such turn, and the move asks for both now.

**What changed since the first draft**
- **Nothing is dropped.** The function with four values keeps its signature and rights, and always answers `changed`: an older server moves nothing, and hears an answer it knows.
- **A second function with five values does the work.** A missing booking, stamp or attempt answers `changed`.
- **After the locks everything is read anew:** the visit, the day it leaves and the day it goes to, each with an answer when it isn't there (`changed`, `changed`, `closed`). A visit that went to a third day while the move waited answers `changed`, because that day isn't locked.
- **The caller sends the attempt it read** and refuses before it writes anything when it has none. It never puts a zero in its place.

**Played on an empty Postgres 17.6** with every migration of `dev` at 85b1702cc6 and 770, 820 and 821: 40 checks through SQL and REST, the new one being that a claim which asks for the old number alone gets nothing after a move.

| Scene | 820 | Revised |
|---|---|---|
| A card took its turn, same stamp | moves over it | `changed` |
| It went to a third day while the move waited, same stamp | moves it on from there | `changed` |
| Its day was deleted while the move waited | moves it | `changed` |
| The visit was deleted while the move waited | | `changed` |
| Attempt lower, higher, zero or missing | | `changed`, nothing written |
| The other day is missing, closed, full, or its own | | `closed`, `closed`, `full`, `closed` |
| Four values, everything fits | moves | `changed`, nothing written, no error |
| 40 times at once: four values, five values, a card's turn | | the four never move; never a move and a turn |
| 20 times at once: five values to two different days | | exactly one moves |

In each scene that waits, the database showed the call blocked on the lock before anything else was done. `anon` and `authenticated` may call neither function. Run twice, the file stops and changes nothing. The way back gives the old schema byte for byte, and after it the file goes through again.

**Played on a real server with this revision:** a run that read the visit on its old day, then the move, then the run goes on. It asks no card; with the first revision it held one. The plays of the move with and without a tap's number are clean too.

**Played with an old and a new real server on one database** (with the first revision, which answers the same): 9 checks.
- Before the file, the new server answers with an error, moves nothing and uses no attempt; the old one moves as before.
- After it, the old server says that the visit just changed, and its day, attempt and hold stay as they were. The new one moves.
- 12 times both at once: only the new server ever moved the visit, and what it answered is what stands.
- A visit read without its attempt: refused, nothing written. With the earlier caller, which put a zero there, it was moved.

**Not checked:** a hosted database, a real bank.
