# Houssem — couriers test guide: Yalidine (and ZR Express) — 29/11/2026

Written by Mehdi after the courier work of 29/11 (`COURIERS-ZR-YALIDINE-2026-11-29.md`). Live site, your shop
« test's shop H-07 » only.

## What changed (for you to know what to look at)
- **Yalidine** (commit e7e02aa, checked against Yalidine's official API docs): every status of their docs is now read
  (« En transit », « Prêt pour livreur », « Retour vers vendeur »…); a **failed delivery shows Yalidine's own reason**
  (« Client ne répond pas », « Commune erronée », « Annulé par le client »…) instead of only « Echèc livraison »; a parcel
  « Bureau » with no street is accepted (Yalidine requires an address).
- **ZR Express** (commit 5c7d072): a parcel is moved to « Prêt à expédier » at ZR right after its creation (before, every
  parcel waited at ZR in « Commande reçue » and was never collected); ZR statuses written as codes are read.

## Rules — read first
1. `git pull` first. Live site only, shop H-07 only. Never Boutique de Lalla, never a real customer.
2. **Part A can be done now.** **Part B needs the owner's OK** — saving a Yalidine account, « Tester » and every parcel
   call Yalidine for real. No real parcel without the owner's OK (it may really be collected and charged).
3. **The Yalidine API ID and token come from the owner, given to you privately.** Type them only in the form. Never in a
   chat, a message, a file, a commit or a screenshot (hide the field before any screenshot).
4. Part B starts only after the direction has deployed e7e02aa — ask before you start.
5. First line of every Claude Code answer: `QA-STATUS | <id> | OK / BUG / BLOCKED | what you saw | proof: time + order number or screenshot`.
   No OK without proof. New bugs numbered after the last UX number of your log, with the exact text shown on screen.
6. A test parcel is cancelled in Djaber while it is still « En préparation » (YB-10), the same day.

## Part A — Yalidine without an account (no call to Yalidine) — now, ≈ 15 min

**Do not click « Enregistrer » nor « Tester » in Part A**: both call Yalidine.

| Id | Test | Expected |
|---|---|---|
| YA-1 | Livraison › Transporteurs. | A Yalidine card « Non configuré », meta « ID + TOKEN », button « + Ajouter Yalidine ». |
| YA-2 | « + Ajouter Yalidine ». | Fields « ID API * », « Jeton API * », « Nom affiché », « Expéditeur (nom) », « Téléphone expéditeur », « Wilaya de départ », « Adresse de ramassage ». The token says « Chiffré AES-256-GCM · jamais réaffiché ». No ZR « plateforme » choice. |
| YA-3 | Leave everything empty, look at the form (do not save). | The required fields are marked; nothing is created, no card changes. |
| YA-4 | Type « abc » in « ID API », then close the dialog. | Djaber asks before losing the typed text; staying keeps it, leaving empties it. |
| YA-5 | Switch the app to Arabic, then English; open the dialog again. | Every label translated, right-to-left in Arabic, no technical key (`couriers.…`) on screen. |

## Part B — Yalidine with an account — **after the owner's OK and the deploy of e7e02aa**

### B1 — connection, stop-desks, prices (no parcel) ≈ 20 min
| Id | Test | Expected |
|---|---|---|
| YB-1 | « + Ajouter Yalidine » with the owner's ID + a **wrong** token, sender filled (name, phone, Wilaya de départ, address) → Enregistrer → « Tester ». | « Yalidine ajouté », then the test « Refusé » with « vérifiez id + token » — no code, no « HTTP 401 » (fixed 29/11). |
| YB-2 | Edit the card, type the **right** token → Enregistrer → « Tester ». | « OK · … ms · 58 wilayas servies » (or the number Yalidine serves); the card « Connecté ». |
| YB-3 | Open a confirmed order of Alger, delivery « Bureau », courier Yalidine. | The « Bureau (Yalidine · …) » list shows Yalidine centers of Alger (names like « Centre de … », with their commune). |
| YB-4 | Tarifs & transporteurs › « Copier depuis un transporteur » → Yalidine. | A preview DOMICILE / BUREAU per wilaya (prices from your Yalidine account, « à partir de »); wilayas without a price listed as such. Then **Annuler**. |

### B2 — one real parcel (home) ≈ 20 min — **only with the owner's OK for a real parcel**
| Id | Test | Expected |
|---|---|---|
| YB-5 | A confirmed order (real wilaya + commune + street, your phone), « Créer le colis » with Yalidine, delivery Domicile. | « #CMD-… envoyée · suivi yal-… ». The parcel shows « En préparation ». Note the tracking number. |
| YB-6 | Yalidine portal: find that tracking. | Same customer name, phone, commune, wilaya, amount (COD = what the customer pays, delivery included), « livraison gratuite » for the customer side (the price already includes it), content = the order's products. |
| YB-7 | In Djaber: parcel menu › « Imprimer le bordereau ». | Yalidine's own bordereau (PDF with their QR code). If Djaber shows « (étiquette Djaber utilisée) », write it down (BUG, with the tracking). |
| YB-8 | « Actualiser le suivi », then « Voir le suivi (événements) ». | The status of the Yalidine portal; « Dernière synchro … ». |
| YB-9 | Only if Yalidine refuses a parcel: read the message. | A sentence that names the field (« Le transporteur a refusé le colis : commune non valide. ») + « Corriger et renvoyer »; the order stays « Confirmée », nothing created at Yalidine. |
| YB-10 | Parcel menu › « Annuler l'expédition » › « Annuler le colis » (still « En préparation »). | « Colis de #… annulé »; on the portal the parcel is deleted. After a pickup the cancellation is refused with a readable sentence. |

### B3 — stop-desk parcel ≈ 10 min — **owner's OK**
| Id | Test | Expected |
|---|---|---|
| YB-11 | A confirmed order « Bureau », a Yalidine center chosen, **street left empty** → « Créer le colis ». | Created (no refusal for the empty address); on the portal: stop-desk, the chosen center. Then cancel it as YB-10. |

### B4 — over the next days (only if a parcel was really shipped with the owner's OK)
| Id | Test | Expected |
|---|---|---|
| YB-12 | Follow the parcel: Ramassé → transit → Sorti en livraison → Livré. | Djaber follows within 2 h (or at once with « Actualiser le suivi »); « Livrée ✓ · COD encaissé … » at the end. |
| YB-13 | If a delivery attempt fails. | « tentative n/3 » and **Yalidine's reason** as the event text (« Client ne répond pas », « Commune erronée »…), not only « Echèc livraison ». |

## Part C — ZR Express (account already connected in H-07) — **after the owner's OK for a real parcel**
| Id | Test | Expected |
|---|---|---|
| ZR-1 | Transporteurs › ZR Express › « Tester ». | « OK ». (no parcel — can be done now) |
| ZR-2 | A confirmed order (real wilaya + commune) → « Créer le colis » with ZR Express. | « envoyée · suivi … »; first status « Prêt à expédier » (if « Commande reçue »: wait 1 min, « Actualiser le suivi »). |
| ZR-3 | ZR portal: the same parcel. | « Prêt à expédier ». If it stays « Commande reçue », screenshot the reason ZR shows. |
| ZR-4 | « Imprimer le bordereau ». | ZR's own label, not Djaber's (never tested on a real parcel). |
| ZR-5 | « Annuler l'expédition » › « Annuler le colis ». | Deleted at ZR; if ZR refuses, delete it on the portal and write it down. |

## What to send back
The QA-STATUS lines of each id, the tracking numbers created, and every BUG with: time, order number, tracking, the exact
sentence on screen and a screenshot (credentials hidden). Then tell the direction.
