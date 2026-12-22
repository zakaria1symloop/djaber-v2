# Figma text fixes — machine-applicable list (2026-10-11)

Scope: Figma file `3SieH2XU0UvTnTNRl991LO`, pages **"Web V2"** (id `898:24126`) and **"Mobile V2"**. Every "old text" below was read from the real frame text on 2026-10-11 (text layers, trimmed, `/` = line break inside one layer) and is an exact substring; "frame" is a prefix of the frame name (enough to find it on the page). Apply "new text" verbatim. The specs win over the Figma for every value (D65); the Figma keeps wording and layout.

Legend for codes: canonical codes are in `docs/specs/11-error-catalogue.md`; aliases only in 11 §13.

| page | frame name (prefix) | old text (exact substring) | new text |
|---|---|---|---|
| Web V2 | REF — Deep-link map | `order.created` | `order.ai_created` |
| Web V2 | REF — Deep-link map | `order.needs_call` | `order.callback_due` |
| Web V2 | REF — Deep-link map | `conversation.needs_human` | `conversation.handoff` |
| Web V2 | REF — Deep-link map | `credits.80 / credits.100` | `credits.80 / credits.exhausted` |
| Web V2 | REF — Deep-link map | `plan.expiring / plan.expired` | `subscription.expiring / subscription.expired` |
| Web V2 | REF — Deep-link map | `page.needs_reconnect` | `channel.needs_reconnect` |
| Web V2 | REF — Deep-link map | `page.approved` | `channel.approved` |
| Web V2 | REF — Deep-link map | `ai.provider_error` | `ai.error` |
| Web V2 | REF — Deep-link map | `member.joined / invitation.accepted` | `member.invited / member.joined` |
| Web V2 | REF — Deep-link map | `product.rejected / changes_requested` | `product.rejected / product.changes_requested` |
| Web V2 | REF — Entity & navigation map | `Propriétaire unique, non retirable. Au-delà du plan ⇒ lecture seule.` | `Propriétaire unique, non retirable par un tiers ; transfert possible vers un admin (mot de passe + 2FA). Au-delà du plan ⇒ lecture seule.` |
| Web V2 | ANA-01b — Home & Notifications | `order.created` | `order.ai_created` |
| Web V2 | ANA-01b — Home & Notifications | `order.needs_call` | `order.callback_due` |
| Web V2 | ANA-01b — Home & Notifications | `conversation.needs_human` | `conversation.handoff` |
| Web V2 | ANA-01b — Home & Notifications | `credits.100` | `credits.exhausted` |
| Web V2 | ANA-01b — Home & Notifications | `plan.expiring` | `subscription.expiring` |
| Web V2 | ANA-01b — Home & Notifications | `plan.expired` | `subscription.expired` |
| Web V2 | ANA-01b — Home & Notifications | `page.needs_reconnect` | `channel.needs_reconnect` |
| Web V2 | ANA-01b — Home & Notifications | `page.approved` | `channel.approved` |
| Web V2 | ANA-01b — Home & Notifications | `ai.provider_error` | `ai.error` |
| Web V2 | ANA-01b — Home & Notifications | `invitation.accepted` | `member.joined` |
| Web V2 | DLV-08 — Delivery — overview | `Suivi actualisé toutes les 30 min par transporteur (ou « Actualiser »).` | `Suivi actualisé toutes les 2 h pendant 3 jours après l'envoi, puis toutes les 12 h ; sans mouvement 30 j ⇒ « stale » (ou « Actualiser », 1 / 5 min).` |
| Web V2 | DLV-08 — Delivery — overview | `COURIER_UNAVAILABLE.` | `COURIER_UNAVAILABLE (notification shipment.failed · reason courier_unavailable).` |
| Web V2 | ORD-05 v2 — Orders — list (dense rows | `commande non confirmée (ORDER_NOT_CONFIRMED)` | `commande non confirmée (DELIVERY_ORDER_NOT_CONFIRMED)` |
| Web V2 | ORD-05 v2 — Orders — list — AR | `commande non confirmée (ORDER_NOT_CONFIRMED)` | `commande non confirmée (DELIVERY_ORDER_NOT_CONFIRMED)` |
| Web V2 | CAT-09 — Product page — full | `formats JPG/PNG/WEBP ≤ 8 Mo` | `formats JPG/PNG/WEBP ≤ 5 Mo · 10 images max · min 600 px` |
| Web V2 | GDS-07 — Purchases — list + receive dialog | `(PURCHASE_OVER_RECEIPT_WARNING)` | `(PURCHASE_OVER_RECEIVE · coût moyen pondéré recalculé)` |
| Web V2 | GDS-09 — Cash register | `pas de modification (CASH_ENTRY_LOCKED)` | `pas de modification (CAISSE_EDIT_AUTOMATIC)` |
| Web V2 | GDS-09 — Cash register | `(CashEntry.type)` | `(CashTransaction.category)` |
| Web V2 | GDS-09 — Cash register | `(CashEntry.method)` | `(CashTransaction.method)` |
| Web V2 | GDS-10 — Recommendations | `(RecommendationJob · 142 produits analysés sur 142)` | `(Job kind=recommendations · 142 produits analysés sur 142)` |
| Web V2 | GDS-10 — Recommendations | `(Workspace.targetMargin)` | `(Workspace.targetMarginPct, défaut 35 %)` |
| Web V2 | GDS-10 — Recommendations | `(Product.lowStockThreshold)` | `(Product.minStock)` |
| Web V2 | AGT-01 — Agents — list | `Passez à Business pour des agents illimités.` | `Passez à Pro pour 5 agents.` |
| Web V2 | AGT-02 — Agent wizard — step 2 knowledge | `Extraire depuis ma page Facebook (5 crédits)` | `Extraire depuis ma page Facebook (gratuit · 3 par jour)` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `1 · COMPORTEMENT` | `1 · IDENTITÉ` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `2 · PRÉSENTATION` | `2 · CONNAISSANCES` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `3 · MODÈLE IA` | `3 · COMPORTEMENT` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `4 · PAGES` | `4 · CANAUX` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `5 · PRODUITS` | `5 · TEST & ACTIVATION` |
| Web V2 | AGT-02 — Agent wizard — step 4 channels | `gpt-4o-mini · température 0,5 · 1 400 tokens` | `Modèle attribué par la plateforme (lecture seule) · réglages du préréglage` |
| Web V2 | AGT-02 — Agent wizard — step 5 test & activate | `limite d'agents du plan (PLAN_AGENT_LIMIT)` | `limite d'agents du plan (PLAN_LIMIT · agents ; les brouillons ne comptent pas)` |
| Web V2 | AGT-07 — Agent playground | `gpt-4o-mini · temp 0,6 · 1 200 tokens max` | `Modèle attribué par la plateforme · réglages du préréglage` |
| Web V2 | CHN-06 — Channels — list | `passez au plan Business pour en connecter davantage` | `passez au plan Pro pour en connecter davantage` |
| Web V2 | ANA-02 — Analytics — overview tab | `ANALYTICS_RANGE_TOO_LARGE → limite 365 j` | `REPORT_RANGE_TOO_LONG → limite 732 j` |
| Web V2 | ANA-03 — Reports — hub | `EXPORTS RÉCENTS (ReportJob)` | `EXPORTS RÉCENTS (Job kind=export)` |
| Web V2 | BIL-01 — Settings — Plan & billing | `Passer à Business` | `Passer à Pro` |
| Web V2 | BIL-01 — Settings — Plan & billing | `12 900` | `4 900` |
| Web V2 | BIL-04 / BIL-03 — Credits page | `Historique (CreditTransaction)` | `Historique (CreditLedger)` |
| Web V2 | BIL-04 / BIL-03 — Credits page | `Confirmation du paiement auprès de SATIM…` | `Confirmation du paiement auprès de Chargily (CIB / Edahabia)…` |
| Web V2 | SET — Settings — Quick replies · System messages | `Messages système envoyés aux clients` | `Messages système envoyés aux clients (4 textes modifiables : transmission, hors horaires, rupture de stock, accueil)` |
| Web V2 | SET — Settings — Quick replies · System messages | `INDISPONIBLE (CRÉDITS / QUOTA)` | `TEXTE FIXE · INDISPONIBLE (CRÉDITS / QUOTA) — non modifiable` |
| Web V2 | SET — Settings — Quick replies · System messages | `QUAND : VIDÉO, FICHIER, STICKER ; VOCAL SI TRANSCRIPTION DÉSACTIVÉE` | `TEXTE FIXE · MÉDIA NON PRIS EN CHARGE — non modifiable` |
| Web V2 | SET — Settings — Quick replies · System messages | `VOCAL NON COMPRIS` | `TEXTE FIXE · VOCAL NON COMPRIS — non modifiable` |
| Web V2 | SET — Settings — Quick replies · System messages | *(add three cards after the handoff card)* | `HORS HORAIRES — Notre équipe est absente pour le moment, je prends votre commande en attendant et nous vous rappelons dès l'ouverture.` / `RUPTURE DE STOCK — Désolé, {product} est en rupture de stock pour le moment.` / `ACCUEIL — Bonjour 👋 Bienvenue chez {shop} ! Comment puis-je vous aider ?` |
| Web V2 | SET — Settings — Members & invitations | `jusqu'à un passage au plan Business` | `jusqu'à un passage au plan Pro` |
| Web V2 | SET — Settings — Integrations | `order.created · #CMD-1042` | `order.created · #CMD-1042 (événement webhook ; notification = order.ai_created)` |
| Web V2 | AUTH — States catalogue | `Code invalide (TWO_FA_CODE_INVALID)` | `Code invalide (AUTH_2FA_INVALID)` |
| Web V2 | AUTH — States catalogue | `(toujours, 30 min de validité)` | `(toujours, 60 min de validité)` |
| Web V2 | SET — Settings — Profile · Workspace · Security | `PNG/JPG · 1 Mo · utilisé sur PDF et étiquettes` | `PNG/JPG · 5 Mo · utilisé sur PDF et étiquettes` |
| Web V2 | DLG — Settings & billing | `PNG / JPG ≤ 2 Mo · carré recommandé` | `PNG / JPG / WEBP · 5 Mo max · carré recommandé` |
| Web V2 | GLOBAL — Plan expired — free limits applied | `passez au plan Business pour en connecter davantage` | `passez au plan Pro pour en connecter davantage` |
| Web V2 | MECH — Agents filters + row menu | `désactivé à la limite (PLAN_AGENT_LIMIT)` | `désactivé à la limite (PLAN_LIMIT · agents)` |
| Web V2 | MECH — Agents filters + row menu | `IA stoppée · CHANNEL_DISCONNECT_CONFIRM` | `IA stoppée (dialogue « Déconnecter la page », pas de code)` |
| Web V2 | MECH — Agents filters + row menu | `Agent.providerModelId → AiProviderModel (admin)` | `Agent.modelId → AiModel (attribué par la plateforme, lecture seule)` |
| Web V2 | MECH — Agents filters + row menu | `import depuis posts (IA) · coûte des crédits` | `import depuis posts (IA) · gratuit · 3 par jour` |
| Web V2 | MECH — Delivery filters + row menu | `COURIER_VALIDATION · COURIER_AUTH · COURIER_UNAVAILABLE` | `COURIER_VALIDATION · COURIER_CREDENTIALS_INVALID · COURIER_UNAVAILABLE` |
| Web V2 | MECH — Delivery filters + row menu | `ORDER_NOT_SHIPPABLE · déjà expédiée (ignorée)` | `DELIVERY_ORDER_ALREADY_SENT · déjà expédiée (ignorée)` |
| Web V2 | MECH — Delivery filters + row menu | `Shipment.status (not_sent · created · picked_up · in_transit · delivered · returned · failed)` | `Shipment.status (pending · sent · picked_up · in_transit · out_for_delivery · delivered · failed · returned · cancelled · stale)` |
| Web V2 | ADM-02 — Platform admin — workspaces | `• Mode : lecture seule (défaut) · écriture (confirmation + e-mail au propriétaire)` | `• Mode : lecture seule uniquement (aucun mode écriture en v2)` |
| Web V2 | ADM-02 — Platform admin — workspaces | `• Interdit : paiement, suppression d'espace, modification des membres (ADMIN_IMPERSONATION_FORBIDDEN_ACTION)` | `• Interdit : toute action autre que la lecture (ADMIN_IMPERSONATION_FORBIDDEN_ACTION)` |
| Web V2 | ADM-02 — Platform admin — workspaces | `lecture seule par défaut · bandeau rouge · raison obligatoire · journalisé · 30 min` | `lecture seule · bandeau rouge · raison obligatoire · journalisé · 30 min` |
| Web V2 | ADM-02 — Platform admin — workspaces | `CreditBalance.remaining / Plan.monthlyCredits` | `solde calculé (CreditLedger) / Plan.monthlyCredits` |
| Web V2 | ADM-02 — Platform admin — workspaces | `→ CreditTransaction` | `→ CreditLedger (action=grant)` |
| Web V2 | ADM-02 — Platform admin — workspaces | `STATUT : ACTIF · ESSAI · EXPIRÉ · SUSPENDU · SUPPRESSION PROGRAMMÉE (Workspace.status)` | `STATUT ESPACE : ACTIF · SUSPENDU · SUPPRESSION PROGRAMMÉE (Workspace.status) · ABONNEMENT : ESSAI · ACTIF · RELANCE · EXPIRÉ · ANNULÉ (Subscription.status)` |
| Web V2 | ADM-03 — Platform admin — users | `(USER_OWNS_WORKSPACE)` | `(ACCOUNT_OWNS_WORKSPACE)` |
| Mobile V2 | V2 — Boîte — Signaler à Djaber | `ABUSE_REPORT_DUPLICATE si déjà signalé` | `ABUSE_REPORT_ALREADY_OPEN si déjà signalé` |
| Mobile V2 | V2 — Paramètres — Clients bloqués | `(CUSTOMER_BLOCK_PLATFORM)` | `(CUSTOMER_BLOCKED_BY_PLATFORM)` |
| Mobile V2 | V2 — Crédits — Achat · états | `(POST /billing/packs/iap)` | `(POST /credits/packs/iap/validate)` |
| Mobile V2 | V2 — Système — Autorisation des notifications | `(POST /me/push-tokens)` | `(POST /me/devices)` |
| Mobile V2 | V2 — Système — Conditions mises à jour | `POST /me/legal-acceptances.` | `GET /legal/pending puis POST /legal/accept { key, version }.` |
| Mobile V2 | Page AI settings | `gpt-4o-mini` | `Modèle attribué par la plateforme (lecture seule)` |
| Mobile V2 | 14 — Agents IA | `gpt-4o-mini` | `Modèle attribué par la plateforme` |
| Mobile V2 | 14c — Agents IA · détails de l'agent · v2 · modifier | `gpt-4o-mini` | `Modèle attribué par la plateforme (lecture seule)` |
| Mobile V2 | 15c — Agents · modifier l'agent | `GPT-4O MINI · 0.6 · 1200 JETONS` | `MODÈLE ATTRIBUÉ PAR LA PLATEFORME · RÉGLAGES DU PRÉRÉGLAGE` |

## Web V2 — sections 12–14 (platform admin, public pages, dialog catalogues)

| page | frame name (prefix) | old text (exact substring) | new text |
|---|---|---|---|
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `Paiement CIB/Edahabia (SATIM) ou manuel (virement, CCP, espèces agence). Relances automatiques J−7, J0, J+3, suspension J+7.` | `Paiement Chargily (CIB / Edahabia) ou manuel (virement, CCP, espèces agence). Relances automatiques J−7, J0, J+3 ; J+7 ⇒ abonnement expiré (limites du plan gratuit, jamais de suspension).` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `4 à suspendre demain` | `4 expirent demain` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `ÉTAT : ESSAI · ACTIF · RELANCE (dunning) · SUSPENDU · RÉSILIÉ (Subscription.status)` | `ÉTAT : ESSAI · ACTIF · RELANCE (dunning) · EXPIRÉ · ANNULÉ (Subscription.status = trial · active · dunning · expired · cancelled)` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `PDF, statut SATIM, tentatives` | `PDF, statut Chargily, tentatives` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `Reporter la suspension` | `Prolonger la période (+3 j / +7 j, motif)` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `SUSPENDU` *(subscription pill)* | `EXPIRÉ` |
| Web V2 | ADM-08 — Platform admin — CMS per locale | `Maintenance SATIM dimanche 02:00–04:00` | `Maintenance Chargily dimanche 02:00–04:00` |
| Web V2 | ADM-12 — Platform admin — support tickets | `Ticket(category, priority, channel web\|mobile\|email\|chat, status, workspaceId, userId, assigneeId, firstResponseAt, slaDueAt)` | `SupportTicket(category, priority, channel web\|mobile\|email\|chat, status open\|pending_customer\|resolved\|closed, workspaceId, userId, assigneeId, firstResponseAt, slaDueAt)` |
| Web V2 | ADM-13 — Platform admin — platform settings | `SATIM (CIB / Edahabia)` | `Chargily Pay (CIB / Edahabia)` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes | `Packs achetables (web : SATIM ; mobile : achat intégré Google Play / App Store obligatoire pour les biens numériques)` | `Packs achetables (web : Chargily CIB / Edahabia ; mobile : achat intégré Google Play / App Store obligatoire pour les biens numériques)` |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion | `Impersonation écriture` *(matrix row)* | *(delete the row — no write impersonation in v2)* |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion | `BLOQUÉE · USER_OWNS_WORKSPACE + dette` | `BLOQUÉE · ACCOUNT_OWNS_WORKSPACE + WORKSPACE_HAS_DEBT` |

Notes
- Rows for the last web frames (PUB status, PUB account deletion, DLG ×7) are listed in the third table below.
- Mobile base screens of section M99 (`⛔ REMPLACÉ`) are not fixed (not implemented).
- "5 crédits / photo" (AGT-02 step 3, V2 — Crédits) is correct (image recognition = 5 credits, D17) — no fix.
- Not text fixes but reading rules: `order.created` on SET Integrations / REF Entity map is the **webhook/WS event** name (kept); the notification type is `order.ai_created`.


## Application status

Applied on 2026-10-11 by script to the Figma file: **95 / 95 rows** (Web V2: 86 incl. the 3 special rows — 3 system-message cards added, subscription pill set to EXPIRÉ, write-impersonation matrix row deleted; Mobile V2: 9). The old page "Screens" and the Mobile V2 section M99 were intentionally left unchanged.
| Web V2 | CAT-09 — Product page — full | `Galerie (8 max)` | `Galerie (10 max)` |
| Web V2 | DLG — GDS (stock) II | `IMAGE_TOO_LARGE · max 8 Mo` | `IMAGE_TOO_LARGE · max 5 Mo` |
| Web V2 | DLG — GDS (stock) II | `IMAGES_LIMIT · 8 images max par produit` | `IMAGES_LIMIT · 10 images max par produit` |
| Web V2 | DLG — GDS (stock) II | `IMAGE_SMALL (< 500 px)` | `IMAGE_SMALL (< 600 px)` |
| Web V2 | DLG — GDS (stock) II | `Déposez 1 à 5 photos (JPG/PNG ≤ 8 Mo)` | `Déposez 1 à 5 photos (JPG/PNG/WEBP ≤ 5 Mo)` |
| Web V2 | DLG — GDS (stock) — dialogs catalogue | `correspondance par nom` | `correspondance par SKU` |
| Web V2 | DLG — Inbox & queue — popovers, message types, banners, composer states | `REPLY_OUTSIDE_WINDOW · champ désactivé + « Envoyer un message modèle » (FB) / « impossible » (IG)` | `Hors fenêtre : FB — réponse avec la balise agent humain tant que le serveur l'autorise (7 j) + « Envoyer un message modèle » ; ensuite REPLY_OUTSIDE_WINDOW, champ désactivé / « impossible » (IG)` |
| Web V2 | SAFE — Trust & safety (merchant) | `Les faux signalements répétés peuvent être sanctionnés.` | `Les signalements abusifs sont examinés par Djaber.` |
| Web V2 | QUEUE — File d'attente — items | `INCOMPRIS` / `HORS SUJET` | `INCOMPRÉHENSION` / `SUJET INCONNU` |
| Web V2 | DLG — Agents & channels — dialogs, connect flow & generate-from-page | `Tâche en arrière-plan · ~2 min / 1 000 conversations` | `Tâche en arrière-plan · 25 conversations × 25 messages au plus` (CHN-09) |
| Web V2 | DLG — GDS (stock) — dialogs catalogue | `Crée une ligne de caisse « Achat #ACH-0021 » (verrouillée) et met à jour Purchase.paidAmount.` | `Crée une ligne de caisse « Achat #ACH-0021 » (verrouillée) et met à jour le montant payé de l'achat.` |
| Web V2 | GDS-06 — Suppliers — list + detail sheet | `Voir les produits (14)` | `Voir les achats (18)` |
| Web V2 | GDS-07 — Purchases — list + receive dialog | `met à jour le coût unitaire moyen (Product.costPrice).` | `met à jour le coût unitaire moyen.` |
| Web V2 | ANA-02 — Analytics — overview tab + period picker | `Vue d'ensemble · Commandes · Conversations & IA · Produits · Clients · Livraison · Canaux & agents · Crédits` | `Vue d'ensemble · Conversations · Réponses IA · Consommation · Agents · Canaux · Produits · Commandes · Livraison` |
| Web V2 | ANA-02 — Analytics — overview tab + period picker | `Exporter (CSV · PDF)` | (remove: exports live in Rapports — keep `Rapports détaillés →`) |
| Web V2 | ANA-02b — Analytics — tabs Conversations · IA · Agents · Canaux · Produits · Commandes · Livraison | `> 732 j : « Période trop longue (max 2 ans) »` | `> 732 j : « Période trop longue : 732 jours max. »` |
| Web V2 | ANA-02b — Analytics — tabs Conversations · IA · Agents · Canaux · Produits · Commandes · Livraison | `Réponses & conso IA` | `Réponses IA` + `Consommation` (two tabs) |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `OPÉRATEUR : LECTURE, EXPORT CSV UNIQUEMENT` | `OPÉRATEUR : PAS D'ACCÈS (rapports = Admin+, 403)` |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `Ventes par client` · `Ventes par vendeur` (VENTES & REVENUS · 7) | `Remises` · `Synthèse des taxes` (the 7 = Ventes par période, Ventes par produit, Ventes par catégorie, Produits les plus vendus, Marges & rentabilité, Remises, Synthèse des taxes) |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `COMMANDES & LIVRAISON · 5` — `Commandes par statut` · `Commandes par wilaya` · `Taux de confirmation` · `Retours & motifs` · `Performance transporteurs` | `COMMANDES & LIVRAISON · 2` — `Retours & motifs` · `Paiements` (orders by status / wilaya, confirmation rate and couriers live in Statistiques › Commandes / Livraison) |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `STOCK · 6` — `État du stock` · `Mouvements` | `STOCK · 5` — `Valorisation du stock` · `Stock faible / rupture` · `Stock dormant` · `Rotation des produits` · `Écarts d’inventaire` (movements = the /movements list) |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `ACHATS & CAISSE · 4` | `ACHATS & CAISSE · 7` — `Achats par fournisseur` · `Achats par période` · `Achats par produit` · `Meilleurs fournisseurs` · `Journal de caisse` · `Encaissements vs décaissements` · `Dépenses` |
| Web V2 | ANA-03 — Reports — hub (23 reports) + export jobs | `CLIENTS & IA · 2` — `Clients par source` · `Conversations & taux IA` | `CLIENTS · 2` — `Meilleurs clients` · `Clients inactifs` (AI figures live in Statistiques) |
| Web V2 | DLG — Settings & billing — dialogs catalogue | `/facturation/retour?ref=… · après SATIM` | `/settings/billing/return?ref=… · après Chargily (CIB / Edahabia)` |
| Web V2 | DLG — Orders, delivery & clients II — dialogs catalogue | `montant = total · expire 48 h · envoyé par l’IA dans la conversation` | `montant = reste à payer · expire 15 min · un seul lien actif · envoyé dans la conversation` |
| Web V2 | DLG — Orders, delivery & clients II — dialogs catalogue | `Remboursement via le PSP (SATIM) · 3–7 j · ligne de caisse « remboursement » · commande → remboursée.` | `Remboursement enregistré : ligne de caisse « remboursement » verrouillée · commande → remboursée. Reversement au client depuis Chargily (CIB / Edahabia, 3–7 j) ou en espèces.` |
| Web V2 | BIL-01 — Settings — Plan & billing | card `Gratuit`: `50 produits` · `100 conversations / mois` · `500 crédits / mois` | `50 produits` · `200 conversations / mois` · `100 crédits / mois` (D68) |
| Web V2 | BIL-01 — Settings — Plan & billing | middle card `Pro`: `3 pages` · `3 agents` · `1 000 produits` · `2 000 conversations / mois` · `5 000 crédits / mois` · `3 membres` | card `Starter` 1 900 DA: `2 pages` · `2 agents` · `500 produits` · `2 000 conversations / mois` · `1 500 crédits / mois` · `3 membres` (D68; plan names / limits are `Plan` data) |
| Web V2 | BIL-01 — Settings — Plan & billing | third card `Business`: `10 pages` · `Agents illimités` · `20 000 crédits / mois` · `10 membres` | card `Pro` 4 900 DA: `5 pages` · `5 agents` · `Produits illimités` · `Conversations illimitées` · `5 000 crédits / mois` · `10 membres` (D68) |
| Web V2 | BIL-01 — Settings — Plan & billing | `Votre plan expire dans 7 jours. Sans renouvellement, les limites du plan gratuit s'appliqueront : 2 pages et 1 agent seront mis en pause (rien n'est supprimé).` | `Votre plan {plan} expire dans {days} jours ({date}). Renouvelez pour garder vos {pages} pages et {agents} agents.` (06 `banner.planExpiring`) |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion requests | matrix row `CMS & préréglages`: ✓ super admin · ✓ modérateur | `CMS & préréglages`: ✓ super admin only (01 §3.2 `admin.cms.write` / `admin.presets.write`) |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `Résilier immédiatement` · `passage en lecture seule · remboursement manuel hors outil` | `Résilier immédiatement` · `passage immédiat au plan gratuit (rien n'est supprimé) · remboursement manuel hors outil` |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices | `Montant partiel → facture reste impayée (INVOICE_PARTIAL_PAYMENT) ; montant supérieur → avoir sur la prochaine facture.` | `Montant partiel : la facture reste impayée jusqu'au paiement du reste. Un montant supérieur au reste à payer est refusé.` (rewritten 22/12, super admin test: no error code in a text an admin reads — the earlier new text of this row carried `(INVOICE_PARTIAL_PAYMENT)` and `(VALIDATION_ERROR)`) |
| Web V2 | DLG — Platform admin — dialogs catalogue (Exporter le journal d'audit) | field `RAISON *` · `Audit trimestriel` | (no reason field — the export job is itself audited, `AdminAuditExportSchema`) |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion requests | matrix row `Crédits : > 1 000 / grille tarifaire` ✓ super admin only | `Crédits : > 1 000` ✓ super admin · ✓ finance (AT-PRM-03); `grille tarifaire` joins the row `Fournisseurs IA, flags, versions app, maintenance, grille tarifaire` (super admin) |
| Web V2 | ADM-01 — Platform admin — overview (sidebar) | items end with `Paramètres plateforme` | add `Équipe plateforme` after `Paramètres plateforme` (02 §2.3) |
| Web V2 | SET — Settings — Integrations (Sheets · API keys · webhooks) | `Signature HMAC (X-Djaber-Signature), 6 tentatives sur 24 h, désactivation après 50 échecs consécutifs avec notification.` | `Signature HMAC (X-Djaber-Signature), 7 tentatives (1 min → 24 h), désactivation après 50 échecs consécutifs avec notification.` |
| Web V2 | SET — Settings — Integrations (Sheets · API keys · webhooks) | `502 · tentative 6/6` | `502 · tentative 7/7` |
| Web V2 | PUB — Public account deletion page (djaber.ai/compte/suppression) | `transférez d’abord la propriété ou supprimez la boutique depuis Paramètres › Zone de danger (USER_OWNS_WORKSPACE)` | `transférez d’abord la propriété ou supprimez la boutique depuis Paramètres › Zone de danger` (code of 11: `ACCOUNT_OWNS_WORKSPACE`, never shown to the visitor) |
| Web V2 | PUB — Public account deletion page (djaber.ai/compte/suppression) | frame name path `djaber.ai/compte/suppression` | `djaber.ai/account/deletion` (route map §3.1, link of the confirmation e-mail) |
| Web V2 | PUB — Legal (CMS) · Landing & help · Meta data-deletion status | `Statut de suppression de données Meta — /data-deletion/:code` | `Statut de suppression de données Meta — /meta/data-deletion/:code` (route map §3.1) |
| Web V2 | PUB — Pricing page (plans · FAQ · CTA) | badge `Populaire` on `Starter` | badge on the plan with `Plan.isFeatured` (seed: `Pro`) |
| Web V2 | DLG — Settings & billing — dialogs catalogue (Google Sheets — choisir la feuille) | `Après OAuth Google (pop-up)` | `Compte Google : {email}` (same-tab redirect of the contract; the dialog opens on return) |
| Web V2 | AGT-02 — Agent wizard — step 2 knowledge | `Importer un fichier (PDF, DOCX, TXT · 5 Mo)` | `Importer un fichier (DOCX, TXT · 5 Mo)` (PDF import open in carry-overs) |
| Web V2 | PUB — Legal (CMS) · Landing & help · Meta data-deletion status | `Voir une démo` | `Voir les fonctionnalités` (no demo exists; the button opens `/features`) |
| Web V2 | HELP — Help & support (merchant) | `Visite guidée` | `Bien démarrer` (opens the getting-started guides; no guided tour exists) |
| Web V2 | SET — Settings — Members & invitations | `le membre sera créé en lecture seule` | `changez de plan ou retirez un membre pour inviter (PLAN_LIMIT members)` |
| Web V2 | ONB-01 — Onboarding — step 3 | `Importer un fichier CSV/XLSX` | (remove — not built in the tunnel: the import comes from Produits once the setup is finished; 04 §25, assumptions-log 2026-10-15) |
| Web V2 | ONB-01 — Onboarding — step 3 | `Extraire depuis ma page Facebook (après l’étape 5)` | (remove — no page is connected at step 3; page extraction is offered from Produits after the setup) |
| Web V2 | ONB-01 — Onboarding — step 3 | `CATÉGORIE` (select) | (remove — a new shop has no category; the step keeps name, price, stock, photo) |
| Web V2 | GLOBAL — States, toasts, banners & system dialogs catalogue (banner "Suppression programmée le …") | action `Annuler` | `Annuler la suppression` (calls `POST /workspace/deletion/cancel` directly) |
| Web V2 | HELP — Help & support (merchant) (status card link) | `status.djaber.ai` | `Page de statut publique` |
| Web V2 | ADM-11 — Platform admin — reports (KPI strip label) | `Indicateurs des signalements` | `Indicateurs de sécurité` (the strip mixes reports and merchant blocks, UX-014) |
| Web V2 | ADM-11 — Platform admin — reports (tile « clients bloqués par les marchands · 7 j ») | `spam / insultes` | `manuels + règle auto · en vigueur` (the tile counts blocks of every reason, not spam / insult reports) |
| Web V2 | REF — Entity & navigation map (roles explainer) | `Propriétaire unique, non retirable par un tiers ; transfert possible vers un admin (mot de passe + 2FA). Au-delà du plan ⇒ lecture seule.` | `Un seul propriétaire par espace ; personne d’autre ne peut le retirer. Il peut transférer la propriété à un admin (mot de passe, et code 2FA si elle est activée). Une invitation au-delà de la limite de membres du plan est refusée.` (journey J10-1, 04 §7) |
| Web V2 | DLG Orders — Enregistrer un paiement (hint under the method chips) | `Modes : espèces · carte · virement · CCP · autre. Montant partiel ⇒ statut paiement « partiel ».` | `Un montant inférieur au reste à payer rend le paiement de la commande « partiel ».` (journey J10-1) |
| Web V2 | AGT-02 — Agent wizard — step 1 identity (« De zéro » card) | `Prompt vide, vous écrivez tout` | `Aucun préréglage : vous réglez chaque étape vous-même` (journey 16/11 J03-9: there is no prompt field) |
| Web V2 | AGT-02 — Agent wizard — step 3 behaviour (« RÉCAPITULATIF AVANT CRÉATION ») | `Seulement en cas de doute` | (option removed: `Toujours (le client dit « oui »)` only, hint `Toujours demandé : aucune commande n'est créée sans le récapitulatif et le « oui » du client.` — journey 16/11 J03-12) |
| Web V2 | AGT-02 — Agent wizard — step 3 behaviour (card template hint) | `[PRODUCT_CARD]` | (removed: `Cliquez sur une variable pour l'insérer à l'endroit du curseur : elle est remplacée par la valeur du produit dans la carte.` — journey 16/11 J03-6) |
| Web V2 | ANA-01 — Home | `CHIFFRE D'AFFAIRES (30 J)` | `REVENUS (30 J)` (journeys 16/11 J11-2: the named figure « Revenus » keeps its name on Home, 04 §4) |
| Web V2 | NTF-01 — Notifications — list | `Commandes IA` | `Commandes` (journey J05r-7, 18/11: the family also holds the callback reminder, the assignment and the status change of a manual order; row label `COMMANDE`) |
| Web V2 | SET — Paramètres › Mode de stock (Simple card) | `Pas de variantes ni de prix de revient.` | `Pas d'achats, de caisse ni de prix de revient.` (journey J07r-5, 18/11: simple mode keeps the variants table, J07-8) |
| Web V2 | GDS-07 — Ventes comptoir (subtitle) | `Mode avancé. Vente directe hors Messenger : décrémente le stock immédiatement, encaisse en caisse, compte dans les revenus.` | `Les ventes faites au comptoir, hors Messenger : le stock sort à la validation et l'argent entre en caisse.` (journey J07r-5: no developer note on a merchant screen) |
| Web V2 | GDS-06b — Nouvel achat (footer) | `Statuts : brouillon → commandé → partiel → reçu · annulé. Le coût moyen n'est mis à jour qu'à la réception.` | (removed — journey J07r-5, 12 GDS « no static footnote ») |
| Web V2 | CAT-09 — Product page | Agents & canaux | Agents IA |
| Web V2 | CAT-09 — Product page | Voir dans Agents IA | Voir les agents IA qui le vendent |
| Web V2 · Mobile V2 · Screens | every frame that writes it (order form, fee grid, send dialog, order page, couriers, labels) | Stop-desk / STOP-DESK / Point relais / Agence stop-desk · ستوب ديسك / نقطة الاستلام / مكتب الاستلام · Stop-desk / Stopdesk / Pickup point | Bureau / BUREAU / Bureau du transporteur · المكتب / مكتب شركة التوصيل · Office / Courier's office (owner decision 25/11/2026) |

## Fixes of 21/12/2026 (frames not re-opened: the old texts are the strings the app carried)

| page | frame name (prefix) | old text (exact substring) | new text |
|---|---|---|---|
| Web V2 | ADM-06 — Platform admin — AI providers, routing & pricing calculator | BASCULE ACTIVE ({since}) | BASCULE FORCÉE ({since}) — or BASCULE AUTOMATIQUE with its cause when nothing is forced |
| Web V2 | ADM-06 — Platform admin — AI providers, routing & pricing calculator | Bascule levée. | Bascule forcée levée. |
| Web V2 | ADM-01 — Platform admin — overview | bascule auto vers {fallback} active | bascule forcée vers {fallback} active |
| Web V2 | ADM-11 — Platform admin — abuse reports & blocked words | Signaler à Meta (outil de signalement Messenger) | À signaler à Meta à la main (outil de signalement Messenger) |
| Web V2 | ADM-04 — Platform admin — plans editor (and DLG Créer un plan) | isFeatured · un seul | un seul plan : le cocher ici le retire de l'autre |
| Web V2 | HELP — Help & support (merchant) — center, status, contact form, my tickets | Pro : réponse < 1 h ouvrée · Starter : < 4 h · Gratuit : < 24 h. | Réponse du support en heures ouvrées (du dimanche au jeudi, 9 h–18 h, heure d'Algérie) : Pro < 1 h · Starter < 4 h · Gratuit : sous un jour ouvré. |
| Web V2 | ADM-10 — Platform admin — moderation queue | Motif IA | Motif détecté |
| Web V2 | ADM-10 — Platform admin — moderation queue | SCORE IA | SCORE |
| Web V2 | ADM-10 — Platform admin — moderation queue | IA :  | Analyse automatique :  |
| Web V2 | ADM-10 — Platform admin — moderation queue | Score IA :  | Score :  |
| Web V2 | ADM-10 — Platform admin — moderation queue | pré-filtrage IA | pré-filtrage automatique |
| Web V2 | ADM-10 — Platform admin — moderation queue | score IA ≥ 0,9 | score ≥ 0,9 |
| Web V2 | DLG — returned dialog (orders / parcel) | décoché = articles perdus + mouvement AJUST. − « perte » | décoché = articles perdus : ils ne sont pas remis en stock (noté dans l'historique de la commande) |
| Web V2 | Orders list v2 | EN TRANSIT · ZR | EN TRANSIT |
| Web V2 | DLG GDS II — « Ajuster le stock — cas » | (no state for units reserved by open orders) | add the state: « N unités réservées par des commandes en cours, M libres sur S en stock » + box « Forcer (prendre des unités réservées) »; variant « Refuser » without the box |
| Web V2 | Settings (new) — « Options de la boutique » | (no frame) | page `/settings/options`: 8 options in 3 sections (Stock · Commandes et livraison · Agent IA), texts of 03 §20 |
| Web V2 | Agent — Configuration › Capacités | max 1 suggestion par conversation | au plus 3 suggestions par commande, par jour ou par conversation, selon Paramètres › Options |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices (DLG Paiement manuel, toast) | `Paiement partiel enregistré : reste 950 DA (INVOICE_PARTIAL_PAYMENT).` | `Paiement partiel enregistré, reste 950 DA : facture toujours impayée.` (the text of 11 §12.2) |
| Web V2 | ADM-05 — Platform admin — subscriptions & invoices (DLG Abonnement — créer) | `SUBSCRIPTION_ALREADY_ACTIVE : un abonnement est déjà actif → « Modifier l'abonnement existant » plutôt que créer.` | `Cet espace a déjà un abonnement actif : modifiez-le plutôt que d'en créer un autre.` + link « Modifier l'abonnement existant » |
| Web V2 | DLG — Platform admin — dialogs catalogue (every « Raison * » field) | `Au moins 10 caractères · journalisée (AuditLog.reason)` | `Au moins 10 caractères · conservée dans le journal d'audit` |
| Web V2 | DLG — Platform admin — dialogs catalogue (every « Raison * » field, error) | `La raison doit contenir au moins 10 caractères (ADMIN_REASON_REQUIRED).` | `La raison doit contenir au moins 10 caractères.` |
| Web V2 | ADM-04 — Platform admin — plans editor | `Modifier « Pro » (Plan.version 3 → 4)` | `Modifier « Pro » (version 3 → 4)` |
| Web V2 | ADM-04 — Platform admin — plans editor (impact warning) | `… au-dessus de la limite : ils gardent l'existant mais ne peuvent plus en ajouter (PLAN_LIMIT_GRANDFATHERED).` | `« Pages » placerait 1 espace au-dessus de la limite : il garde l'existant mais ne peut plus en ajouter.` (plural: `2 espaces … ils gardent … ne peuvent plus`) |
| Web V2 | ADM-04 — Platform admin — plans editor (DLG Supprimer le plan) | `Impossible : 12 abonnés actifs (PLAN_IN_USE 12). Archivez le plan …` | `Impossible : 12 abonnés actifs. Archivez le plan (masqué, abonnés conservés) ou migrez les abonnés vers un autre plan.` (`1 abonné actif` with one) |
| Web V2 | ADM-04 — Platform admin — plans editor (and DLG Créer un plan) | `minuscules, unique · PLAN_SLUG_TAKEN` | `minuscules, unique : un slug déjà utilisé est refusé` |
| Web V2 | ADM-04 — Platform admin — plans editor (and DLG Créer un plan) | `isActive` (hint of « Actif (souscriptible) ») | `décoché : le plan n'est plus proposé et aucun espace ne peut y souscrire` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes | `Packs de crédits (CreditPack)` | `Packs de crédits` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes | `Codes promo (PromoCode)` | `Codes promo` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes | `Historique des grilles (CreditPricing)` | `Historique des grilles de prix` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes (rules note) | `… Un code remise ne se cumule pas ; PROMO_INVALID / PROMO_EXPIRED / PROMO_ALREADY_USED / PROMO_PLAN_MISMATCH.` | `Le marchand saisit son code dans Facturation › « Code promo » (web). Sur mobile, seuls les codes de crédits sont acceptés : les stores n'autorisent pas de remise d'abonnement par achat intégré. Un code de remise ne se cumule pas avec une remise en cours. Un code inconnu, expiré, déjà utilisé ou réservé à un autre plan est refusé, et le marchand lit pourquoi.` |
| Web V2 | ADM-15 — Platform admin — credit packs & promo codes (DLG pack) | field `Pack` (one name) | fields `Nom (français) *` · `Nom (arabe)` · `Nom (anglais)`, hint « vide : le nom français est affiché » |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion | `Demandes de suppression de compte (AccountDeletionRequest)` | `Demandes de suppression de compte` |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion | `Matrice des rôles plateforme (PlatformRole)` | `Matrice des rôles plateforme` |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion | `BLOQUÉE · ACCOUNT_OWNS_WORKSPACE + WORKSPACE_HAS_DEBT` *(the corrected text of the row above, 22/12)* | `BLOQUÉE · le compte possède encore un espace + une facture de son espace est impayée` |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion (DLG rôle) | `ADMIN_CANNOT_DEMOTE_SELF · vous ne pouvez pas réduire votre propre rôle` | `Vous ne pouvez pas réduire votre propre rôle.` |
| Web V2 | ADM-16 — Platform admin — admin roles & account deletion (DLG rôle) | `TWO_FA_REQUIRED_FOR_ROLE · le membre doit activer la 2FA avant` | `Le membre doit d'abord activer la double authentification.` |
| Web V2 | ADM-03 — Platform admin — users | `Comptes (User) de toute la plateforme. Un utilisateur peut appartenir à plusieurs espaces (Membership).` | `Tous les comptes de la plateforme. Un utilisateur peut appartenir à plusieurs espaces.` |
| Web V2 | ADM-03 — Platform admin — users | `Espaces (Membership)` | `Espaces` |
| Web V2 | ADM-03 — Platform admin — users (DLG bloquer) | `Connexion refusée (AUTH_USER_BLOCKED) · espaces conservés.` | `Connexion refusée tant que le compte est bloqué · espaces conservés.` |
| Web V2 | ADM-03 — Platform admin — users (DLG suppression) | `J+30 · impossible si propriétaire d'un espace actif (ACCOUNT_OWNS_WORKSPACE).` | `Suppression dans 30 jours · impossible tant que le compte possède un espace actif.` |
| Web V2 | ADM-02 — Platform admin — workspaces | `Tous les marchands. Actions sensibles journalisées (AuditLog) et soumises à une raison obligatoire.` | `Tous les marchands. Les actions sensibles sont inscrites au journal d'audit et demandent une raison.` |
| Web V2 | ADM-02 — Platform admin — workspaces | `• Interdit : toute action autre que la lecture (ADMIN_IMPERSONATION_FORBIDDEN_ACTION)` *(the corrected text of the row above, 22/12)* | `• Interdit : toute action autre que la lecture, exports de listes compris` |
| Web V2 | ADM-02 — Platform admin — workspaces | `• Raison obligatoire (≥ 10 caractères) → AuditLog.reason` | `• Raison obligatoire (au moins 10 caractères), conservée dans le journal d'audit` |
| Web V2 | ADM-02 — Platform admin — workspaces (DLG suppression) | `J+30 : export envoyé au propriétaire, pages déconnectées, abonnement résilié ; annulable jusqu'à la date (WORKSPACE_DELETION_SCHEDULED).` | `Dans 30 jours : export envoyé au propriétaire, pages déconnectées, abonnement résilié ; annulable jusqu'à cette date.` |
| Web V2 | ADM-17 — Platform admin — read-only viewers | `… chaque ouverture journalisée (AuditLog viewer.open avec raison).` | `… chaque ouverture inscrite au journal d'audit avec sa raison.` |
| Web V2 | ADM-01 — Platform admin — overview | `+{n} sur la période · {n} suspendus` | `+{n} espaces créés sur la période · {n} suspendus` (singular for 1, « aucun … » for 0) |
| Web V2 | ADM-01 — Platform admin — overview | `INSCRITS` (chart legend) · `{n} inscriptions` (totals line) | `COMPTES CRÉÉS` · `{n} comptes créés (propriétaires et membres invités)` |
| Web V2 | ADM-01 — Platform admin — overview | *(no such tile / card)* | tile `comptes marchands` with `+{n} nouveaux comptes sur la période · propriétaires et membres invités`; `{n} Pro (dont {n} en essai)` beside the MRR; card `Suspension proposée` (rows « {n} refus pour contrefaçon · 90 j » · « Ouvrir l'espace »; empty « Aucun espace n'atteint le seuil. ») |
| Web V2 | ADM-01 — Platform admin — overview (alert) | `ces demandes échouent (AGENT_MODEL_UNAVAILABLE)` | `ces demandes échouent : aucun modèle ne répond` |
| Web V2 | ADM-09 — Platform admin — audit log + diff | target written with the table name (`PlatformInvitation · …`, `AccountDeletionRequest · …`, `Job · …`) | the kind of record in words (`Invitation plateforme · …`, `Demande de suppression de compte · …`, `Tâche de fond · …`) |
| Web V2 | DLG — Platform admin — dialogs catalogue | *(greyed primary button with no word)* | one line above the buttons: `À remplir : {champs}.` · `Raison : au moins 10 caractères.` · the dialog's own sentence |
| Web V2 | DLG — Platform admin — dialogs catalogue (Clé fournisseur IA) | `AI_PROVIDER_NO_KEY · fournisseur désactivé` | `Aucune clé enregistrée · fournisseur désactivé` |
| Web V2 | same | `AI_PROVIDER_KEY_REJECTED (401)` | `Clé refusée par le fournisseur (401)` |
| Web V2 | same | `AI_PROVIDER_UNREACHABLE · enregistrer quand même ?` | `Fournisseur injoignable · enregistrer quand même ?` |
| Web V2 | ADM-06 — Platform admin — AI providers, routing & pricing calculator | `Routage par capacité (AiRoute) · le marchand ne choisit jamais le modèle` | `Routage par capacité · le marchand ne choisit jamais le modèle` |
| Web V2 | DLG — Platform admin — dialogs catalogue (Nouvelle entrée CMS) | `a-z, 0-9, tirets · CMS_SLUG_INVALID` | `Lettres minuscules a-z, chiffres 0-9 et tirets` |
| Web V2 | ADM-08 — Platform admin — CMS per locale | `Publication bloquée si une langue est vide (CMS_LOCALE_MISSING) — … Historique : {n} versions.` | `Publication bloquée si une langue est vide — … Historique : aucune version / 1 version / n versions.` |
| Web V2 | ADM-08 | `Publication bloquée : langue vide (AR, EN) — CMS_LOCALE_MISSING.` | `Publication bloquée : langue vide (AR, EN).` |
| Web V2 | ADM-07 — Platform admin — agent presets editor | `… agents existants intacts · PRESET_ARCHIVED) · Restaurer…` | `… agents existants intacts) · Restaurer…` |
| Web V2 | ADM-14 — Platform admin — jobs & health | `idempotence AiToolCall ✓` | `appels d'outils IA : jamais exécutés deux fois ✓` |
| Web V2 | ADM-13 — Platform admin — platform settings | `La fonction est considérée comme désactivée partout (FEATURE_DISABLED).` | `La fonction est considérée comme désactivée partout.` |
| Web V2 | ADM-13 / DLG (Mode maintenance) | `Lecture seule + bandeau ; les écritures répondent MAINTENANCE_MODE ; …` | `Lecture seule + bandeau ; les écritures sont refusées jusqu'à la fin ; …` |
| Web V2 | ADM-13 / DLG (Mode maintenance) | `Affichée dans le bandeau et l'erreur MAINTENANCE_MODE.` | `Affichée dans le bandeau et dans le message de refus d'une écriture.` |
| Web V2 | ADM-01…17 — admin shell, user menu | `Profil` (opens the merchant app, Settings › Profil) | `Profil` opens `/admin/account` inside the admin shell: tabs « Profil » · « Sécurité » (no frame drawn; same content as SET — Settings — Profile · Workspace · Security) |
