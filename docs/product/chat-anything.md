# Anything in Pantopus, in a chat

The founder, December 24, 2026: people who are connected can send each other anything in Pantopus and ask each other for
anything Pantopus can do, in the chat, with links, photos and videos shown properly.

## How it works

- A message stores what it points to, a kind and an id (`metadata.item`), or a request (`metadata.ask`). Nothing the
  sender's app says about the thing is kept.
- The server works out the card for each reader from what that reader may see, with the same rules as the thing's own
  screen, and puts it on the message as `item`. A thing that is gone, or that this reader may not open, says "isn't
  available" and nothing more.
- Each app draws every kind with one card. `href` is a web path that each app opens through its own link router. A new kind
  is one entry in `backend/services/chatItems/kinds.js` and needs no app release; a new request is one entry in `asks.js`.
- An app that doesn't know the card shows the message's words: "Shared a plan" and its link, never the title.
- A Pantopus link in someone's words becomes the same card. Any other link gets its title, site and picture. The server
  fetches the picture, re-encodes it and serves it, in chats only; feeds stay words only.
- A request's card names who asks, says "Needs your answer" to the one whose turn it is, and ends in words that fit the
  question ("Ben can help", "Agreed"). Nothing in the + menu goes on the first tap: a list has a Send button on each row,
  and a request says what the other person gets.
- A business, its booking page or a person can go with why: the sender's own words (up to 300 characters), and "Maria had a
  finished job with them" when the sender ticks it and the server finds a job that is finished and paid. The message keeps the
  words and a yes, never which job, when, where or what it cost. Both are on the card only: not in the chat list, notifications
  or search, and not for a reader with a block between them and the sender. Deleting the message removes them. No review,
  reward or place in a list comes of it.
- Both people must be connected, checked on the server. A person and a business may use the chat they already have. Group and
  task chats take things from anyone in them. Tasks and listings can go to anyone, as they always could.

## What a chat may carry

| Thing | Send | Ask | Who sees the card |
| --- | --- | --- | --- |
| Pulse post | yes | | who may read the post |
| Moment | yes | | who may watch it, while it lasts |
| Plan | yes | invite to a plan; "I'm in" or "Can't make it" on the card | who the plan is shown to |
| Business, its items | yes, a business also with why | a recommendation | anyone, while published, with no block |
| Quote, invoice, money request | their own cards | a quote, money | the two sides |
| Order, booking | to the business it is with | a time that suits both | the two sides |
| Booking page, time poll | yes | | anyone with the link |
| Support Train | yes | | anyone, while published, with no block |
| Task, listing | yes, behind their launch flags | help | anyone, with no block |
| Person, Beacon | yes, a person also with why | | a person: who may open their profile; a Beacon: anyone, with no block |
| Around you story | by its link | | anyone |
| Household | an invitation only | join my household | the two people |
| One job at home, once (the bins) | | only from Your week, after the asker's tap there; closed at a stated time | the two people |
| Address, place on the map | as an answer, or Location in the + menu | an address, where someone is | the chat |

Never, because one person's word must not hand them to another: access codes and guest passes, home documents and records,
someone's mail and packages, wallet and payouts, identity checks, household bills, tasks and calendars. Christmas cards go
through Mail. A link to any of these stays a plain link.

## Checklist, the same for web, iPhone and Android

1. The + menu shows what this chat can send and ask for. To someone not connected it says so.
2. Search finds my own things. One the other person can't open says so before sending and can't be sent.
3. Sending shows the card at once; the other person gets it without reopening the chat.
4. Each card has its picture or icon, title, detail, note and one way to open it, and opens the right screen.
5. The card changes with the thing: sold, full, a new price, deleted.
6. Someone who may not see the thing gets no title, picture or link in the chat, the chat list or the notification.
7. "Send in a chat" on a thing's own screen: pick a person, see who can't open it, send, open the chat.
8. The person asked answers on the card, both see how it ended, a second answer is refused, and the asker can take it back.
9. A suggested time can be changed back and forth. An address or a location goes only when its owner taps to send it.
10. A Pantopus link becomes the card. Another link shows its title, site and picture, loaded only from Pantopus.
11. One photo, a group, a video with its first frame and length that plays in place, a live photo, a PDF, another file.
12. Full screen: swipe, zoom, save, share, close.
13. After a relaunch and offline, the chat still reads right.
14. Light and dark, large text, a phone, an iPad and the open iPhone Duo.
15. Business, task and group chats work as before.
