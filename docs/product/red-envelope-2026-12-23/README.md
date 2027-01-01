# The red envelope

December 23, 2026. The founder asked for it with the other occasions on December 22 and said to start on December 23. It is for Lunar New Year, February 6, 2027. It is on the website at `/cards/lunar-new-year`, and in both phone apps, which open that page, so neither needs a new version for it.

**It isn't live.** It is on for staging and off in production until people who speak Chinese, Vietnamese and Korean have read its words ([the list](#the-words-to-read-first)).

## What it does

**Making one.** Pick an envelope and a blessing, write up to 300 letters under it, and close it. The slip goes in, the flap comes down, the name is written on it, and there is a link to send. "See how it opens" plays their side from the first evening to the morning.

| Envelope | For | Its paper | Opens, where its reader is |
|---|---|---|---|
| `lunar-fu`, `lunar-fish` | Chinese New Year | Red | Saturday, February 6, 7 a.m. |
| `lunar-mai` | Tết | Red | Saturday, February 6, 7 a.m. |
| `lunar-seollal` | Seollal | White, as Korean families give it | Sunday, February 7, 7 a.m. |
| `lunar-goat` | Lunar New Year, for anyone | Red | Saturday, February 6, 7 a.m. |

Seollal is a day later because the new moon comes after midnight in Korea. The sender can also let it be opened right away. They can be sent until February 20, the Lantern Festival.

**Taking one (`/c/<code>`).** Its reader takes it with both hands: a thumb on each of two circles, or one tap, or a button with a mouse or a keyboard. Before New Year's morning it then lies under the pillow, and the page says how many nights are left, over a window with tonight's real moon. The new year begins with a new moon, so the last night has none. That morning the pillow is lifted by itself, and they open it.

**Keeping one.** "Save or print" makes a picture, or one sheet of paper that is a real red envelope: front, back, flap and two tabs to glue, with the slip to put in it. Its back says what the blessing means and how it's said. Families give these on paper, and what else goes in is theirs to decide.

## The rules of the custom

For whoever changes a word or a picture. They come from the research made for it on December 22, and they are why it is as it is.

- **No money, and no word about it to its reader.** Pantopus can't hold or pass on cash (that is money transmission, and Stripe doesn't allow it). Never say "empty" or "no money inside": an empty envelope is a bad wish. Only the page for senders answers the question.
- **Nobody is told it was opened.** Opening one in front of the giver is impolite in Chinese and Vietnamese families.
- **From the old to the young.** Its reader is offered a thank-you card, never an envelope to send back, and nothing suggests that a child send one to an elder.
- **Each New Year by its own name,** with its own greeting and its own day. Tết and Seollal aren't other names for Chinese New Year.
- **A blessing is kept whole:** its characters, what it means, and how it's said in Mandarin and in Cantonese.
- **Colors:** no white or black for Chinese and Vietnamese envelopes. A name is never written in red.
- **Nothing in fours,** and never last year's animal.

## The words to read first

Someone who speaks each language should read these, on the envelopes themselves as well: the pictures are drawn, so a wrong stroke would be ours. In the traditional hand, 步 is repaired as it is drawn, because the font writes it the Japanese way.

**Chinese,** in traditional and simplified characters. On the envelopes: 福, 羊, 羊年大吉.

| Traditional | Simplified | We say it means | Mandarin | Cantonese |
|---|---|---|---|---|
| 新年快樂 | 新年快乐 | Happy New Year | xīnnián kuàilè | sun nin fai lok |
| 恭喜發財 | 恭喜发财 | Wishing you prosperity | gōngxǐ fācái | gong hei fat choy |
| 身體健康 | 身体健康 | Good health | shēntǐ jiànkāng | sun tai gin hong |
| 平安喜樂 | 平安喜乐 | Peace and joy | píng’ān xǐlè | ping on hei lok |
| 學業進步 | 学业进步 | Do well in school | xuéyè jìnbù | hok yip jun bo |
| 萬事如意 | 万事如意 | May it all go your way | wànshì rúyì | maan si yu yi |

**Vietnamese.** On the envelope: Chúc Mừng Năm Mới, Xuân Đinh Mùi 2027.

| Words | We say it means |
|---|---|
| Chúc mừng năm mới | Happy New Year |
| An khang thịnh vượng | Health and prosperity |
| Sức khỏe dồi dào | Good health |
| Vạn sự như ý | May it all go your way |
| Hay ăn chóng lớn | Eat well, grow fast |

**Korean.** On the envelope: 새해 복 많이 받으세요, 복.

| Words | We say it means | Said |
|---|---|---|
| 새해 복 많이 받으세요 | Many blessings in the new year | saehae bok mani badeuseyo |
| 새해에도 건강하세요 | Good health in the new year | saehaeedo geonganghaseyo |
| 좋은 일만 가득하세요 | Nothing but good things | joeun ilman gadeukhaseyo |

Also ask them: is it right to tell a Chinese or Vietnamese child "You don't open it in front of Aunt Lin"? And do Korean families in the US keep February 7 in 2027?

## How it works

- `backend/services/cardOccasions.js`, `lunar_new_year`: its days, its envelopes (`designs`, with `new_year` and, for Seollal, a `sealed_day` and `name` of its own) and the blessings each may carry. A blessing is kept beside the note in the card's private copy, so nothing shows it before it's opened. Which envelope it is, its outside, is no secret (`face`).
- `redEnvelopes.ts`: the blessings, and the moon. `RedEnvelope.tsx`: the envelope, its slip, and how one is put away. `RedEnvelopePage.tsx`: the page to make one. `RedEnvelopeDay.tsx`: the page to receive one. All in `frontend/apps/web/src/components/mailbox/cards`.
- It is made by the maker every card without an account is made with (`GuestCardMaker`). `look` is how something that isn't a card on a table is shown there.
- `redPicture.ts` draws the picture and the sheet to print.
- Everything that protects those cards protects this: no table, no migration, no address, a link that stops after 90 days, "report this card".

## The switch

`CARD_RED_ENVELOPE` on the server: `1` on, `0` off. Unset, it is on for hosted staging and off everywhere else. Once the words have been read, make on the default (`redEnvelopeEnabled` in `backend/utils/featureFlags.js`), and add it to `/llms.txt` and the store texts. Ones already made keep opening whatever it says.

## The pictures

All of them come from `frontend/apps/web/scripts/draw-red-envelopes.mjs`, and the stamp from `draw-occasion-art.mjs` (`goat`). The shapes were drawn by an AI (Claude). The lettering is set in fonts anyone may use (SIL Open Font License: Yuji Boku, Ma Shan Zheng, Charm, Yeon Sung).

## Every year

The animal, the year's names (羊年大吉, Đinh Mùi, Year of the Goat), the three dates on its row, the new moon in `redEnvelopes.ts`, the days in `cardSheet.js`, and the words that name a date in `cardOccasions.ts`. In 2028 it is January 26, and January 27 in Korea: the Year of the Monkey.
