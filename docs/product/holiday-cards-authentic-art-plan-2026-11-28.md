# Pantopus Mailbox Cards — Authentic Human Art & Museum Collection Plan

**Date:** November 28, 2026  
**Builds on:** Waves 1–5 (`docs/product/card-improvements-2026-11-28/`) — zero rework of the sending, opening, escrow, stamps, replies, travel, mantel, or Photo-Front flows.  
**Core Goal:** Replace 100% of photorealistic AI-generated card artwork in the active catalog with **authentic, museum-grade human art** (free CC0 public-domain masterpieces, vintage golden-age Christmas illustrations, museum botanicals & still lifes, plus pure letterpress stationery and Wave 4’s real User Photo-Front cards) — turning "is this AI / fake?" skepticism into unmistakable heirloom prestige.

---

## 1. Why This Change Matters

Perceptive recipients and ad viewers in 2026 recognize photorealistic AI scenes immediately. Even when the art direction is warm and tasteful, photorealistic AI imagery triggers two strong negative reactions:

1. **The "Scam Ad" Reflex:** Scammers flood social feeds with hyper-warm photorealistic AI scenes. When someone sees an AI-generated cozy street or AI family portrait in an ad or landing page, their reflex is suspicion (*"is this a fake app or fraud?"*) rather than warmth.
2. **The "Fake Photograph" Trust Gap:** Real stationery brands (Hallmark, Rifle Paper Co., Minted, Paperless Post, The Met Store) never put stock photos of fake strangers on greeting cards. People trust three things on a card front:
   - **Real human paintings & classic illustrations** (with visible artist & museum attribution),
   - **Timeless letterpress / botanical stationery**, and
   - **Their own real family photo** (already built in Wave 4.2!).

Putting a quiet museum credit on every card — e.g. **`Claude Monet · 1868–73 · Cleveland Museum of Art`** or **`Sandro Botticelli · c. 1478 · National Gallery of Art`** — flips skepticism into instant pride and shareability.

---

## 2. Full Audit of Existing Cards — Which Ones Need Replacing?

There are currently **117 AI-generated designs** in `backend/services/holidayCards.js` on `dev` (plus `christmas-2026-photo`, which uses the sender’s own real photo and **stays**).

