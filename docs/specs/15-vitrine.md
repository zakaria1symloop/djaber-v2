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
| 2. From the order to the customer's door (orders, delivery) — §4 | built 23/12/2026, waiting for approval |
| 3. Your page becomes your shop (Facebook, Instagram) — §3 | approved by Houssem 23/12/2026 (third version) |
| 4. A stock that is always right (stock, purchases, counter sales, cash) | planned |
| 5. The AI answers, you stay in control (inbox, agent, customers) | planned |
| 6. Your figures, clear (statistics, reports, Google Sheets) | planned |
| 7. Start today (3 steps, plans, last call, footer) | planned |

Order changed on 23/12/2026 (Houssem): the hero and « Votre page devient votre boutique » both show Facebook and Instagram, so delivery stands between them. **Two sections that follow each other never show the same subject; the design stays the same, the idea of the scene changes.**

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

Features shown: confirmation call (ORD-04), price by wilaya and free delivery (DLV-01, DLV-02), label (DLV-06), tracking (DLV-04), public tracking page (PUB-08), parcels to act on (DLV-08).

**The scene** follows one parcel, from Algiers to Tamanrasset, in three parts (from right to left in Arabic; the map is never mirrored):
1. the photo of the parcel at each stage: open with the bag inside, closed, labelled, in the van, at the door; under it the lines of the order, written once they are decided;
2. the map of the 69 wilayas: they light up from Algiers outwards with a few prices, then the parcel follows national road 1 through Ghardaïa and In Salah;
3. in white, what the customer sees on the tracking page `/s/:code`: the same five steps and the same sentences as the real page.

| Step | Photo | Order | Tracking page |
|---|---|---|---|
| call, then confirmed | open carton | Confirmation: by phone | – |
| prices, then the price of Tamanrasset | closed carton | delivery 1 400 DA, to collect 7 600 DA | – |
| label | label on the carton | | Créée |
| leaves Algiers · passes through In Salah · reaches Tamanrasset | in the van | | Ramassée · En transit · En livraison |
| delivered | at the door | « À encaisser » becomes « Encaissé » (cash on delivery, 04 §1.4) | Livrée |

- The prices are the default grid of a new shop (`DEFAULT_FEES`); a unit test compares them.
- About 24 s, then in a loop. It plays only on screen; button pause / play; with « reduced motion » the delivered parcel is shown at once. Screen readers get one sentence.
- Under 768 px the photo and the map share one frame: the map is shown for the prices and the road.
- The map is a drawing made for this page (rounded coordinates, no map service). The 5 photos are original images computed for Djaber, 640 × 800, 29 to 52 KB.
- Not shown, because not proven with a real account: sending to the courier by itself, asking the courier for a new attempt (only EcoTrack offers it). No courier is named in the scene.

**Two panels under the scene**: the price grid (home, stop desk, free home delivery from an amount) · the parcels that need the merchant (customer unreachable, no movement for more than 5 days, refused), each with what to do.

Test: AT-PUB-08; map, prices and timeline in `features/public/vitrine/parcel.spec.ts`.
