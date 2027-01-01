# Cards without an account

December 21, 2026. The founder asked why people weren’t sending Christmas cards: no trust in an unknown name, pictures made with AI, or simply not worth it. This is what a walk through the product and five research tracks found, what was changed, and what is still open.

## What was wrong

A stranger who pressed "Send this card — free" met ten screens, nine fields and a trip to their email before they had anything to send: a sign-up form about "your home" that never mentioned the card, a confirmation email, signing in again, then five steps. Three smaller things made it worse:

- On a normal phone the card's page had no button on its first screen.
- A sealed card by link ended on a large "Done", though nobody had the card until its link was shared.
- The link's preview said "Someone sent you a Christmas card on Pantopus". An unnamed sender and an unknown brand is what this year's scam warnings describe ([FTC, May 2026](https://consumer.ftc.gov/consumer-alerts/2026/05/asked-enter-your-email-address-and-password-open-party-invite-thats-scam)).

## What the evidence says

| Finding | Source |
|---|---|
| Making people sign up first cost about a third of what they would have made: 34% fewer good contributions on 136 wikis, and 8.4% of visitors contributing against 12.8% in a small trial. It doesn't turn a healthy number into zero. | [Hill & Shaw, 136 wikis](https://arxiv.org/pdf/2111.10688); [Jay et al., 828 visitors](https://www.cs.mcgill.ca/~jeromew/data/COMP766/CHI2016/p1827-jay.pdf) |
| The rival is a text message. 2% of US adults liked an e-card best (2014); e-cards are small and shrinking. | [AP-GfK](http://web.archive.org/web/20150105094218/http://ap-gfkpoll.com:80/main/wp-content/uploads/2014/12/AP-GfK_Poll_December_2014_Christmas.pdf) |
| What makes a card count is a short personal note and a real photo of people they know. | [Dindia et al. 2004](https://doi.org/10.1177/0265407504045888); [Ipsos 2022](https://www.ipsos.com/sites/default/files/ct/news/documents/2022-12/Shutterfly%20Topline%202022%20FINAL%2012.1.22.pdf) |
| People underestimate how welcome a short message is, most of all to someone they've lost touch with. | [Liu et al.](https://doi.org/10.1037/pspi0000402) |
| An AI label barely changes whether a picture is liked and sharply lowers what it is worth. Being found out costs more trust than saying so. | [Bellaiche et al. 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10319694/); [Schilke & Reimann 2025](https://ideas.repec.org/a/eee/jobhdp/v188y2025ics0749597825000172.html) |
| 55% of paper-card senders prefer a card designed by a person, 1% one made with AI's help. | [VistaPrint, September 2026](https://www.vistaprint.com/hub/christmas-card-trends) (sells cards) |
| Zero sends from a few visitors proves little: at 8 sends per 100 visitors, 20 visitors give none about one time in five. | Arithmetic |

## What changed

**Making a card (`/cards/<card>` on the web, signed out).** "Write on this card" turns the card over; the note goes on its back in the pen, with To and From beside it. "Seal it" is the table and the three gestures as before. Then "Send it to Mom" opens the phone's own share menu, with a short link (`pantopus.com/c/<code>`). Two screens and three fields, down from ten and nine. Pantopus emails and texts nobody. The link and the key that takes the card back are kept in that browser ("Cards you made here").

**Opening one.** The preview names both people ("A Christmas card for Mom. From Ana. Tap to open it."). The page says opening never takes a password or a code. The envelope opens as before; "Skip the envelope" goes straight to the card. "Send Ana one back" starts a card for Ana, with no account either.

**The pictures.** Where a person picks a card, every picture made with AI says "Picture made with AI", in the line that names a museum painting's artist. The server sends it, so the phone apps already in the stores show it too. A card someone was sent doesn't carry the label.

**For members.** On the web, iPhone and Android, a card by link ends on "Send the link", with Done beside it. The addressed envelope stays on the table until the link is shared, and leaves then; before, it flew off as if it had been sent. Names like "Aunt Lin" and "The Patel family" are said whole, not cut to their first word.

**Counting.** The admin Funnel page now shows the steps before a send: Looked, Wrote, Sealed, Handed on, Opened.

## Safety

Nobody stands behind a card made without an account, so:

- it carries no photo, voice, web address, email address or phone number (`holidayCards.guestCanReach`);
- its page says the sender typed their own name and that Pantopus hasn't checked it;
- anyone with the link can report it without signing in, which closes it at once for everyone and emails the admins;
- a network can make 60 an hour, and everyone together 1,500;
- it is never indexed or cached, its link sends no referrer, and it stops working after 90 days.

`CARD_GUEST_SEND=0` on the server turns off making new ones; cards already made keep opening. It counts only while `CARD_IMPROVEMENTS` and `CARD_GUEST_OPEN` are on.

It is stored as any card by link is: a `Mail` row with no `sender_user_id`, the note only in its private copy, and the code only as a hash. No new table. Migration `20261222050000_card_guest_send.sql` adds one index and the new counted steps.

## Open, for the founder

- **Stamps.** Decided on December 23: a member's card by link is free too, and a stamp is for what Pantopus delivers ([the rules](../../payments/christmas-stamp-books.md)). Until then a visitor's cards were free while a member paid after seven.
- **The AI collections.** Labelled, not removed. Real antique Christmas cards from public collections could take their place next season.
- **Your own photo without a password.** The strongest card people ask for still needs an account. An email code at the end, in place of the sign-up form, would be the next step.
- **A card several people sign.** The format that spread best elsewhere, and a natural fit for a household or a street. Worth building only if this one shows life.
- The free card given when someone joins from an emailed card may count as a reward for sending under the US email rules ([FTC, 2008](https://www.govinfo.gov/content/pkg/FR-2008-05-21/html/E8-11394.htm)). Ask a lawyer before promoting it.

## How to judge it

Searches for online cards peak on December 24 and 25 ([Google Trends, 2025](https://trends.google.com/trends/explore?date=2025-11-25%202026-01-05&geo=US&q=ecards,digital%20christmas%20card)), so this should be live before then. Look at the Funnel page on December 27 and January 16 (thank-you cards end January 15). If at least 100 people looked and fewer than 5 handed a link on, or if fewer than 1 in 10 people who opened a card made one, stop working on cards and keep the envelope for Plans invitations. These limits are a judgement, set before the numbers are in, not a finding.
