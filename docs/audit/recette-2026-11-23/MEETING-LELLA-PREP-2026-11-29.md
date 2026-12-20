# Meeting with Lella Seba — preparation (29/11/2026)

Her message (26/11): « Je serai disponible lundi, mardi 8:30 à 10:30 ». The slot is confirmed by the owner, not by us.
Prepared from the live server (read only) on 29/11 morning. Language of the meeting: French. Say only what is written here
as « done »; everything marked **owner** is not promised in the meeting.

## 0. Dry run — the day before (≈ 30 min, in your shop H-07 and the super admin Edge window)
1. Super admin: open each page of §2 once (they must all load).
2. Recommendation demo of §4 (create the manual rule now, test it once on Messenger).
3. Integrations of §3: Settings › Intégrations › Google Sheets (H-07 has one connected), Livraison › Transporteurs › ZR « Tester la connexion », Grille des frais › « Copier depuis un transporteur » → preview → **Annuler**.
4. Open: `docs/audit/recette-2026-11-23/Recette-Boutique-de-Lalla-reponse-2026-11-24.xlsx` and `REPONSE-CLIENT-LALLA.md`.
5. Never create a real parcel, never a real payment, never write in her shops.

## 1. « Quelques anomalies ne sont pas claires »
- Ask her today which rows (numbers of her Excel) she wants explained, so you open them before the meeting.
- For each row: the status in our answer file + show it live (H-07). Her returned Excel is expected Monday 30/11.
- New since our 24/11 answer, worth showing (all live):
  - a conversation paused by the team gives itself back to the AI after 24 h of silence (her « l'agent ne répond pas » of 25/11);
  - connecting several Facebook pages at once works (tested with 3 pages on 25/11);
  - « stop-desk » is now « bureau » / « المكتب » everywhere;
  - new product: first choice « Un produit » / « Un service ou un produit digital »;
  - voice notes: places and products understood; when a note is not understood the customer gets « Je n'ai pas bien compris votre message vocal… » instead of a wrong answer; when unsure, the agent asks « تقصد … ؟ »;
  - Agent › Langues & ton: only « Darija » + « Arabizi » ticked ⇒ the agent always answers in Algerian;
  - « Autonomie de l'IA » % on each agent, and the agent learns from the team's replies (suggestion to approve in Connaissances).

## 2. Paramètres super admin (web only — the mobile app has no super admin)
Pages (menu of the super admin): Tableau de bord · Espaces de travail · Utilisateurs · Modération · Signalements · Support ·
Plans · Abonnements & factures · Crédits & promos · Fournisseurs IA · Préréglages d'agents · Contenu (CMS) · Journal d'audit ·
Tâches & santé · **Paramètres plateforme** · Équipe plateforme.
- **Paramètres plateforme** (`/admin/settings`): every platform setting with its history (each change needs a reason, older
  versions are kept), the mobile app versions (minimum / recommended / latest + store link), and feature flags.
- Fournisseurs IA: which AI models answer, the fallback model, the switch on / off per provider.
- Modération: products checked before the AI may show them (the « drogues » refusal sentence follows the screen language).
Show, do not change anything in the meeting.

## 3. Présentation intégration · 5. Intégration des API livraison et paiement
| Integration | State today | What she must provide |
|---|---|---|
| Facebook / Instagram (Meta) | Live. Several pages at once fixed 25/11. | — |
| **ZR Express** (new platform API) | Connection ✔, prices ✔ (fixed 25/11, 0 DA wilayas treated as « not served »), parcel created → tracking → cancel ✔ (CMD-1019, 23/11), label not tested (needs one real parcel — **owner**). | Her ZR API key + tenant id (Transporteurs › Ajouter) |
| **Yalidine** | Built (adapter), not tested: no account. | Her Yalidine API ID + token |
| EcoTrack | Built (adapter), not tested. | Her EcoTrack token |
| **Chargily Pay** (CIB / Edahabia) | Works in TEST mode (subscriptions, credit packs). | Her company's verified Chargily merchant account + API key, sent privately to the owner (asked 25/11) |
| Google Sheets | Live (orders to a sheet); H-07 has one. | Her Google account at connection time |
| Clés API · Webhooks | Settings › Intégrations (her own systems). | — |
Her two shops have no courier and no Sheets connected yet.
ZR only collects parcels in « Prêt à expédier » (ReadyToDispatch): since 29/11 every parcel is moved there right after its creation (and again after its label is printed when ZR asked for the label first) — to see on the first real parcel.

## 4. « Recommendation ne fonctionne pas comme prévu »
What we found on the server (29/11):
- **Boutique de Test** (where she chats): **0 rule** → the agent has nothing to suggest.
- **Boutique de Lalla**: 1 rule (T-shirt coton Bio → Veste de Pluie), and that jacket is at stock -12 → never suggested.
- Why « Générer » found nothing: it uses (a) products bought together in ≥ 2 orders, (b) a product 10 %–100 % pricier in the
  **same category**, (c) ≥ 2 **keywords** in common. Her categories hold one product each and no product has keywords.
- Since 29/11 the screen says exactly that when « Générer » finds nothing.
How it works for the customer: the agent suggests **at most one** complementary product per conversation, **after** the
customer chose a product, never an out-of-stock one, only from active rules.
**Demo** (prepare in H-07): Recommandations › Vente croisée › « + Règle manuelle »: « T-Shirt Noir Classique » (stock 6) →
« Recette Sac en cuir » (stock 18), type « Vente croisée », score 80, raison « Complète la tenue ». Then on Messenger: choose the T-shirt → the agent proposes the second
product once. Then show « Générer » and the explanation.
To make it work in her shop: keywords + categories on her products, or manual rules.

## 6. Avancement version mobile + remarques design
- The v2 mobile app (Flutter, Android + iOS, merchant features, super admin stays web) is fully specified and its Figma
  « Mobile V2 » is ready (258 screens). **Development has not started**: it comes after the web (phase P3). The old V1 app
  still exists but works with the old system.
- Dates: **owner** — do not give one.
- Design remarks: write each one with the Figma screen name + the remark; we send them to the owner.

## Other points she raised
- **Accès aux logs système et à la base de données (lecture)**: decision of the **owner**. Say only that it is being
  studied; do not refuse or accept in the meeting.
- Facebook page: she will retest and send a screenshot (multi-page connection fixed 25/11).
- Chargily: she passed the account request to her company; the key goes privately to the owner.

## After the meeting
Send the direction, the same day: the list of her points with our answer, what she asked for, every promise requested
(we promised nothing marked **owner**), and her design remarks.
