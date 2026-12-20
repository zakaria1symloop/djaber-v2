# Djaber — all points in one place

20/12/2026 · online version: 59be2da (16/12) · `main` now equals the online version (Mehdi's PR #1 merged 20/12)

**Sources**
- Houssem's list of 17/12 evening (`2026-12-17-DJABER-LISTE-COMPLETE (1).zip`): his retest of Lella's Excel file.
- Code check of 20/12 on the online version (what the code really does, file by file).
- Meeting of 16/12 with Mr Djaber and Ms Lella Seba (`2026-12-16-TRANSCRIPTION-REUNION-DJABER (1).md`).
- Cahier des charges (37 pages, 09/12/2025) and the Phase 2 invoice.

**Warning on the meeting:** the transcription is automatic and rough. Where the PV and the transcription differ, **the PV wins**.

**Corrected on 20/12 after a line-by-line check against PV-DJABER-01 and PV-DJABER-03** (every changed point is marked « corrected 20/12 »):
- 3.3 was wrong: the companies inside EcoTrack must be shown to the **customer**, not to the merchant (PV-03 D8).
- 3.1: if the customer names no company, **the merchant chooses** (not « the shop's default »); the choice is an information on the order and does not change the courier the order is sent to (PV-03 D6, D9).
- 3.4: the PV asks only to **calculate and show the difference**; « two tables » and « an expense in the profit » come from the transcription only (PV-03 D10).
- 3.6: three links, not one: Djaber's Facebook page, the Djaber Android app, the Djaber iOS app (PV-03 D12).
- 3.7: the list also covers the customers who rated the Facebook page, with their account, through Meta's API if possible; the ads target **these customers** (PV-03 D13).
- 3.8 is not in PV-03 (Excel row 111 and the transcription only).
- 1.1: « option off = say the product is finished » is not in the PV (transcription only).
- 1.3: the PV reference is PV-01 R4 and R5 (it said R5 only).
- **Added 1.12:** PV-03 D2 (orderable products missing from the AI's list and suggestions) was not in this file.
- The PV status of each new request is now written (« à l'étude » or « hors périmètre, à arbitrer par le fondateur »).

**Summary**

| Section | Content | Points |
|---|---|---|
| 1 | Bugs to fix (11 confirmed in the code, 1 to verify) | 12 |
| 2 | Already works: nothing to change | 11 |
| 3 | New requests, as explained in the meeting | 8 |
| 4 | Still to decide | 6 |
| 5 | What we owe the client | 6 |
| 6 | Waiting for the client | 4 |
| 7 | Not tested yet | 5 |
| 8 | Errors in Houssem's list | 3 |

---

## 1. Bugs to fix (12)

### 1.1 Out-of-stock delay sentence — row 45, PV-03 D1
- **Seen 17/12:** the recap ends with « جزء من الطلبية يمكن يتعطل شوية في التوصيل ».
- **In the code:** the server adds this sentence on purpose to the recap and to the confirmation, in 5 languages. The AI does not write it. (`ai/tools/order-confirmation-text.ts`, `ai/msa.ts`)
- **PV-03 D1** (corrected 20/12): remove this message everywhere, including the recap and the confirmation. The AI treats this product like the others; the rest of the reply does not change. Status in the PV: « à l'étude ».
- Transcription only, not in the PV: option off = say the product is finished.
- **To do:** remove the sentence from the recap and the confirmation, in every language.

### 1.2 Excel import refuses orders delivered to an office — row 80, PV-03 D3
- **Seen 17/12:** an exported office order, imported back, gives « Invalid Address ».
- **In the code:**
  - the import has no delivery-type column;
  - it refuses any address under 10 characters;
  - it always creates a home order with the home fee.
- **To do:** recognise an office row (a column, or the word « bureau / office / stop desk »), create it as an office order with the office fee, and require no address.
- **Open:** see 4.2.

### 1.3 « Commandes non finalisées »: old product and wrong reason — row 88, PV-01 R4 and R5 (corrected 20/12)
- **Seen 17/12:** the row says « Out of stock » and lists a product asked 8 days earlier.
- **In the code:** one conversation keeps one row forever. Old out-of-stock products stay on it, and one of them turns the whole row into « Out of stock ». (`messaging/unfinished-order.service.ts`, `unfinished-order.rules.ts`)
- **To do:** one row per request, with only its own products and its own reason.
- **Open:** see 4.3.

### 1.4 Invented product in the AI's list — rows 55 / 93
- **Seen 17/12:** a line « Recette Satin : لا » (no such product, no price).
- **In the code:** nothing checks that each product the AI lists exists in the catalogue with a real price.
- **To do:** add that check, or have the server write the list itself.

### 1.5 Photos of an out-of-stock product — row 94
- **Seen 17/12:** the AI sends 4 photos, then says « غير متوفر ».
- **In the code:** photos are sent whatever the stock, and they can reach Messenger before the text.
- **To do:** no photos for a product that cannot be ordered; text first, photos after.

### 1.6 Manual stock removal ignores reserved units — row 95
- **Seen 17/12:** « Out 1 » accepted on a unit reserved by an open order.
- **In the code:** the check looks only at the stock on hand, not at what open orders reserve. (`catalog/stock.service.ts`)
- **Open:** see 4.5.

### 1.7 Dates without the year in « Où est ma commande » — row 100
- **In the code:** the reply listing several open orders writes dd/mm on purpose. Product names in a single-order reply are written by the AI with no check, so a misspelling can pass.
- **To do:** add the year; check product names against the order.

### 1.8 « 1 sélectionné » after reload — row 87
- Fixed for the product filter. The **client** filter still shows « 1 sélectionné » instead of the name.

### 1.9 List that stops without a hint — row 85
- Fixed for products (hint present since 10/12). The **supplier** list stops at 100 with no hint.

### 1.10 Agent screen does not explain « one page = one agent » — rows 61 / 69, PV-02 §6
- **In the code:** the rule is enforced, and the screen says « Une page ne peut avoir qu'un seul agent ». Nothing links pages to categories.
- **To do:** add the sentence: the agent's categories and products are what it sells on its pages; to sell several categories on one page, give them all to that page's agent.

### 1.11 Super admin › Modération › « Rejetés » — small defects
- The reason shows only in the side panel, not in the row.
- The tab count covers only the last 7 days.
- A forbidden-category refusal shows the « mot interdit » sentence.
- The label « IA : » is wrong: no AI is involved.

### 1.12 Orderable products missing from the AI's list and suggestions — row 55, PV-03 D2 (added 20/12)
- **PV-03 D2:** the AI does not propose some products that can be ordered, in the product list and in its suggestions (related product / higher version): (a) stock at 0 or fully reserved while « Accepter les commandes en rupture de stock » is on for the product; (b) digital products; (c) products whose stock has just been refilled. The AI must propose them like the others. Status in the PV: anomaly to fix, then retest by the client.
- **In the code:** not confirmed yet. The product search of the online version takes the option into account (`ai/catalogue.service.ts`); the three cases are being run in the workflow test of 20/12, which will say whether it is still there.
- Different from 1.4: there the AI **adds** a product that does not exist; here it **leaves out** a product that exists.

---

## 2. Already works: nothing to change (11)

| Point | What the code does | Why the client may not see it |
|---|---|---|
| Row 104, page each order came from | « FB · page » in SOURCE, « Page » filter, « Channel » column in the export | Shown only with 2 or more pages connected; on a narrow screen the label moves under the customer's name |
| Row 97, admin buys a pack | Owner only since 13/12; an admin can only read billing | — |
| Row 71, product back to review | A product is checked once, at creation, since 13/12 | A product never validated, or refused, still waits |
| Row 85, product picker | Hint « tapez un nom ou un SKU » since 10/12 | — |
| Row 87, product filter | The name comes back after reload | — |
| Super Admin row 2, « Rejetés » tab | Exists, with the reason in the side panel | See 1.11 |
| Row 110, « Expédiée » after confirming | Written rule: « shipped = parcel created at a courier ». With automatic send on, confirming creates the parcel | The client did not know automatic send was on. See 4.1 |
| Row 37, orders that cannot be changed | Delivered, cancelled, returned = locked; items locked once a parcel is sent; address locked once a parcel exists | The message for locked items can read oddly |
| EcoTrack accounts | One account per EcoTrack company, each with its own display name | See 3.3 for what the client wants on top |
| Online payment | Chargily payment link exists | Waiting for Djaber's merchant account (section 6) |
| Row 86, recommendations | Generate, history, related product in chat, pack at the recap | Not retested on 17/12 (section 7) |

---

## 3. New requests, as explained in the meeting (8)

Not in the cahier des charges as far as checked. Price and planning: for the direction.

### 3.1 Delivery company chosen by the customer — PV-03 D6, D9 (corrected 20/12)
- **PV-03 D6:**
  - the AI asks the customer which delivery company he wants; if he does not say, the AI does not insist and **the merchant chooses**;
  - at the confirmation call, the shop's admin can record the company chosen by the customer on the order, or change it;
  - this choice is an **information on the order**: it does not change the courier the order is sent to.
- **PV-03 D9:**
  - office delivery (stop desk): the AI asks which company;
  - home delivery: the AI proposes no company and the customer does not choose; the platform takes the cheapest company by default.
- **Status in the PV:** outside the current scope, to be decided by the founder.
- **Today:** the company is chosen only when the parcel is sent.

### 3.2 Courier name shown to the customer — PV-03 D7
- **PV-03 D7:** each delivery solution must have a name shown to the customer, the one he knows (example: a Guepex account shown as « Yalidine »). Status in the PV: « à l'étude »; our answer in the PV: exists in part (tracking page and label).
- **Today:** used on the tracking page, the label, notifications. The AI's replies and the « shipped » message use the company's own name.
- **Size:** small.

### 3.3 EcoTrack companies shown to the customer under their own names — PV-03 D8 (corrected 20/12)
- **PV-03 D8:** EcoTrack groups many delivery companies, and the **customer** may know the company he wants without knowing that it goes through EcoTrack. All the delivery companies included in EcoTrack must therefore be shown **to the customer** (Noest, Anderson…), not « EcoTrack ». Linked to D6 and D7. Status in the PV: « à l'étude ».
- **Today:** the merchant adds an « EcoTrack » account and types a display name; the customer sees that display name on the tracking page and the label. Nowhere is the customer shown a list of the EcoTrack companies.
- Earlier version of this point said « the merchant never sees EcoTrack »: that was wrong.

### 3.4 Delivery fee difference — PV-03 D10 (corrected 20/12)
- **PV-03 D10:** some merchants charge the customer less than the courier's real price (example: delivery 500 DA charged 400 DA) and pay the difference themselves. The platform must **calculate this difference** so the merchant knows how much he loses. Status in the PV: « à l'étude »; our answer in the PV: exists in part, the difference is not shown.
- Transcription only, not in the PV: two price tables per company, and the difference counted as an expense in the profit.
- **Today:** Statistics › Livraison shows both totals, not the difference.
- **Size:** the difference alone is small; counting it in the profit is more.

### 3.5 Value of losses and breakage — PV-03 D11
- **Today:** a stock movement has a quantity and a reason, no money value.
- **Meeting 16/12:** asked; the answer was left for later. See 4.6.

### 3.6 Review links after 4–5 stars — PV-03 D12 (corrected 20/12)
- **PV-03 D12:** when a customer rates his order 4 or 5 stars, the thank-you message also invites him to leave a review on **Djaber's Facebook page**, on the **Djaber Android app** (Google Play) and on the **Djaber iOS app** (App Store), with a link to each. Status in the PV: « à l'étude ».
- **Today:** only « Merci pour votre avis ! ». No setting for the links.

### 3.7 Excel of satisfied customers for ads — PV-03 D13 (corrected 20/12)
- **PV-03 D13:** the list of satisfied customers (those who rated their order, and those who rated Djaber's Facebook page), with their account, through Meta's API if possible, downloadable as an Excel file usable for ad campaigns targeting **these customers**. Status in the PV: outside the current scope, to be decided by the founder.
- **Today:** the customers export has no rating column or filter. Nothing reads the ratings of a Facebook page.

### 3.8 Reviews on the product page, with filters — row 111
- **Not in PV-03** (corrected 20/12): this comes from row 111 of the Excel file and from the transcription only.
- **Meeting 16/12 (transcription):** an order's rating applies to every product of that order and shows on the product. A filter from best to worst, to call unhappy customers.
- **Today:** the rating is stored per order and shown only on the order page.

---

## 4. Still to decide (6)

| # | Point | Question | Proposal |
|---|---|---|---|
| 4.1 | « Expédiée » (row 110) | Keep « Expédiée » when the parcel is created, or only when the courier picks it up? In the meeting « expédiée » was described as « packed and ready to leave ». | Keep the rule; tell the client automatic send was on |
| 4.2 | Import of office orders (row 80) | Is Lella importing our export or her own file? Which column says « bureau »? Why did CMD-1049 export « Office » with no office name? | Ask her for one example row |
| 4.3 | Unfinished orders (row 88) | What counts as a new request? | A new row after 6 hours of silence, or after a recap for other products |
| 4.4 | Pack at the recap (G6) | Once per order or once per conversation? Today it can come back every 2 hours. In the meeting: not again once the second product is ordered. | Once per order |
| 4.5 | Stock removal on reserved units (row 95) | Refuse, or warn with « Forcer »? | Warn with « Forcer » |
| 4.6 | Losses and breakage (3.5) | Value at purchase price or selling price? Shown where? | Purchase price, in Movements and in the profit |

Also for the direction:
- **AI reply time (rows 4 / 27):** the agent's « 3 s » setting is a wait before replying, not a target. With it on, a reply cannot come under 3 s. Measured: 6.4 s on 14/12. Lower the setting to 1 s, or explain the commitment?
- **AI moderation (PV-01 D1, PV-03 D16):** there is no AI in it today, only word lists and forbidden categories. In the contract or outside?

---

## 5. What we owe the client (6)

| # | What | Status |
|---|---|---|
| 5.1 | Meet on **Monday 21/12** to present the super admin (she said she is free 8–10) | Not booked as far as found |
| 5.2 | Access to the code, the database and the logs | She says she sent her file and got no answer |
| 5.3 | Written explanation: integrations (API keys, webhooks, Google Sheets), recommendations, alternatives, super admin parts — PV-03 D15 | Not written |
| 5.4 | Answers to PV-01 D10 and D11 | PV-02 answered both; check she received it, or send it again |
| 5.5 | Guides and 6 h training (3 × 2 h) — PV-01 D11 | Guides written 09/12, not delivered; training not scheduled |
| 5.6 | Mobile app calendar — PV-01 D6 | Phase 2, not started. Meeting 16/12: after this version is finished |

---

## 6. Waiting for the client (4)

| Point | What we need |
|---|---|
| Online payment (PV-01 D10) | Djaber's verified Chargily merchant account, requested 25/11 |
| Orders CMD-1004 and CMD-1017 cannot be changed (PV-03 Q1) | What she wanted to change, the message, a screenshot |
| Agent screen (PV-03 Q2, row 61) | Her answer after the explanation |
| Domain name (PV-03 Q3) | Has it been obtained? |

---

## 7. Not tested yet (5)

| Row | Point | Why |
|---|---|---|
| 4 / 27 | AI reply time | Not run on 17/12 |
| 86 | Recommendations | Time ran out |
| Super Admin 2 | Refused products tab | Time ran out |
| 108 | Courier error « ProductName cannot contains / » | Needs a real courier send |
| 106 | CMD-1006 could not be confirmed | In her workspace; covered by row 95 |

---

## 8. Errors in Houssem's list (3)

1. **B9 / row 97** is listed « to decide ». It is decided and online since 13/12: only the owner buys.
2. **Row 110 (A4)** is listed as a rule to decide with a possible defect. The code follows the written rule; only the client's question is open (4.1).
3. **Rows 85 and 87** are listed as remarks on products. Both are fixed for products; what is left is the supplier list and the client filter (1.8, 1.9).
