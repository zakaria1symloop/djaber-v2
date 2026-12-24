# 15 — Vitrine (public website redesign) `[direction 22/12/2026]`

Request of the direction (22/12/2026): the public site is too basic; it must show AI, social media and e-commerce, with dynamic showcases. Replaces the « light restyle » of 01 §4.1. Built **section by section**: each section is written here with its code, and approved by Houssem before the next one.

## 1. Rules of every section

- **Audience**: merchants in Algeria who sell on Facebook and Instagram. Goal: start the 14-day trial. End customers only come for their parcel (`/s/:code`).
- **Colours**: Djaber's own colours only: black, white and the greys of the tokens. No green, orange, blue or red, no colour gradient, no glow (Houssem, 22/12/2026). The coloured accents of 08 §1 are signals of the app, not of the vitrine.
- **Design**: the existing dark tokens and fonts (08 §1), no token change, no new library. White is used in large areas only for what the merchant gets.
- **Only what works today**: no WhatsApp / TikTok, no online payment by end customers (test mode), no reply time in seconds. **Mobile app**: Houssem asked on 23/12/2026 to keep its block of `CmsEntry(features)` on the landing, shown as available, without « Bientôt »; it is not built (project log §8 row 3.3, PV-01 D6). **À arbitrer par le fondateur before the page goes online.**
- **Examples** are fictional shops, marked « démo » and « Exemple avec des boutiques fictives ».
- **Texts**: title and text of the hero, features and plans stay in the CMS / API; everything else is in the fr / ar / en catalogue (`web-public.*.json`). No API, database or admin change.
- **From one section to the next: an object and a clear space, never a line** (Houssem, 23/12/2026). 160 px between two sections, 96 px on phones. While the visitor scrolls, something of the section leaves it, crosses the space and lands in the next one, where it is used; it must make sense for a visitor (« a parcel delivered at home does not go back to Instagram »): the order of the hero → the parcel in front of the shop · the parcel delivered → the notification of the sale above the prices · Instagram in the Pro plan → the phone that shows the page · a product of the catalogue → its place on the shelf · the phone of the shelves → the phone of the features. One object per passage, driven by the scroll, absent with reduced motion (`vitrine/handover.tsx`: a new section adds one entry to the list).
- **Checked** at 360, 390, 768, 1024 and 1440 px, fr / ar (RTL) / en, keyboard, reduced motion, axe.

| Section | State |
|---|---|
| 1. Hero | approved by Houssem 22/12/2026 (second version: black and white, order sheet in place of the dashboard copy, more information) |
| 2. From the order to the customer's door (orders, delivery) — §4 | fifth version accepted 23/12/2026; the delivery companies added the same day, waiting for approval |
| 3. An AI salesperson for your page, from 0 DA (plans) — §5 | built 23/12/2026, waiting for approval |
| 4. Your page becomes your shop (Facebook, Instagram) — §3 | approved by Houssem 23/12/2026 (third version) |
| 5. A stock that is always right (stock, purchases, counter sales, cash) — §6 | built 23/12/2026, waiting for approval |
| 6. Features: a day with Djaber (the six blocks of the CMS) — §7 | built 23/12/2026, waiting for approval |
| Header (every public page) — §2 | second version built 23/12/2026 (design only), waiting for approval |
| Footer (every public page) — §8 | built 23/12/2026, waiting for approval |
| The other public pages — §9 | built 23/12/2026, waiting for approval |

Order changed on 23/12/2026 (Houssem): the hero and « Votre page devient votre boutique » both show Facebook and Instagram, so delivery stands between them. **Two sections that follow each other never show the same subject.** And **no section repeats the composition of another one** (Houssem, 23/12/2026): the place of the title, the structure and the way it moves are new each time. Never again a title at the start, a text at the end and three blocks side by side. What stays the same: black, white and greys, the fonts, the quality of the photos.

