# Stock for each size: requests and answers

For the website, iPhone and Android. A shop that counts an item by hand can give each size (or flavor, or color) its own count. The server
part is built to this page; until it is merged, nothing here answers as written. Addresses are under `/api`, fields in `snake_case`.

## The rules
- **One group of choices** per item is counted, and people must choose exactly one of it: `required: true`, `max_select: 1`. An item counted by
  size has a count for **every** size of that group. Other groups ("Gift wrap") stay as they are.
- `stock_quantity` stays the item's **total**: the sum of its sizes. Never add it up in the app and never send it for such an item.
- Only for an item that the shop counts itself. Not where a register (`external_provider` `square` or `shopify`) sends the count, and not while the
  item has a batch.
- Counting and the "Sold out" switch are two things. A size marked sold out keeps its count. With every size that has some left marked, the item is sold out;
  the item's switch then takes the marks off.
- An item that a register takes over loses its counts by size. If its group is taken away by an older server, it has one count again, its total.
- A size at 0 is sold out for customers by itself. An order that is declined, cancelled or runs out gives back to the same size. If that size was
  removed meanwhile, nothing is given back.

## The shop's side

### What an item says
Every answer with an item for the team (`GET /businesses/:id/catalog/items`, one item, and the answers of the saves below) has, only when each
size is counted:

```json
"stock_quantity": 8,
"option_counts": {
  "group_id": "size",
  "group_name": "Size",
  "total": 8,
  "options": [
    { "option_id": "s", "name": "Small",  "left": 3, "sold_out": false },
    { "option_id": "m", "name": "Medium", "left": 5, "sold_out": false },
    { "option_id": "l", "name": "Large",  "left": 0, "sold_out": true }
  ]
}
```

| Field | |
|---|---|
| `options` | Every size of the group, in the item's own order |
| `sold_out` | Customers can't have it: none is left, or the shop marked it. The mark by itself is `sold_out` on the option in `modifiers` |
| `doubtful` | `true` only when an older version of Pantopus wrote another total beside the sizes. Say "Count each size again." Saving the counts ends it |

No `option_counts`: one count for the item, or none, as always.

### Saving the item's form
`POST /businesses/:id/catalog/items` and `PATCH /businesses/:id/catalog/items/:itemId` take one more field, beside any others:

```json
"option_counts": {
  "group_id": "size",
  "counts": [
    { "option_id": "s", "left": 3, "seen": 4 },
    { "option_id": "m", "left": 5, "seen": 5 }
  ]
}
```

| Field | |
|---|---|
| `left` | How many there are, 0 to 100,000 |
| `seen` | The number the form opened with. Send it always when the item had one; leave it out for a size that had none. If somebody gave that size a count meanwhile, another number for it is refused with `COUNT_CHANGED`: from then on the form has a `seen` for it |

- `left` equal to `seen` means "not touched": what was sold meanwhile stays sold. Sizes that aren't listed stay as they are too.
- Starting to count by size, or adding a size, needs a `left` for each size that has none yet.
- Starting to count by size, send `seen_quantity` beside it: the item's one count as the form opened with it, or null. Sold meanwhile: `COUNT_CHANGED`, with
  the count it is now in `details.stock_quantity`. Nothing is asked where the item is counted by that group already.
- `"option_counts": null` ends it: the item has one count again, `stock_quantity` if it is sent, else the total as it is.
- Leave the field out when nothing about the counts changed. Don't send `stock_quantity` or `track_inventory` beside it.
- Removing a size takes its count out of the total. A renamed size keeps its count.

### The one-tap switch and the list of counts
`PATCH /businesses/:id/catalog/items/:itemId/stock`

| Body | |
|---|---|
| `{ "in_stock": false, "option": { "group_id", "option_id" } }` | Marks a size sold out, as today. Its count stays |
| `{ "in_stock": true, "option": {…} }` | Takes the mark off. Refused when that size has a count and none is left: ask how many |
| `{ "in_stock": true, "option": {…}, "stock_quantity": 4, "seen_quantity": 0 }` | How many of **this size** there are, and it is for sale. `seen_quantity` as with the whole item |
| `{ "in_stock": true, "stock_quantity": 8, "seen_quantity": 8 }` | "Still right", for the whole item: only the total it has now is taken, and every size counts as looked at |
| `{ "in_stock": true, "stock_quantity": null }` | Stops counting this item, its sizes too |

The answer is `{ "item": … }` as today, with `option_counts`.