| Collection (`backend/services/holidayCards.js`) | Design IDs | Count | Currently Bundled in Mobile? | Replace? |
| :--- | :--- | :---: | :--- | :--- |
| `first-christmas` (*Christmas with Jesus Christ*) | `christmas-2026-59` – `89` | 31 | No (loaded from web) | **Yes** — replace with 15 museum Nativity & Life-of-Christ masterpieces (keep collection **#1** in `COLLECTIONS` & `OPENING`) |
| `with-santa` (*Christmas with Santa*) | `christmas-2026-50` – `58`, `90` – `95` | 15 | No (loaded from web) | **Yes** — replace with vintage public-domain Thomas Nast, Jessie Willcox Smith, Leyendecker & pre-1931 Rockwell |
| `in-the-city` (*Christmas in the City*) | `christmas-2026-96` – `100` | 5 | No (loaded from web) | **Yes** — replace with real museum winter city paintings (Pissarro, Childe Hassam, Winslow Homer, Hiroshige) |
| `as-a-kid` (*Christmas as a Kid*) | `christmas-2026-01` – `17`, `105` | 18 | **Yes** (`01`–`17` bundled in iOS/Android; `01, 08, 15` are the Mailbox `fan`) | **Yes** — highest priority (AI children’s faces); retire `01`–`17` to legacy & update `fan` |
| `grandmas-house` (*Christmas at Grandma’s House*) | `christmas-2026-44` – `49` | 6 | No (loaded from web) | **Yes** — replace with warm Carl Larsson & Viggo Johansen family hearth paintings |
| `memories` (*Christmas Memories*) | `christmas-2026-38` – `43`, `101` – `104` | 10 | No (loaded from web) | **Yes** — replace with classic winter snowscapes & homestead paintings (Monet, Avercamp, Durrie, Twachtman, Bruegel) |
| `with-friends` (*Christmas with Friends*) | `christmas-2026-18` – `22`, `26`, `31` | 7 | No (loaded from web) | **Yes** — high priority (AI-photorealistic human groups); merge into *Vintage Christmas & Hearth* |
| `love-stories` (*Christmas Love Stories*) | `christmas-2026-23` – `25`, `27` – `30` | 7 | No (loaded from web) | **Yes** — high priority (AI couples); replace with romantic museum winter art (e.g. Monet’s *The Red Kerchief*) |
| `in-your-twenties` (*Christmas in Your Twenties*) | `christmas-2026-32` – `37` | 6 | No (loaded from web) | **Yes** — high priority (AI faces); fold cozy indoor/winter moments into curated collections |
| `thank-you-christmas` (Wave 5A, Dec 26 – Jan 15) | `thank-you-01` – `08` | 8 | No (loaded from web) | **Yes — replace in-place right now** (not yet live; opens Dec 26) with museum still lifes, winter prints & interiors |
| `thank-you` (Wave 5B, Jan 1+ everyday) | `thank-you-09` – `12` | 4 | No (loaded from web) | **Yes — replace in-place right now** with museum florals & sunlit garden paintings |
| `christmas-2026-photo` (Wave 4.2 Photo-Front) | `christmas-2026-photo` | 1 | Uses sender’s real photo | **KEEP & FEATURE PROMINENTLY** — 100% real user photography! |

### Answer: Should You Replace ALL of Them?
- **Yes — remove 100% of AI images from the active `Pick a card` catalog**, so no user or reviewer can ever stumble onto an AI face and question the entire app’s authenticity.
- **No — you do NOT need 117 replacements.** A tightly curated **48–52 museum-grade catalog** (36–40 Christmas + 12 Thank-You) feels **far more luxurious, cohesive, and effortless to browse** than 117 repetitive AI scenes.
- **Zero broken history:** All retired IDs (`christmas-2026-01`–`105`) stay in a read-only `LEGACY_DESIGNS` map inside `holidayCards.js` so any card already sent in production keeps rendering its exact original picture forever on recipients’ mantels and in Sent.

---

## 3. Curated Free Museum & Public-Domain Master Catalog

Every artwork below is **100% real human art** and **free for commercial use (CC0 Open Access or verified Public Domain)** with zero royalties. Always confirm the **Open Access / Public Domain (CC0)** badge on the museum page when downloading the high-res file.

> **Framing note:** Pantopus’s picture window is **`15 : 16`** (`1214 × 1295` for `card/`, `960 × 1022` with `#f7f0e2` cream border, `360 × 383` thumb). Landscape museum paintings work great either smart-cropped around the focal subject to `15 : 16` or matted slightly wider (the existing `height` field in `holidayCards.js` already supports custom heights per design!).

---

### Collection 1: *Christmas with Jesus Christ* (15 Masterpieces — Stays #1!)

Keeps the exact approved first position in `COLLECTIONS` and `OPENING`, organized into the same three-part story arc (*The first Christmas*, *His life and teaching*, *The cross and the empty tomb*) with KJV scripture verses.

| # | Masterpiece | Artist & Date | Suggested Verse / Caption | Official Free CC0 / PD Source |
| :-: | :--- | :--- | :--- | :--- |
| 1 | *The Annunciation* | Sandro Botticelli (ca. 1485) | Luke 2:10 / Gabriel’s greeting | [Met Museum #459016 (CC0)](https://www.metmuseum.org/art/collection/search/459016) |
| 2 | *The Nativity* | Gerard David (early 1480s) | Luke 2:7 (KJV) | [Met Museum #436100 (CC0)](https://www.metmuseum.org/art/collection/search/436100) |
| 3 | *The Nativity* (candlelit panel) | Gerard David (c. 1485–90) | Isaiah 9:6 (KJV) | [Cleveland Museum 1958.320 (CC0)](https://www.clevelandart.org/art/1958.320) |
| 4 | *The Nativity* (master engraving) | Albrecht Dürer (1504) | Luke 2:11 (KJV) | [Cleveland Museum 1958.110 (CC0)](https://www.clevelandart.org/art/1958.110) |
| 5 | *The Adoration of the Shepherds* | Giorgione (c. 1505/1510) | Luke 2:14 (KJV) | [National Gallery of Art #36 (CC0)](https://www.nga.gov/collection/art-object-page.36.html) |
| 6 | *The Adoration of the Shepherds* | Andrea Mantegna (after 1450) | Luke 2:10 (KJV) | [Met Museum #436966 (CC0)](https://www.metmuseum.org/art/collection/search/436966) |
| 7 | *The Adoration of the Shepherds* | El Greco (ca. 1605–10) | John 8:12 (KJV) | [Met Museum #436570 (CC0)](https://www.metmuseum.org/art/collection/search/436570) |
| 8 | *Angels Appearing before the Shepherds* | Henry Ossawa Tanner (c. 1910) | Luke 2:10–14 (KJV) | [Smithsonian American Art Museum (CC0)](https://americanart.si.edu/search?query=Angels+Appearing+before+the+Shepherds+Tanner) |
| 9 | *The Adoration of the Magi* | Sandro Botticelli (c. 1478/82) | Matthew 2:11 (KJV) | [National Gallery of Art #24 (CC0)](https://www.nga.gov/collection/art-object-page.24.html) |
| 10 | *The Adoration of the Magi* (tondo) | Fra Angelico & Fra Filippo Lippi (c. 1440/60) | Matthew 2:2 (KJV) | [National Gallery of Art #41581 (CC0)](https://www.nga.gov/collection/art-object-page.41581.html) |
| 11 | *The Journey of the Magi* | James Tissot (c. 1894) | Matthew 2:2 (KJV) | [Minneapolis Institute of Art (CC0)](https://collections.artsmia.org/search/Journey%20of%20the%20Magi%20Tissot) |
| 12 | *The Adoration of the Magi* | Giovanni Battista Tiepolo (late 1750s) | Matthew 2:11 (KJV) | [Met Museum #437789 (CC0)](https://www.metmuseum.org/art/collection/search/437789) |
| 13 | *The Rest on the Flight into Egypt* | Gerard David (c. 1510) | Matthew 2:14 (KJV) | [National Gallery of Art #50 (CC0)](https://www.nga.gov/collection/art-object-page.50.html) |
| 14 | *The Holy Family* | Joos van Cleve (16th century) | John 3:16 (KJV) | [Met Museum #436797 (CC0)](https://www.metmuseum.org/art/collection/search/436797) |
| 15 | *The Sermon on the Mount* & *The Resurrection* | Carl Bloch (1877 / 1875) | Matthew 5:44 / Matthew 28:6 (KJV) | [Wikimedia Commons — Carl Bloch Life of Christ (PD)](https://commons.wikimedia.org/wiki/Category:Paintings_of_Jesus_by_Carl_Bloch) |

*(Optional bonus etchings for "The cross and the empty tomb": Rembrandt’s **The Hundred Guilder Print** and **Descent from the Cross by Torchlight**, both CC0 at The Met — search Accession `29.107.35` on [metmuseum.org](https://www.metmuseum.org/art/collection/search?showOnly=openAccess&q=Rembrandt+Christ), plus Tiepolo’s [The Flight into Egypt #438128](https://www.metmuseum.org/art/collection/search/438128).)*

---

### Collection 2: *Classic Winter & Snowscapes* (11 Masterpieces)

Replaces the AI *Christmas in the City*, *Christmas Memories*, and *Love Stories* snow/city/romance cards with iconic museum oil paintings and Japanese woodblock prints.

| # | Masterpiece | Artist & Date | Pantopus Caption Idea | Official Free CC0 / PD Source |
| :-: | :--- | :--- | :--- | :--- |
| 1 | *The Red Kerchief* (*Camille by the snowy window*) | Claude Monet (c. 1868–73) | *"Another Christmas. Still you."* | [Cleveland Museum 1958.39 (CC0)](https://www.clevelandart.org/art/1958.39) |
| 2 | *Winter Landscape with Ice Skaters* | Hendrick Avercamp (c. 1608) | *"Skate with me till the lights come on."* | [Rijksmuseum SK-A-1718 (CC0)](https://www.rijksmuseum.nl/en/collection/SK-A-1718) |
| 3 | *The Boulevard Montmartre on a Winter Morning* | Camille Pissarro (1897) | *"Christmas Eve in the city."* | [Met Museum #437310 (CC0)](https://www.metmuseum.org/art/collection/search/437310) |
| 4 | *Winter in Union Square* | Childe Hassam (1889–90) | *"The whole city’s lit up."* | [Met Museum #16881 (CC0)](https://www.metmuseum.org/art/collection/search/16881) |
| 5 | *Winter Harmony* | John Henry Twachtman (c. 1890/1900) | *"Snowy wishes, just for you."* | [National Gallery of Art #50257 (CC0)](https://www.nga.gov/collection/art-object-page.50257.html) |
| 6 | *Stacks of Wheat (Sunset, Snow Effect)* | Claude Monet (1890–91) | *"Follow the lights home."* | [Art Institute of Chicago #15320 (CC0)](https://www.artic.edu/artworks/15320/stacks-of-wheat-sunset-snow-effect) |
| 7 | *Stack of Wheat (Snow Effect, Overcast Day)* | Claude Monet (1890–91) | *"Look outside. It’s snowing."* | [Art Institute of Chicago #109015 (CC0)](https://www.artic.edu/artworks/109015/stack-of-wheat-snow-effect-overcast-day) |
| 8 | *Evening Snow at Kanbara* (Tōkaidō woodblock) | Utagawa Hiroshige (ca. 1833–34) | *"A quiet winter’s night."* | [Met Museum Open Access — Hiroshige Kanbara (CC0)](https://www.metmuseum.org/art/collection/search?showOnly=openAccess&q=Evening+Snow+at+Kanbara+Hiroshige) |
| 9 | *Home to Thanksgiving* (snowy New England farm) | Currier & Ives after George Henry Durrie (1867) | *"Home for Christmas."* | [Met Museum Open Access — Home to Thanksgiving (CC0)](https://www.metmuseum.org/art/collection/search?showOnly=openAccess&q=Home+to+Thanksgiving+Currier+Ives) |
| 10 | *The Magpie (La Pie)* | Claude Monet (1868–69) | *"A little Christmas from home."* | [Wikimedia Commons — Monet La Pie (PD)](https://commons.wikimedia.org/wiki/File:Claude_Monet_-_The_Magpie_-_Google_Art_Project.jpg) |
| 11 | *The Hunters in the Snow* | Pieter Bruegel the Elder (1565) | *"Follow our footprints home."* | [Wikimedia Commons — Bruegel Hunters in the Snow (PD)](https://commons.wikimedia.org/wiki/File:Pieter_Bruegel_the_Elder_-_Hunters_in_the_Snow_(Winter)_-_Google_Art_Project.jpg) |

---

### Collection 3: *Vintage Christmas, Hearth & Santa* (10 Golden-Age Storybook Works)

Replaces the AI *Santa*, *As a Kid*, *Grandma’s House*, and *Friends* cards with real, beloved historical holiday illustrations & Scandinavian hearth paintings — all pre-1931 US Public Domain / CC0!

| # | Artwork | Artist & Date | Pantopus Caption Idea | Free Public Domain Source |
| :-: | :--- | :--- | :--- | :--- |
| 1 | *Silent Night / Joyful Christmas (Glade Jul)* (family dancing around tree) | Viggo Johansen (1891) | *"Home for Christmas."* | [Wikimedia Commons — Viggo Johansen Glade Jul (PD)](https://commons.wikimedia.org/wiki/File:Viggo_Johansen_-_Glade_jul.jpg) |
| 2 | *Christmas Eve (Julaftonen)* | Carl Larsson (1904) | *"Come over. There’s always room."* | [Nationalmuseum Sweden / Wikimedia — Carl Larsson Christmas (PD)](https://commons.wikimedia.org/wiki/Category:Carl_Larsson) |
| 3 | *Christmas Morning* / *At Home* hearth watercolors (2–3 picks) | Carl Larsson (1894–1908) | *"Wake up. It’s Christmas."* / *"Your bed’s already made."* | [Wikimedia Commons — Carl Larsson A Home (PD)](https://commons.wikimedia.org/wiki/Category:Ett_hem_by_Carl_Larsson) |
| 4 | *Merry Old Santa Claus* (original historic Santa!) | Thomas Nast (1881, *Harper’s Weekly*) | *"He got your letter."* | [Library of Congress — Thomas Nast Christmas (Free to Use)](https://www.loc.gov/pictures/search/?q=Thomas+Nast+Santa+Claus) |
| 5 | *’Twas the Night Before Christmas* (2–3 color plates: stockings, sleeping kids, sleigh) | Jessie Willcox Smith (1912) | *"Shh. He’s here."* / *"Don’t open until Christmas."* | [Wikimedia Commons — Jessie Willcox Smith Night Before Christmas (PD)](https://commons.wikimedia.org/wiki/Category:Twas_the_Night_Before_Christmas_(1912)_illustrated_by_Jessie_Willcox_Smith) |
| 6 | *Extra Good Boys and Girls* / *Santa Looking at Map* (pre-1931 covers!) | Norman Rockwell (1921–1929, *Saturday Evening Post*) | *"You made the nice list."* / *"On his way to you."* | [Wikimedia Commons — Norman Rockwell pre-1931 (US PD)](https://commons.wikimedia.org/wiki/Category:Pre-1931_illustrations_by_Norman_Rockwell) |
| 7 | Vintage *Saturday Evening Post* Christmas Covers (pre-1931) | J. C. Leyendecker (1910–1930) | *"Some things never get old."* | [Wikimedia Commons — J. C. Leyendecker pre-1931 (US PD)](https://commons.wikimedia.org/wiki/Category:Joseph_Christian_Leyendecker) |
| 8 | *Swedish Tomte & Snowy Cottage* vintage holiday cards | Jenny Nyström (1880s–1920s) | *"Saved you the good cookies."* | [Wikimedia Commons — Jenny Nyström Christmas (PD)](https://commons.wikimedia.org/wiki/Category:Christmas_cards_by_Jenny_Nystr%C3%B6m) |
| 9 | *The Night Before Christmas* / Winter Woods illustrations | Arthur Rackham (1900s–1930s) | *"Wish you were here."* | [Wikimedia Commons — Arthur Rackham (PD)](https://commons.wikimedia.org/wiki/Category:Arthur_Rackham) |
| 10 | Historic Vintage Holiday & Snow Prints | Library of Congress Curated Set | *"A little Christmas, sent your way."* | [Library of Congress — Free to Use and Reuse Portal](https://www.loc.gov/free-to-use/) |

*(Legal note on pre-1931 works: Works first published in the United States **before January 1, 1931** are firmly in the US public domain as of 2026. Double-check the exact publication year on each cover before downloading — stick strictly to 1930 and earlier!)*

---

### Collection 4: *Thank-You Cards — Replaces ALL 12 Wave 5 Cards (`thank-you-01` – `12`)*

Maps 1-to-1 to the **exact 12 design IDs and captions already implemented in `origin/dev:backend/services/holidayCards.js`**, so replacing them takes **zero backend schema changes** — just swap the artwork files and add the `credit` field!

#### Wave 5A — Post-Christmas / Winter Thank-You (`thank-you-01` – `08`, Dec 26 – Jan 15)

| Slot ID | Existing Caption on `dev` | Curated Real Museum Artwork | Artist & Year | Official Free CC0 Source |
| :--- | :--- | :--- | :--- | :--- |
| `thank-you-01` | *"It was just what I wanted."* | *The Cup of Tea* | Mary Cassatt (ca. 1880–81) | [Met Museum #10388 (CC0)](https://www.metmuseum.org/art/collection/search/10388) |
| `thank-you-02` | *"Thank you for having us."* | *Kitchen / Breakfast Room* (cozy sunlit home) | Carl Larsson (1894–99) | [Wikimedia / Nationalmuseum Sweden (CC0)](https://commons.wikimedia.org/wiki/Category:Ett_hem_by_Carl_Larsson) |
| `thank-you-03` | *"Thank you for the warmest welcome."* | *Sunlight in the Blue Room* (or Carl Larsson hearth) | Anna Ancher (1891) | [Wikimedia Commons — Anna Ancher (PD)](https://commons.wikimedia.org/wiki/File:Anna_Ancher_-_Solskin_i_den_bl%C3%A5_stue.jpg) |
| `thank-you-04` | *"Here’s to you. Thank you."* | *Still Life with Flowers and Fruit* | Henri Fantin-Latour (1866) | [Met Museum #436293 (CC0)](https://www.metmuseum.org/art/collection/search/436293) |
| `thank-you-05` | *"Thinking of your kindness."* | *Egrets / Birds on a Snowy Branch* (shin-hanga print) | Ohara Koson (c. 1910–30) | [Rijksmuseum Open Access — Ohara Koson Snow (CC0)](https://www.rijksmuseum.nl/en/search?q=Ohara+Koson+snow) |
| `thank-you-06` | *"Thank you for a beautiful dinner."* | *Still Life with Figs and Bread* | Luis Meléndez (c. 1770) | [National Gallery of Art #113941 (CC0)](https://www.nga.gov/collection/art-object-page.113941.html) |
| `thank-you-07` | *"A little note to say thank you."* | *Flowers in a Glass* (delicate copper-panel botanical) | Ambrosius Bosschaert the Elder (1606) | [Cleveland Museum 1960.108 (CC0)](https://www.clevelandart.org/art/1960.108) |
| `thank-you-08` | *"Thank you. It’s already a favorite."* | *Roses* (lush luminous cream-green roses) | Vincent van Gogh (1890) | [Met Museum #436534 (CC0)](https://www.metmuseum.org/art/collection/search/436534) |

#### Wave 5B — Year-Round Everyday Thank-You (`thank-you-09` – `12`, Jan 1+ behind `CARD_EVERYDAY`)

| Slot ID | Existing Caption on `dev` | Curated Real Museum Artwork | Artist & Year | Official Free CC0 Source |
| :--- | :--- | :--- | :--- | :--- |
| `thank-you-09` | *"Thank you for a lovely afternoon."* | *Bridge over a Pond of Water Lilies* | Claude Monet (1899) | [Met Museum #437127 (CC0)](https://www.metmuseum.org/art/collection/search/437127) |
| `thank-you-10` | *"Thanks for the company."* | *Garden at Sainte-Adresse* (sunny terrace by the sea) | Claude Monet (1867) | [Met Museum #437133 (CC0)](https://www.metmuseum.org/art/collection/search/437133) |
| `thank-you-11` | *"Thank you. It didn’t last the day."* | *Bouquet of Sunflowers* | Claude Monet (1881) | [Met Museum #437112 (CC0)](https://www.metmuseum.org/art/collection/search/437112) |
| `thank-you-12` | *"Thank you for being next door."* | *Bouquet of Flowers in a Glass Vase* (or Van Gogh *Irises* `#436528`) | Ambrosius Bosschaert (1621) / Van Gogh (1890) | [NGA #94743 (CC0)](https://www.nga.gov/collection/art-object-page.94743.html) · [Met #436528 (CC0)](https://www.metmuseum.org/art/collection/search/436528) |

---

## 4. Best Free Commercial-Use Museum Portals (For Browsing More)

If you want to browse visually and swap any selection above for a painting that speaks even more to your own eye, stick strictly to these **verified CC0 / Public Domain** portals:

1. **The Metropolitan Museum of Art — Open Access (CC0):** https://www.metmuseum.org/art/collection/search?showOnly=openAccess *(490,000+ free high-res commercial-use artworks; filter by "Open Access")*
2. **National Gallery of Art, Washington, D.C. (CC0):** https://www.nga.gov/open-access-images.html *(50,000+ ultra-high-res paintings, click the download arrow right on each artwork page)*
3. **Cleveland Museum of Art — Open Access (CC0):** https://www.clevelandart.org/art/collection_search *(Check "Open Access" — incredible Dutch still lifes, Impressionism, Nativity art)*
4. **Art Institute of Chicago — Public Domain (CC0):** https://www.artic.edu/collection?is_public_domain=1 *(Direct IIIF high-res downloads, amazing Monet/Impressionism & Japanese prints)*
5. **Rijksmuseum, Amsterdam — Rijksstudio (CC0):** https://www.rijksmuseum.nl/en/rijksstudio *(Dutch winter skaters, golden-age florals, Ohara Koson snow prints)*
6. **Smithsonian Open Access (CC0):** https://www.si.edu/openaccess *(4.5M+ CC0 items — Henry Ossawa Tanner, American winter paintings, historic botanicals)*
7. **Library of Congress — Free to Use and Reuse:** https://www.loc.gov/free-to-use/ *(Curated holiday sets, Thomas Nast, vintage illustrations, authentic historic photography)*
8. **Artvee (Visual Discovery Engine across all CC0 Museums):** https://artvee.com *(Fastest way to browse *Winter*, *Christmas*, *Still Life*, *Botanicals* visually — just verify the museum/PD tag before downloading)*

---

## 5. Exact Scope of Changes (Assuming Waves 1–5 Are Already Almost Done!)

**Good news:** Because Waves 1–5 already built the complete card engine, Photo-Front studio, Thank-You collections, and web-served image architecture, **the engineering scope to swap to 100% authentic museum art is very small — roughly 2–3 days total, with ZERO architectural rework and ZERO database migrations!**

### What Stays 100% Untouched
- Zero database migrations.
- Zero changes to guest open-before-signup (Wave 1), 2 free photo/voice cards & list media (Wave 2), send-flow step order / link names / Right away / opt-in travel / Quick seal (Wave 3), warm Mantel welcome & Photo-Front studio (Wave 4), or Thank-You / Everyday scheduling & cream envelopes (Wave 5).

### Exact Work Required (3 Clean, Small Pieces)

1. **Automated Asset Prep Script (~2 hours — 1 new dev script):**
   - Add `scripts/web/prepare-card-art.mjs` (using `sharp`, already installed in the repo) that reads a folder of downloaded high-res museum JPG/TIFFs + a small JSON manifest and automatically outputs all 4 required Pantopus sizes per card:
     - `public/holiday-cards/card/<id>.jpg` (`1214 × 1295`, full-bleed trimmed art)
     - `public/holiday-cards/<id>.jpg` (`960 × 1022` with exact `#f7f0e2` cream border)
     - `public/holiday-cards/<id>-thumb.jpg` (`360 × 383`)
     - `public/holiday-cards/share/<id>-link.jpg` (`1200 × 630` card lying on crimson/cream envelope for email & link previews)
2. **Backend Catalog Swap + `credit` Field (~3 hours — 1 file: `backend/services/holidayCards.js`):**
   - Replace `thank-you-01..12` images in-place.
   - Add the new curated museum Christmas designs using new IDs (`christmas-2026-106` through `christmas-2026-145`) so **even already-shipped iOS & Android builds automatically load all new museum artwork from `/holiday-cards/<id>.jpg` with ZERO app-store release required!**
   - Move retired AI IDs (`christmas-2026-01..105`) into a read-only `LEGACY_DESIGNS` lookup inside `designById()` so every previously sent card keeps its exact original art forever without breaking.
   - Add an optional `credit` string on each design (e.g., `"Claude Monet · c. 1868–73 · Cleveland Museum of Art"`), returned on `GET /api/mailbox/cards`, `GET /api/mailbox/cards/designs`, and `cardView()`. Older apps ignore it safely.
3. **Subtle Museum Credit Line + Mobile Fan Update (~0.5–1 day — ~6 small files across Web, iOS, Android):**
   - **Web:** Show `credit` in small muted serif on `/cards/[slug]` (`PublicCards.tsx`), `CardRack`, and in the opened card’s `⋯` / info footer (`CardTable.tsx`).
   - **iOS & Android:** Show `credit` in `CardRack` / card info sheet, and update the 3 bundled Mailbox entry `fan` cards (`HolidayCardArt.swift:76` & `HolidayCardArt.kt:75`) + replace the 3 fan images so the Mailbox door showcases authentic museum paintings on the next mobile build.

---

## 6. Recommended Phased Rollout

- **Phase A — Immediate Trust Fix (1–2 days):**
  1. Download the **12 Thank-You museum artworks** above → run prep script → swap `thank-you-01..12` in-place.
  2. Download **9–15 Hero Museum Masterpieces** (top pick for each collection + *Christmas with Jesus Christ*) → update `OPENING` + all ads & `/cards` hero pages (never show AI faces in ads!).
  3. Ship the subtle `credit` line on Web/iOS/Android.
  4. Lead marketing & screenshots with **Wave 4.2 Photo-Front Cards** (real family photos!) + tactile wax-seal opening + museum paintings.
- **Phase B — 100% Zero-AI Active Catalog (2–3 days):**
  1. Finish downloading all ~36–40 Christmas museum & vintage public-domain pieces above.
  2. Retire all remaining AI designs (`christmas-2026-01..105`) into `LEGACY_DESIGNS`, switch `COLLECTIONS` to the curated museum catalog, and update the 3 mobile `fan` previews.
- **Phase C — Long-Term Signature Moat (Post-Christmas / 2027):**
  1. Add 4–6 pure **Letterpress Stationery** designs (zero imagery — embossed cotton paper, clean typography, classic botanical line engravings).
  2. Commission 1–2 real independent watercolor/gouache illustrators (8–12 signature Birthday, Thinking of You, New Home, Thank You cards) with `"Illustrated by [Artist Name]"` credited right on every card.
