# Home photo trial

**Question:** if someone takes one ordinary phone photo of their home, will they say "that's my home" when they see the card?

No app code. Nothing is built into Pantopus until this trial says yes.

## Who and what
- You and 5 to 7 people you know, about 12 homes in all. Try to include an apartment or condo, a townhouse and one unusual home.
- Each person sends two photos of the front of their home:
  1. **A good one:** daytime, from across the street, whole home in view.
  2. **A careless one:** however they'd really do it. At night, crooked, too close, or with a car or tree in the way.
- That makes about 24 photos. The careless ones show what happens in real life.

## Steps
1. You send the message below and collect the photos.
2. Put them in `trial/inbox/`. Name them by person and kind, such as `anna-good` and `anna-careless`.
3. Tell me they're in. I strip out location, date and phone details, and give each photo a code.
4. Software reads each photo with the same fixed instructions. Each photo gets a fresh reader that sees nothing else, and nobody marks or corrects anything by hand.
5. I draw every card in the same sunny weather, so shape and color can be judged fairly, and hand them back to you by code. People can have theirs in other weather afterwards.
6. You show each person their own card, the careless one first, and ask the four questions.

## Four questions for each person
1. Is this your home? Yes, partly or no.
2. What is most wrong?
3. Shape, 1 to 5. Colors, 1 to 5.
4. Would you want this on your Today screen?

Ask before explaining anything. The first reaction is the result.

## How we decide
| Result | What we do |
|---|---|
| Good photos: at least 8 of 12 say yes, and at most 1 says no | Plan it for the app |
| Good photos: anything between these two | Fix what most people named, then try the same photos again |
| Good photos: fewer than 5 say yes, or 3 or more say no | Stop, and use "a home like yours" with a few choices |
| Careless photos: fewer than half say yes or partly | The app must check the photo and ask for a better one |

With fewer than 12 homes, use the same shares.

## Privacy
- Only people who agreed, and only their own home. Renters are fine: it is a photo of the outside.
- No people, license plates or house numbers if they can help it. The drawing leaves them out anyway.
- The photos are read by Claude, an AI service from Anthropic. The message says so.
- Photos stay on one Mac and are never committed: `trial/.gitignore` keeps them out. No names or addresses go on any page.
- I'll ask you before deleting anything. The message promises deletion once the trial ends.

## Message to send

> Hi! I'm testing an idea for Pantopus: a weather card that shows your real home in 3D, in the weather outside right now. Could you send me two photos of the front of your home?
>
> 1. A good one: daytime, from across the street, with the whole home in view.
> 2. A careless one: whatever you'd snap in a hurry, even at night or with a car in the way.
>
> Please keep people and license plates out of them. An AI service (Claude) reads the photos to make the drawing. I won't share them with anyone else, and I'll delete them when the test is over. I'll send you your card and ask four quick questions. No problem at all if you'd rather not!