### Refusals
All have `error` (the sentence to show), `code`, and often `field`. **Nothing was saved** after any of them.

| Status, code | Sentence | When |
|---|---|---|
| 409 `COUNT_CHANGED` | "Medium changed while you were looking: 4 now. Please look again." | A size was sold or changed since `seen`. `details.options` has `{ option_id, name, left }` for each one: show the new number, keep the rest of the form |
| 409 `COUNT_CHANGED` | "The count changed while this was open: 7 now. Nothing was saved. Please look again." | The one count moved since `seen_quantity`, and its sizes were about to be counted instead. No `details.options` |
| 409 `COUNTED_BY_OPTION` | "This item has a count for each Size: Small 3, Medium 5, Large 0. Change those counts. If you don't see them, update Pantopus or use the website." | One whole count was sent for it, by an older app. `details.stock_quantity` is the total |
| 400 `VALIDATION`, `option_counts` | "Enter how many you have of each Size." | A size has no count yet |
| 400 `VALIDATION`, `option_counts` | "To count each Size, people have to choose exactly one. Make it required, with one choice." | Not required, or more than one may be chosen |
| 400 `VALIDATION`, `option_counts` | "That group of choices isn't on this item any more." | Another `group_id` |
| 400 `VALIDATION`, `option_counts` | "Your register counts this item, so its sizes can't be counted here." | Square or Shopify |
| 400 `VALIDATION`, `option_counts` | "This is offered as a batch, which has one count. End the batch first." | It has a batch |
| 400 `VALIDATION`, `modifiers` | "Each Size has its own count, so people have to choose exactly one. Keep it required, with one choice, or go back to one count for the item." | The group was changed while it is counted |
| 400 `VALIDATION`, `stock_quantity` | "None of Medium is left. Enter how many you have." | The switch, back in stock at 0 |
| 400 `VALIDATION`, `stock_quantity` | "None is left of any Size. Enter how many you have of each." | The switch for the whole item, `{ "in_stock": true }`, while its total is 0: ask how many of each. An item with one count for everything stops being counted there, as today |
| 400 `VALIDATION`, `stock_quantity` | "Medium has no count of its own. Give each Size its count in the item first." | A count for a size of an item that is counted as one |
| 409 `COUNTED_BY_OPTION` | "This item has a count for each Size. Go back to one count for the item, then offer a batch." | `POST …/batch` |
| 409 `ITEM_BUSY` | "Somebody else is changing this item. Please try again." | Very rare |

The words in the sentences are the shop's own: "Size", "Flavor".

### What the item's form shows
1. The count as today: "How many are left" for the item.
2. When the item has a group that is required with one choice, and neither a register nor a batch: a switch **"Count each Size by itself"**. On, the
   one field gives way to one number field for each size, with the total under them. On for the first time the fields are empty, not 0.
3. Several such groups: ask which one. Only one can be counted.
4. A size added while it is on gets an empty field that has to be filled. Making the group optional, or allowing more than one, is stopped in the form.
5. In the list of items: the total, and under it "Small 3 · Medium 5 · Large sold out".
6. In the order screen's stock list, turning a size back on at 0 asks "How many Medium do you have?".

## The customer's side
Buying screens need nothing new. Counts are never in a public answer.

- **The shop's page and an item:** a size at 0 has `"sold_out": true` among the options, as one that the shop marked. Installed apps draw it.
- **The bag** (`POST /businesses/:id/orders/preview`): a size at 0 answers 400 `VALIDATION` with `details.choose_again`, as today
  ("Medium is sold out. Choose the options for T-shirt again."). When fewer are left than asked for, the warning `OUT_OF_STOCK` says which size:

```json
{ "catalog_item_id": "…", "name": "T-shirt, Medium", "available": 2, "option_id": "m", "option_name": "Medium",
  "options": [{ "option_id": "m", "option_name": "Medium", "available": 2 }] }
```

- **Placing the order** refuses in the same two ways when somebody was faster.
- There is one entry for an item. `options` lists every size that is short, for a bag with two of them; `name`, `available` and `option_id` are the
  first one's. **New screens:** where `option_id` is there, mark and lower only the lines of the bag with those options. Without it, the whole item
  is meant, as today. Installed apps lower every line of that item to `available`, so a bag with two sizes of it may lose more than it had to.
- Turning down an order as "Sold out" still marks the whole item sold out, not only the size that was ordered, as today.
