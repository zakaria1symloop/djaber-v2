# 15 — Vitrine (public website redesign) `[direction 22/12/2026]`

Request of the direction (22/12/2026): the public site is too basic; it must show AI, social media and e-commerce, with dynamic showcases. Replaces the « light restyle » of 01 §4.1. Built **section by section**: each section is written here with its code, and approved by Houssem before the next one.

## 1. Rules of every section

- **Audience**: merchants in Algeria who sell on Facebook and Instagram. Goal: start the 14-day trial. End customers only come for their parcel (`/s/:code`).
- **Design**: the existing dark tokens and fonts (08 §1), no token change, no new library. Rounded 18–20 px corners are used only for the drawn chat and dashboard panels.
- **Only what works today**: no mobile app (on hold, direction 15/10), no WhatsApp / TikTok, no online payment by end customers (test mode), no reply time in seconds.
- **Examples** are fictional shops, marked « démo » and « Exemple avec des boutiques fictives ».
- **Texts**: title and text of the hero, features and plans stay in the CMS / API; everything else is in the fr / ar / en catalogue (`web-public.*.json`). No API, database or admin change.
- **Checked** at 360, 390, 768, 1024 and 1440 px, fr / ar (RTL) / en, keyboard, reduced motion, axe.

| Section | State |
|---|---|
| 1. Header and hero | built 22/12/2026, waiting for approval |
| 2–9. The merchant's day · showcases · dashboard · languages · how to start · features · prices · last call and footer | to plan |

## 2. Section 1 — header and hero (`/`)

**Header** (every public page, 03 PUB-01): stays at the top while scrolling, 64 px on phones and 72 px above. Below 640 px the menu also holds FR · AR · EN and, on the status page, « S'abonner aux incidents (e-mail) ».

**Hero**, top to bottom: the question « Vous vendez sur Facebook ou Instagram ? » · title and text of `CmsEntry(landing)` · « Essai gratuit » (→ `/signup`) and « Voir les fonctionnalités » (→ `/features`) · « Plan Pro pendant l'essai, puis plan Gratuit. Aucune carte bancaire demandée. » (D60: trial = Pro plan, no provider) · the scene.

**The scene**: the customer's chat, the Djaber mark, the merchant's dashboard. Side by side from 1024 px, stacked below.

| Step | Chat | Djaber mark | Dashboard |
|---|---|---|---|
| 1 | the customer sends a photo and asks the price | the message comes in | before the order |
| 2 | the AI answers price and stock | writes, then answers | – |
| 3 | the customer gives size, office, name, phone (masked) | the message comes in | – |
| 4 | recap: article, delivery, total, cash on delivery, « confirm? » | writes, then answers | – |
| 5 | the customer says yes | the message comes in | – |
| 6 | the AI gives the order number | « Commande créée » | the order arrives with status NOUVELLE (ORD-02), « Commandes du jour » +1, « À confirmer » +1, stock −1 |

- Two examples that follow each other: a fashion shop on **Messenger** (Darija, Arabic script) and a beauty shop on **Instagram** (Arabizi and French). The conversation is the same in the three interface languages; the dashboard is in the visitor's language.
- No revenue figure: the real dashboard counts it at delivery (04 §4).
- Buttons: Messenger / Instagram (starts that example), pause / play. It plays only while it is on screen. With « reduced motion » the finished order is shown, without movement.
- Screen readers get one sentence that describes the scene; the drawing itself is hidden from them.
- Test: AT-PUB-06; logic in `features/public/vitrine/scenes.spec.ts`.
