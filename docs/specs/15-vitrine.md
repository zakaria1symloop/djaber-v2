# 15 — Vitrine (public website redesign) `[direction 22/12/2026]`

Request of the direction (22/12/2026): the public site is too basic; it must show AI, social media and e-commerce, with dynamic showcases. Replaces the « light restyle » of 01 §4.1. Built **section by section**: each section is written here with its code, and approved by Houssem before the next one.

## 1. Rules of every section

- **Audience**: merchants in Algeria who sell on Facebook and Instagram. Goal: start the 14-day trial. End customers only come for their parcel (`/s/:code`).
- **Colours**: Djaber's own colours only: black, white and the greys of the tokens. No green, orange, blue or red, no colour gradient, no glow (Houssem, 22/12/2026). The coloured accents of 08 §1 are signals of the app, not of the vitrine.
- **Design**: the existing dark tokens and fonts (08 §1), no token change, no new library. White is used in large areas only for what the merchant gets.
- **Only what works today**: no mobile app (on hold, direction 15/10), no WhatsApp / TikTok, no online payment by end customers (test mode), no reply time in seconds.
- **Examples** are fictional shops, marked « démo » and « Exemple avec des boutiques fictives ».
- **Texts**: title and text of the hero, features and plans stay in the CMS / API; everything else is in the fr / ar / en catalogue (`web-public.*.json`). No API, database or admin change.
- **From one section to the next: an object, never a line nor a gap** (Houssem, 23/12/2026). While the visitor scrolls, something of the section leaves it and lands in the next one, where it is used: the order of the hero becomes the parcel in front of the shop; the parcel at the door gives the photo of the bag, the first post that Djaber reads in section 3. One object per passage, driven by the scroll, absent with reduced motion (`vitrine/handover.tsx`: a new section adds one entry to the list).
- **Checked** at 360, 390, 768, 1024 and 1440 px, fr / ar (RTL) / en, keyboard, reduced motion, axe.

| Section | State |
|---|---|
| 1. Header and hero | approved by Houssem 22/12/2026 (second version: black and white, order sheet in place of the dashboard copy, more information) |
| 2. From the order to the customer's door (orders, delivery) — §4 | fifth version built 23/12/2026, waiting for approval |
| 3. Your page becomes your shop (Facebook, Instagram) — §3 | approved by Houssem 23/12/2026 (third version) |
| 4. A stock that is always right (stock, purchases, counter sales, cash) | planned |
| 5. The AI answers, you stay in control (inbox, agent, customers) | planned |
| 6. Your figures, clear (statistics, reports, Google Sheets) | planned |
| 7. Start today (3 steps, plans, last call, footer) | planned |

Order changed on 23/12/2026 (Houssem): the hero and « Votre page devient votre boutique » both show Facebook and Instagram, so delivery stands between them. **Two sections that follow each other never show the same subject.** And **no section repeats the composition of another one** (Houssem, 23/12/2026): the place of the title, the structure and the way it moves are new each time. Never again a title at the start, a text at the end and three blocks side by side. What stays the same: black, white and greys, the fonts, the quality of the photos.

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

## 3. Section 3 — your page becomes your shop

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

**The scene**: a clean street (road, pavement, low white wall, palms, street lamps), a pale Algiers far behind. The visitor scrolls and the van takes the parcel from the shop to the door:

| Along the street | What happens |
|---|---|
| The shop « Dar Zina · démo » | the parcel that came from the hero waits in front of it; the van takes it |
| Sign 1 | three checks, one after the other: cliente appelée, commande confirmée, bordereau prêt |
| Sign 2 | « Livraison ajoutée », the price counts up to 600 DA; « 69 wilayas, un prix pour chacune » |
| Sign 3 | « Votre client suit son colis », the line moves to « En livraison » |
| The customer's house | the parcel jumps out and lands on the step, the door opens; « Livré. », encaissé à la porte : 6 800 DA |

- Also moving, with the van only: its wheels turn, it leans a little when it speeds up or brakes, its headlights light the street, each lamp lights up when it comes near. Scrolling up plays everything back. Nothing moves by itself, so there is no pause button. The section stays two screens (four in version 2).
- 600 DA is the default home delivery to Oran of a new shop; 6 800 DA = the bag of the example (6 200 DA) + 600 DA. No town and no courier is named; the van says « توصيل · Livraison ».
- The street is 80 % of the screen, all of it below 768 px (80 % of a phone would be too small). It comes out of the dark and goes back into it on both sides. In Arabic the van drives from right to left.
- Reduced motion: the street is a long picture that the visitor pushes sideways (keyboard too); everything is written.
- The pictures are original, computed for Djaber (200 KB together, loaded one screen before). The signs are real text, in reading order.

Test: AT-PUB-08; the drive, the moments and the amounts in `features/public/vitrine/road.spec.ts`.