Plan of 23/12/2026 (Houssem): « Fonctionnalités » and « Un vendeur IA pour votre page, à partir de 0 DA » stay on `/` with their content, redesigned; the prices are the third section. The two sections planned before (« L'IA répond, vous gardez la main », « Vos chiffres, clairs ») are dropped: the features section covers them. Left out: automatic sending to the courier (not proven), product suggestions (services are never suggested, row 55), unfinished orders (row 88), sentiment analysis, loyalty offers. **EcoTrack** is shown with ZR Express and Yalidine at Houssem's request (23/12/2026); it has never been tested with a real account (project log §8, 6.4.1): **à arbitrer par le fondateur before the page goes online**.

## 2. Section 1 — header and hero (`/`)

**Header** (every public page, 03 PUB-01): stays at the top while scrolling, 64 px on phones and 72 px above. Below 640 px the menu also holds FR · AR · EN and, on the status page, « S'abonner aux incidents (e-mail) ». Same content as before; since 23/12/2026 (Houssem) it looks like the footer (§8): plain text on black, no line under it, the languages in the font of the links, links of 15 px, menu lines of 44 px, nothing that moves.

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

## 3. Section 4 — your page becomes your shop

Features shown: connecting Facebook pages and Instagram accounts (CHN-01, CHN-02), page analysis (CHN-08), agent prepared from past conversations (AGT-03), page figures from Meta (CHN-07).

Third version, 22/12/2026. Refused by Houssem: a grid of 8 drawn posts (not professional), then a strip of photos crossing a black / white line (a carousel: no social network, no AI at work). **This scene must show the three at a glance: social network, AI, commerce.**

**The scene**, from left to right (from right to left in Arabic):
1. a phone with the Instagram page of a fictional shop: name, posts, followers, grid of 9 photos;
2. the AI: the photo of the post leaves the phone and grows in a viewfinder; a line reads it; in the merchant's own caption the words taken (name, price) are marked; name, category and price are written below;
3. the catalogue, in white: the photo lands in its place with name and price; the count goes up; at the end the import button.

Same rules as the real analysis: the « −20 % ce week-end » post is « Pas un produit » and goes back to the phone; the bangle without a price is « À compléter » and is not imported with the others. 9 posts → 8 products → 7 imported. The captions are written as shops write them (French, Arabic), the same in the three interface languages.

About 19 s, faster and faster, then 7 s on the result, in a loop. It plays only on screen; button pause / play; with « reduced motion » the full catalogue is shown at once. Screen readers get one sentence. The travelling photo is one element that changes place and size (translate and scale only). Under 768 px there is no viewfinder: the photo grows over the grid and the caption is under the phone.

**The photos**: 8 products in `features/public/vitrine/photos`, black and white, 640 × 800, 16 to 59 KB each. Original images computed for Djaber (no photo bank, no licence, no real brand). No cartoon drawing of a product in the next sections: this kind of photo.

**Two panels under the scene**: the figures of the page (impressions over 30 days with their curve, followers, engagements) · the agent prepared from past conversations (real questions, then the suggested instructions: languages, tone, frequent questions).

Test: AT-PUB-07; posts, prices, timeline and curve in `features/public/vitrine/posts.spec.ts`.

## 4. Section 2 — from the order to the customer's door

Features shown: confirmation of the order (ORD-04), price by wilaya (DLV-01), label (DLV-06), tracking (DLV-04, PUB-08), cash on delivery (04 §1.4).

Versions: (1) photo, map and tracking page side by side: refused, same style as section 3. (2) a van that drives past road signs, full screen: good idea but too much; given to the direction as one file that works alone, `vitrine-section-livraison.zip`, next to this repository; code in commit `76c86ae6`. (3) a departures board: refused; code in commit `e08f060b`. (4) the van from Algiers to Tamanrasset: the fade was kept, the ground looked like the moon and the list of towns was refused; code in commit `136ac0bd`. (5) the one below.

**Houssem's requests for (5)**: a much simpler background that looks like the Earth; the flow of version 2, not a list of towns; more animation; the 80 % and the fade on both sides stay.

**The delivery companies** (Houssem, 23/12/2026): above the shop, ZR Express, Yalidine and EcoTrack (DLV-03) turn like a wheel, slower and slower; the one in front is taken (ZR Express first, the visitor can click another one) and only then its van comes, with its logo. Official logos, taken from the sites of the companies on 23/12/2026 (zrexpress.net, yalidine-express.com.dz, ecotrack.dz), in one colour (`vitrine/couriers.tsx`).

**The scene**: a clean street (road, pavement, low white wall, palms, street lamps), a pale Algiers far behind. The visitor scrolls and the van takes the parcel from the shop to the door:

| Along the street | What happens |
|---|---|
| The shop « Dar Zina · démo » | the parcel that came from the hero waits in front of it; the van takes it |
| Sign 1 | three checks, one after the other: cliente appelée, commande confirmée, bordereau prêt |
| Sign 2 | « Livraison ajoutée », the price counts up to 600 DA; « 69 wilayas, un prix pour chacune » |
| Sign 3 | « Votre client suit son colis », the line moves to « En livraison » |
| The customer's house | the parcel jumps out and lands on the step, the door opens; « Livré. », encaissé à la porte : 6 800 DA |

- Also moving, with the van only: its wheels turn, it leans a little when it speeds up or brakes, its headlights light the street, each lamp lights up when it comes near. Scrolling up plays everything back. Nothing moves by itself, so there is no pause button. The section stays two and a half screens: half a screen for the companies, two for the street.
- 600 DA is the default home delivery to Oran of a new shop; 6 800 DA = the bag of the example (6 200 DA) + 600 DA. No town is named.
- The street is 80 % of the screen, all of it below 768 px (80 % of a phone would be too small). It comes out of the dark and goes back into it on both sides. In Arabic the van drives from right to left.
- Reduced motion: the street is a long picture that the visitor pushes sideways (keyboard too); everything is written.
- The pictures are original, computed for Djaber (200 KB together, loaded one screen before). The signs are real text, in reading order.

Test: AT-PUB-08; the drive, the moments and the amounts in `features/public/vitrine/road.spec.ts`.

## 5. Section 3 — an AI salesperson for your page, from 0 DA

Content unchanged: title with the lowest price, « Crédits inclus chaque mois… », every plan of `GET /plans` with the same lines, prices, « Populaire » and links as /pricing (PUB-02, D60), « Voir les tarifs ».

**A hanging shop sign**: the title is written on the first board, its price very large; each plan is a board hung under it by two cords, one under the other (never three cards side by side). The popular plan is the white one. The boards swing a little with the scroll, like real ones, each one pulled by the one above it, and come back to rest in a few seconds; never more than 16°, so the text stays readable. On top, the notification « Colis livré · CMD-1042 · 6 800 DA » that comes from the parcel delivered in section 2: a sale is made, here is what the seller costs. With reduced motion nothing swings. No plan or API error: same messages as /pricing.

Test: AT-PUB-09; the swing in `features/public/vitrine/swing.spec.ts`.

## 6. Section 5 — a stock that is always right

Features shown: online orders reserve the stock (ORD-04), counter sales (GDS-07), cash register (GDS-08), purchases (GDS-06), low-stock alert (CAT-09).

**A wall of shelves** that goes on in the dark on both sides; the title stands in one of its compartments. What stands on a shelf is always the number on its label, one photo per product. In a loop, only while it is on screen, with a pause button:

| Step | On the shelves | On the merchant's phone |
|---|---|---|
| start | 3 bags, 5 perfumes, 2 creams (low stock), 9 lipsticks | earlier movements, cash register 12 400 DA |
| online order | a bag leaves: 2 | « Commande en ligne −1 » |
| counter sale | two perfumes leave: 3, the label turns black, « Stock bas » (minimum 3) | « Vente au comptoir −2 », cash register 22 200 DA, then « Stock bas · 3 restants » |
| purchase received | six creams arrive: 8, the alert goes | « Achat reçu +6 » |

With reduced motion the end is shown at once. Screen readers get one sentence. The photos are original (37 KB together).

Test: AT-PUB-10; stock, alerts and cash in `features/public/vitrine/stock.spec.ts`.

## 7. Section 6 — features: a day with Djaber

Content unchanged: title and blocks of `CmsEntry(features)`, word for word and in their order, « Toutes les fonctionnalités »; « Essai gratuit » is added because the page ends here.

**The phone stays in the middle of the screen, the hours pass on both sides of it**, very large, while the visitor scrolls; the clock runs from one hour to the next and each block has its hour and its screen: 02:14 messages (the AI answers a photo and a voice message in Darija) · 09:30 an order · 11:05 the parcel sent, its label, its tracking · 15:40 the stock (the one of section 5 at the end of its day) · 19:00 the week in figures · 22:30 the notifications on the locked phone. On a computer the title of the block is on one side and its text on the other; on a phone they are under it, beside it when the phone is held sideways.

- The screens follow the order of the blocks: a block added in the CMS after the sixth keeps the last screen and the last hour. Figures and names are those of the fictional shop.
- All the blocks stay in the page for screen readers and search engines; the clock and the phone are hidden from them. Reduced motion: a list, each block with its hour and its screen. CMS error: the message of the section, as before.

Test: AT-PUB-11; the clock in `features/public/vitrine/day.spec.ts`.

## 8. Footer (every public page)

Request of Houssem (23/12/2026): very simple, no animation, same content as before.

Content (03 PUB-01), in this order: Conditions · Confidentialité · Cookies · Règles de contenu · Suppression des données · Supprimer mon compte · Statut · Contact; © Djaber.ai and the year; Google Play and App Store, « bientôt disponible »; FR · AR · EN below 640 px, where the header hides it.

**Plain text on black**: the links in one line, under them the copyright on one side and the two stores on the other. No box, no icon, no line above, nothing that moves. Below 768 px the links are in two columns, each one 44 px high.

« Bientôt disponible » stays under the stores because the content does not change; it contradicts the mobile app block of §7, shown as available (§1). **The answer of the founder about the mobile app decides both.**

Test: PUB-01 (landing) in `apps/web/e2e/m11-public.spec.ts`.

## 9. The other public pages

Request of Houssem (23/12/2026): all the pages at once, the design of the landing, **as few animations as possible**, responsive first, professional and never overwhelming. **Content unchanged: same texts, same blocks, no section added.** Pages: /features, /pricing, /help-center and its guides, /status and its links, /legal/:key, /account/deletion, /meta/data-deletion/:code, /s/:code, /login, /signup and the other account pages, the public 404.

**Rules of all of them** (`features/public/page.tsx`, `calm.module.css`)

- One frame: the margins of the header and the footer, the title at the start, then the content. A reading page (guide, legal text) stays on one narrow column.
- Black, white and greys. One white board per page at most: the thing that counts. Colour only for a form error and for the final deletion button.
- **Nothing moves**: no entrance, no movement on hover, no scene.
- No text under 13 px, reading text 16–17 px, no typewriter font, no label in capitals. Fields and main buttons are 48 px high on phones and on computers.
- The figures of a title are written in the font of the text; an amount is read from left to right in Arabic too.
- The loading state has the shape of the page.

**Each page**

| Page | Layout |
|---|---|
| /features | the title, then one board per block of `CmsEntry(features)`, each with its still phone screen (those of §7); the first is white and takes the full width, the next ones go by two from 1024 px. « Exemple avec une boutique fictive » under them (§1) |
| /pricing | one board per plan, one under the other: name and price, what is included, the button; the popular plan is white. Questions under them |
| /help-center | search, categories at the side from 1024 px and in a strip that slides on phones, guides separated by thin lines, contact board |
| /status | the state in one large sentence, one line per service; an incident is a white board; history under it |
| /legal/:key | the text on one column, versions and their differences in black and white |
| /account/deletion | the steps and the form side by side from 1024 px, one under the other on phones |
| /meta/data-deletion/:code | the state in one sentence, code and dates |
| /s/:code | a white board: shop, order, the state in one large sentence, the five steps (a list on phones, a bar from 640 px); under it the courier, the history, « Signaler ce vendeur » |
| /login, /signup, password, e-mail, invitation, new shop | one column on black, no box |

Checked: 20 pages × 8 sizes (320 to 1920 px, and a phone held sideways) × fr / ar / en: no sideways scroll, no text cut, no missing translation.

**Showing the site on a phone (local only)**: /status, the account pages, the help search and the forms load their data in the browser; on the Wi-Fi address, `localhost` is the phone itself. The local build is made with `NEXT_PUBLIC_API_URL=` and `LOCAL_API_PROXY=http://localhost:4010` (`next.config.ts`): the site passes the calls on to the API. Without this variable nothing changes.

Tests: AT-PUB-01 to 05, AT-AUTH-01 to 06 and 08, `m10-status`, `m3-data-deletion`.
