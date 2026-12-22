# 15 — Vitrine (public website redesign) `[direction 22/12/2026]`

Request of the direction (22/12/2026): the public site is too basic; it must show AI, social media and e-commerce, with dynamic showcases. Replaces the « light restyle » of 01 §4.1. Built **section by section**: each section is written here with its code, and approved by Houssem before the next one.

## 1. Rules of every section

- **Audience**: merchants in Algeria who sell on Facebook and Instagram. Goal: start the 14-day trial. End customers only come for their parcel (`/s/:code`).
- **Colours**: Djaber's own colours only: black, white and the greys of the tokens. No green, orange, blue or red, no colour gradient, no glow (Houssem, 22/12/2026). The coloured accents of 08 §1 are signals of the app, not of the vitrine.
- **Design**: the existing dark tokens and fonts (08 §1), no token change, no new library. White is used in large areas only for what the merchant gets.
- **Only what works today**: no mobile app (on hold, direction 15/10), no WhatsApp / TikTok, no online payment by end customers (test mode), no reply time in seconds.
- **Examples** are fictional shops, marked « démo » and « Exemple avec des boutiques fictives ».
- **Texts**: title and text of the hero, features and plans stay in the CMS / API; everything else is in the fr / ar / en catalogue (`web-public.*.json`). No API, database or admin change.
- **Checked** at 360, 390, 768, 1024 and 1440 px, fr / ar (RTL) / en, keyboard, reduced motion, axe.

| Section | State |
|---|---|
| 1. Header and hero | approved by Houssem 22/12/2026 (second version: black and white, order sheet in place of the dashboard copy, more information) |
| 2. Your page becomes your shop (Facebook, Instagram) | built 22/12/2026, waiting for approval |
| 3. The AI answers, you stay in control (inbox, agent, customers) | planned |
| 4. From the order to the customer's door (orders, delivery) | planned |
| 5. A stock that is always right (stock, purchases, counter sales, cash) | planned |
| 6. Your figures, clear (statistics, reports, Google Sheets) | planned |
| 7. Start today (3 steps, plans, last call, footer) | planned |

Plan approved by Houssem on 22/12/2026. Sections 2 to 6 take the place of the 6 CMS feature cards on `/`; the cards stay on `/features`. Until section 6 is built, the cards stay on `/` under the sections already made. Left out: automatic sending to the courier (not proven), product suggestions (services are never suggested, row 55), unfinished orders (row 88), sentiment analysis, loyalty offers. **EcoTrack is not named** until it is tested with a real account (project log §8, 6.4.1).

## 2. Section 1 — header and hero (`/`)

**Header** (every public page, 03 PUB-01): stays at the top while scrolling, 64 px on phones and 72 px above. Below 640 px the menu also holds FR · AR · EN and, on the status page, « S'abonner aux incidents (e-mail) ».

**Hero**, top to bottom: the question « Vous vendez sur Facebook ou Instagram ? » · title and text of `CmsEntry(landing)` · « Essai gratuit » (→ `/signup`) and « Voir les fonctionnalités » (→ `/features`) · « Plan Pro pendant l'essai, puis plan Gratuit. Aucune carte bancaire demandée. » (D60: trial = Pro plan, no provider) · the scene · four facts.

**The scene** is one frame in three parts: the customer's chat (dark) · what Djaber does (black) · the merchant's order sheet (white). Side by side from 1024 px; from 768 px the sheet goes under the two others; below, the three are stacked.

| The customer / the AI in the chat | What Djaber does (each line is ticked when done) | Order sheet |
|---|---|---|
| the customer sends a photo and asks the price | Reads the message and the photo (language, article recognised) | article, variant, price |
| the AI answers price and stock | Checks the price and the stock | – |
| the customer gives size, office, name, phone (masked) | Notes the customer and the address | customer, phone |
| the AI sums up: article, delivery, total, cash on delivery, « confirm? » | Adds the delivery, sums up | delivery, payment, total |
| the customer says yes, the AI gives the order number | Creates the order | number, « Nouvelle commande », status Nouvelle (ORD-02), orders of the day +1, to confirm +1, stock −1 |

- The labels of the sheet are visible from the start; a value is written only once the chat has given it. The line Nouvelle · Confirmée · Expédiée · Livrée shows the life of an order; an AI order starts at « Nouvelle ».
- Two examples that follow each other: a fashion shop on **Messenger** (Darija, Arabic script) and a beauty shop on **Instagram** (Arabizi and French). The conversation is the same in the three interface languages; the rest is in the visitor's language.
- No revenue figure: the real dashboard counts it at delivery (04 §4).
- Buttons in the chat header: Messenger, Instagram (starts that example), pause / play. The scene plays only while it is on screen. With « reduced motion » the finished order is shown, without movement.
- Screen readers get one sentence that describes the scene; the drawing itself is hidden from them.

**Facts** (what the product does today): 5 languages (Darija, Arabic, French, English, Arabizi) · 24 h/24, 7 j/7 with handover to the merchant · photos and voice messages understood · delivery built in (ZR Express, Yalidine) with tracking.

Test: AT-PUB-06; logic in `features/public/vitrine/scenes.spec.ts`.

## 3. Section 2 — your page becomes your shop

Features shown: connecting Facebook pages and Instagram accounts (CHN-01, CHN-02), page analysis (CHN-08), agent prepared from past conversations (AGT-03), page figures from Meta (CHN-07).

**The scene** (second version, 22/12/2026; the first one, a grid of 8 drawn posts, was refused by Houssem as not professional): one frame cut in two, the page on black, the shop on white, the Djaber mark on the line. A strip of posts moves slowly from the page to the shop; where a post crosses the line it becomes the product found in it: same photo, then category, name and price instead of the network and the caption. In the caption, what the AI takes (name, price) is white, the rest grey. A post without a price gives a product « Prix à compléter ». In Arabic the page is on the right and the strip moves to the left.

It is two copies of the same strip with the same movement, one per half (transform only). It moves only while it is on screen; button pause / play; with « reduced motion » it stands still with one photo across the line. Screen readers get one sentence.

**The photos**: 6 products of the fictional shop (bag, watch, face cream, bangle, sunglasses, perfume) in `features/public/vitrine/photos`, black and white, 640 × 800, 10 to 27 KB each. They are original images computed for Djaber (no photo bank, no licence, no real brand). No cartoon drawing of a product in the next sections: this kind of photo.

**Three facts with details**: you approve everything (30 last posts read for free; name, photo, category can be changed; missing price pointed out; product already there spotted) · your pages in figures (followers, impressions, engagements) · your agent already prepared (languages, tone, frequent questions, from past conversations).

Test: AT-PUB-07; captions and prices in `features/public/vitrine/posts.spec.ts`.
