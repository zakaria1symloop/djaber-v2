# 15 — Back office V3 (the new platform administration)

Owner decisions of 22/12/2026 and 23/12/2026 (« start building it and link it with djaber »). This document wins over
03 §ADM, 02 §2.3 / §3.5 and 12 for the screens of the platform administration. The API contract of the existing
`admin/…` routes is unchanged; what is added is listed per area in §5.

Design: Figma file `3SieH2XU0UvTnTNRl991LO`, page « Back office V3 — proposition » (node `1129:45318`), frames `BO-…`
(node ids in §5). Where a Figma number contradicts a rule of the specs, the spec wins; Figma wins for wording and layout.
The figures drawn in the frames are examples, never values to hard-code.

## 1. What the owner decided

1. A **new** back office written from zero, simple, in the **same style as the merchant dashboard** (same shell, same
   list pattern, same components of `packages/ui`). No « Avancé » corner. The old `/admin/*` screens are deleted when
   the new one is complete (§6).
2. The administrator **acts inside a shop** as the shop itself would, and **every action is logged under the
   administrator's name** (§4).
3. **One page never has two tables.** A second list becomes a tab.
4. Every list: search, filters by relation (shop, plan, wilaya, AI agent, page, courier, category, period…), sortable
   column headers, an `Actions ⌄` menu per row, all of it in the URL. Filters are real controls, never free text.
5. The **general instructions of the AI** are edited in the back office by Djaber's administrators (versioned).
6. **Modération** holds everything to judge: products, shops, customers, answers of the AI, appeals, past decisions,
   forbidden words. The switch « Laisser l'IA décider seule » sits there and in Configuration.
7. **Rapports** is a detailed statistics module; **Réseaux sociaux** has its own page; **IA** shows costs and a price
   calculator.
8. The back office is **linked to the real Djaber data**: every screen reads and writes the platform through the API;
   no mock, no demo figure.

## 2. Menu and routes

Web routes live under `/backoffice` (route group `(backoffice)`, shell `AdminShell variant="backoffice"`, menu
`components/shell/backoffice-nav.ts`). Guard: a session and `User.platformRole ≠ none`; each screen is gated by the read
key of its area (`BoPage permission`), each write control by the write key. API routes stay under `admin/…`; new ones
under `admin/bo/<area>/…` (modules `apps/api/src/modules/backoffice/<area>`), every one `@Platform()` +
`@RequirePlatformRole`.

| Menu | Route | Read key |
|---|---|---|
| Accueil | `/backoffice` | `admin.overview.read` |
| Boutiques | `/backoffice/shops` (`?tab=accounts`), `/backoffice/shops/[id]` (`?tab=`) | `admin.workspaces.read` (accounts: `admin.users.read`) |
| Modération | `/backoffice/moderation` (`?tab=`) | `admin.moderation.read` (reports: `admin.safety.read`) |
| Support | `/backoffice/support` (`?tab=`), `/backoffice/support/[id]` | `admin.support.read` |
| Paiements | `/backoffice/payments` (`?tab=`) | `admin.billing.read` |
| IA | `/backoffice/ai` (`?tab=`) | `admin.ai.read` (agent templates: `admin.presets.read`) |
| Réseaux sociaux | `/backoffice/social`, `/backoffice/social/meta` | `admin.workspaces.read`, `admin.health.read` |
| Rapports | `/backoffice/reports` (`?tab=`) | `admin.overview.read` |
| Journal | `/backoffice/journal` | `admin.audit.read` |
| Configuration (bottom of the menu) | `/backoffice/settings` (`?section=`) | `admin.settings.read` (+ the key of each section) |
| Profil (user menu) | `/backoffice/account` | signed-in |

**Getting in (owner's test of 23/12/2026).** A member of the platform team never passes through the merchant app to
reach the back office:
- an account with a platform role that belongs to no shop, arriving on a page that needs a shop (`/home` after the
  login, any `(app)` or onboarding page), is sent to `/backoffice` — never to « Créer mon espace » (`noShopPath` in
  `apps/web/src/lib/guards.ts`; « Compte désactivé » during the deletion grace still comes first);
- D41 stays: every platform role needs 2FA, and until it is on the screens answer `403 TWO_FA_REQUIRED_FOR_ROLE`. The
  state « 2FA obligatoire pour les rôles plateforme » has the button « Activer la 2FA », which opens the person's own
  security screen inside the administration — `/backoffice/account?tab=security` (`/admin/account?tab=security` from an
  old page) — not `/settings/security`, which needs a shop;
- the entry « Plateforme » of the user menu (merchant app) opens `/backoffice`; it is not shown inside the back office.

## 3. Rules of every screen

- Frame: `BoPage` (`features/backoffice/kit.tsx`): eyebrow, title, one sentence, header actions; tabs with `BoTabs` /
  `useBoTab` (the tab is `?tab=`; changing the tab drops the filters of the tab that is left).
- **One table per page.** KPI tiles, one chart and one explanatory panel may sit above the table.
- **A table fits its box at 1440 px**: no sideways scroll, no cell written over its neighbour. A name column is capped
  and cut with « … » (the whole text on hover); secondary columns leave below 1536 px (`hideBelow: '2xl'`) and stay in
  the row's sheet; several small figures of one kind share a cell (the four limits of an offer). On a phone the table
  scrolls inside its own frame; the page itself never scrolls sideways.
- **KPI tiles**: the name of the figure on top, the amount with its unit (`685 DA`, never a bare `685`), a short note
  beside it on two lines at most, the long explanation as the tooltip. A strip fills its row: the number of columns is
  the number of tiles (`OpsKpiStrip` keeps five across unless the caller names its count).
- Tabs (`BoTabs`): on a desktop the strip wraps, every tab is in view; on a phone it scrolls.
- An empty list draws one frame (the state block), never a card around a card.
- Lists use the list kit of the platform (`features/admin/list-kit.tsx`, `useListState`, `useAdminList`): search, quick
  filter dropdowns, « Filtres » panel, active chips, sort on the headers the frame marks ↕, pagination 25 / 50 / 100,
  the six states (skeleton, empty, filtered-empty, error, offline, 403), all in the URL.
- A row opens its detail in a side sheet (`?sheet=`) or its own page; one `Actions ⌄` menu per row, a disabled action
  says why.
- Every write that touches a shop or a person asks for a reason (≥ 10 characters) and is written in the Journal.
- Texts: keys `bo.<area>.*` in `packages/shared/src/i18n/messages/bo-<area>.{fr,ar,en}.json` (shell and kit:
  `backoffice.*.json`); French from the Figma frames; `pnpm i18n:check` green. RTL-safe (logical CSS, `<Ltr>` for
  numbers, phones, identifiers). Money: integer DZD, `12 500 DA`; periods in `Africa/Algiers`.
- Errors: codes of `11-error-catalogue.md` only, shown inside the dialog, the form keeps its content.
- **No invented feature.** Where a frame draws data or an action the platform does not have, the screen is built on
  what exists and the element is left out; the gap is listed in `docs/implementation/assumptions-log.md` (line
  « BO-V3 gap ») so the owner decides. Nothing is faked.
- Existing dialogs and data hooks of the old admin (`features/admin*`) are reused where they do the same job: they are
  tested. The page components are new.

**Filters by relation, pictures (owner's test 23/12).** Every list is filtered by the records it is linked to, not by typed text: a filter on a shop, an owner, an offer, a person, an AI agent, a page, a model, a credit pack, a promo code or an incident is a picker that searches the records on the server (`GET /admin/bo/lookup/:entity?q=…`, platform roles only, at most 20 answers per search, never a customer of a shop) and keeps the record's id in the address. The lookup answers `workspace`, `owner`, `user`, `admin`, `member`, `plan`, `pack`, `promo`, `wilaya`, `commune`, `category`, `product`, `channel`, `agent`, `preset`, `aiProvider`, `aiModel` and `incident` (found by its title in any language, shown with the day it started).
The row of a list carries the filters of its Figma frame in the frame's order; every other filter is in the panel « Tous les filtres », grouped in named sections (Boutique, Personnes, Paiement, …), with switches for yes/no filters, check lists for several values and a calendar for periods. The panel shows how many filters are set and clears them in one click.
Wherever a shop, a product, a page or a person is listed, its picture is shown (shop logo, first photo of the product, picture of the page as Meta gave it, photo of the person); initials replace a picture that is missing or no longer loads. Export files never carry picture addresses.
Left out for now (drawn in Figma, to build after): saved views « ★ Vues », the « ▦ Colonnes » chooser, « Exporter ce qui est filtré » on every list, row selection with grouped actions, and the number of rows beside each filter option.

## 4. Acting inside a shop

Replaces the « read-only only » rule of 04 §17 (D21-bis) — 04 §17 « Acting inside a shop » is the rule; this is its summary.

- `POST /admin/impersonation/sessions { workspaceId, reason (≥ 10), ticketId?, mode?: 'read' | 'write' }` (default
  `read`) `→ { sessionId, token, expiresAt, workspace, mode, policy }`. Key `admin.workspaces.impersonate` for both,
  plus `admin.workspaces.act` for `write` (roles `super_admin` and `support`). `ImpersonationSession.mode` is stored.
  Window: `impersonationMinutes` of the platform settings.
- **`read`** is unchanged: every non-GET request and every export is refused `403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION`;
  customers' names and phones are masked.
- **`write`**: the administrator works in the shop with the rights of its **owner**; a suspended shop can still be
  opened and repaired. They read customers' names and phones as the owner does (what they edit is saved with its real
  values). Refused whatever the settings (same code, `details { rule, mode }`):
  - `account` — the owner's own account: every write of a route of the signed-in person and under `/me` (profile,
    password, 2FA, sessions, e-mail, account deletion, devices, saved views), the owner's notifications and their
    preferences, « Exporter mes données », legal acceptance, a new shop;
  - `money` — the shop's subscription, credits and payment (every `billing.*` write): the administrator changes a plan
    or adds credits from the shop's record in the back office, with a reason;
  - `shop` — deleting or transferring the shop.
- Refused unless Djaber opens it in Configuration › Règles & limites (platform setting `impersonation`, four switches,
  all **off by default**, saved by a super admin with a reason): `messages` writing to the shop's customers from the
  inbox · `secrets` API keys, webhooks, the Google Sheets link, courier accounts · `members` inviting or removing
  members, changing roles · `export` starting an export and downloading its file.
- Every request under the session is audited `impersonation.action { method, path, allowed, mode, rule? }` and counted;
  **every row the shop's own audit writes keeps the administrator as actor** (`actorType: 'admin'`, their id and
  platform role, `impersonationSessionId`), so the shop's history and the Journal read « by {administrator}, inside the
  shop ».
- Web: « Entrer dans la boutique » (`features/backoffice/enter-shop.tsx`) asks « Agir dans la boutique » or « Regarder
  seulement » and a reason, and lists beforehand what stays closed. The red bar reads « Vous agissez dans {boutique} ·
  chaque action est enregistrée à votre nom · {mm} min · Quitter »; a read session keeps « lecture seule ». The controls
  of what is refused are hidden or greyed (`impersonationDenied`); a refusal says its rule. « Quitter » returns to the
  place the administrator came from (the shop's record, a ticket).
- One rule for the API guard, the audit row and the screens: `impersonationRule` in `packages/shared/src/impersonation.ts`.

## 5. Areas

Existing routes are those of `api-contract.md` §3.13 (`admin/…`). « New » = to add under `admin/bo/<area>/…`.

### 5.1 Accueil — `BO-01` `1131:45318`, `BO-01b` `1164:48923`
One call gives the page: `GET admin/bo/home` (`admin.overview.read`, every platform role).
- **Counters** (a tile each; a click keeps only that kind in the list, `?kind=`): open support tickets (with how many
  are past their delay) · invoices whose payment is to record (unpaid, or to come for a shop that pays by hand) ·
  contents waiting for a decision (products, agent names, categories) · contested refusals · reports not handled ·
  trials that end within 7 days · pages whose connection must be redone. Deleted shops are never counted.
- **« À traiter »** — ONE table: the 8 oldest lines of each kind, what is late first, then the oldest; columns Quoi ·
  Boutique · Depuis, sortable (`?sort=`), « Ouvrir » opens the record where it is handled (the ticket page, the invoice
  sheet, the review panel, the appeal, the report in its tab, the shop's « Abonnement & paiements », the page's record).
  A line never carries a customer's name or phone.
- **Alerts** of the platform (`GET admin/alerts`, unchanged), each with the place it is handled in the back office.
- **The platform, 30 last days**: active shops · new shops · revenue collected (payments paid in the period, DZD) ·
  answers of the AI (same definition as the daily figures).
- **Chercher partout** (Ctrl K / ⌘ K on every screen, button on Accueil): `GET admin/bo/home/search?q=` (2 to 80
  characters, else `422 VALIDATION_ERROR`; `%` and `_` are searched as written) → at most 5 shops (name, address),
  merchant accounts (name, e-mail — administrators are not listed), pages (name), tickets (number, subject), invoices
  (number). ↑ ↓ choose, Enter opens. Deleted shops, their pages and invoices are not found.
- Left out of the frame (no data or a second table): « les dernières actions de l'équipe » (the Journal is one click
  away — a page holds one table), the group « Actions » of the search (the results already open the same places).

### 5.2 Boutiques — `BO-02` `1131:46257`, `BO-02c` `1159:45318`, `BO-02d` `1155:46380`, `BO-02e` `1159:46556`, `BO-02b` `1131:47282`, `BO-02f` `1157:46346`, `BO-02g` `1157:47401`, `BO-02h` `1157:48377`, `BO-02i` `1157:49357`, `BO-02k` `1157:50386`, `BO-02j` `1159:47618`, `BO-03` `1132:45318`
`/backoffice/shops`, tabs « Boutiques | Comptes » (`?tab=accounts`), ONE list each, on `GET admin/workspaces` and
`GET admin/users` — both extended for the filters and sortable columns of the frames: shops `courier`, `platform`,
`agentState`, `renewal`, `needsReconnect`, `minOrders`, `maxOrders`, sorts `status`, `plan`, `periodEnd`, `creditsUsed`,
`pages`, `orders`, `lastActivityAt`, row fields `periodEnd`, `members`; accounts `memberRole`, sorts `name`, `status`,
`emailVerified`, `totpEnabled`. The record of a shop is a page, `/backoffice/shops/[id]`, with tabs (`?tab=`): Résumé ·
Abonnement & paiements · Équipe & accès · Agents IA & pages · Commandes & livraison · Journal — one table per tab.
« Commandes & livraison » reads `GET admin/bo/shops/:id/orders` (`admin.workspaces.read`; period ≤ 366 days, 30 days by
default; number, date, status, total, source, wilaya, courier, page + `meta.stats`) — **never the customer's name,
phone or address**. Actions (each a dialog with a reason, the existing audited routes): entrer dans la boutique (§4),
suspendre / réactiver, changer l'offre, prolonger, ajouter / retirer des crédits, niveau de confiance, libérer une
page, programmer / annuler la suppression, créer une boutique; on an account: renvoyer la vérification, réinitialiser
le mot de passe, désactiver la double authentification, fermer les sessions, bloquer / débloquer.
Left out (the platform has no such data or route): saved views and bulk actions on admin lists, export and column
chooser of the shops list, filters « sans ticket ouvert » / « avec un signalement » / « inactive », a message to the
shop from the record, the owner's phone in the header, « payé depuis le début », pending invitations and connected
devices of the team, « changer le propriétaire », agent per page and AI cost per shop.

**Filters by relation, pictures (owner's test 23/12).** The « Comptes » tab filters by shop with a picker; its filters sit in the sections Boutique, Sécurité and Compte, and each person shows their photo. The shops list filters by owner, « sans ticket ouvert » and « signalée », and shows the logo.
A shop's team list shows « Appareils »: the sessions the person has open. `GET /admin/bo/shops/:id/pages` lists the pages of a shop with their picture, the agent that answers on each and four figures over 30 days (AI replies, orders the AI took from the page, rate, reports); it filters by network, state, agent and « sans agent » and never returns a customer or a message text.
A shop's orders show « Créée par » (the member with photo and name, or the AI agent) and filter by member, AI agent, page, wilaya and courier; the customer is never shown. A shop's invoices also filter by offer, credit pack and the administrator who recorded a payment. A shop's journal filters « Qui » among the shop's members and Djaber's team together; « Administrateurs seulement » keeps the lines Djaber's team wrote.
Left out: the CLIENT column of BO-02i; the buttons Mettre en pause · Lire · Relancer · Essayer of BO-02h (done by entering the shop).

### 5.3 Modération — `BO-04` `1136:45318`, `BO-04b` `1160:45318`, `BO-04c` `1160:46364`, `BO-04d` `1160:47399`, `BO-04e` `1160:48316`, `BO-04f` `1160:49268`, `BO-04g` `1160:50143`, `BO-04h` `1160:51063`
`/backoffice/moderation`, tabs (`?tab=`), ONE table each: Produits à valider (every pending content: products, agent
names, categories; the review panel in `?sheet=`; above the list the switches « Faire lire les produits par l'IA » /
« Laisser l'IA décider seule », PV-DJABER-03 D16, and since 24/12/2026 the line « Consignes pour l'IA »: a free text
(≤ 4 000 characters, French / Arabic / English) the administrators write to tell the AI that reads the products what else
to forbid, what to leave to a person and what to allow — dialog with the text, three ready line starts « Interdit : » /
« À faire vérifier par une personne : » / « Autorisé : », a reason; setting `moderation_ai_instructions`, 04 §12) ·
Boutiques à surveiller (trust level, refusals 30 d, reports 30 d,
suspension proposal) · **Boutiques et produits signalés** (`?tab=reported`: reports of type `merchant` and `product`,
sent by buyers from the public form) · Clients signalés (types `customer`, `conversation`; the masked number, never the
name) · Réponses de l'IA signalées (`ai_message`) · Contestations · Décisions (who decided: a person, the AI, a rule) ·
Mots, marques et numéros interdits (sub-lists `?list=`: words, brands, categories, reference prices, blocked numbers,
automatic rules). **Every type of report has a tab.** Reads: `GET admin/bo/moderation/{summary,products,decisions,
appeals,shops,rules}` (`admin.moderation.read`) and `GET admin/reports` (+ `reason`, `sort`), `GET admin/blacklist`
(+ `sort`) (`admin.safety.read`); every decision stays on its audited route (`admin/moderation/…`, `admin/reports/…`,
`admin/blacklist`, `admin/workspaces/:id/{trust-level,suspend,reactivate}`, `PUT admin/settings`).
Left out (not in the platform): a correction form on a reported AI answer (the general instructions are edited in IA),
« apprendre à l'IA que ce cas est conforme », a general « annuler la décision de l'IA », a block duration, variants /
effect / « où chercher » per word, « importer une liste », « essayer sur un texte », the six automatic rules the
platform does not have (it has three, read-only).

**Filters by relation, pictures (owner's test 23/12).** Before a decision on a product, « Voir la fiche » opens the whole product: its sheet (SKU, state, price and old price, stock, unit, weight, who created it and when, last change, times ordered, agents that sell it, key words), its variants line by line, every photo with its size and what the AI sees in it (each photo opens full size), and the last decisions taken on the same shop. The products list shows the first photo; the shops lists show the logo and filter by owner. Every filter of the six tabs sits in a named section of « Tous les filtres ».

### 5.4 Support — `BO-05` `1132:46535`, `BO-05b` `1161:47926`, `BO-05c` `1161:48604`, `BO-05d` `1161:49577`, `BO-05e` `1161:50491`
`/backoffice/support`, tabs (`?tab=`), ONE list each: Tickets · Réponses types · Suppressions de données (account and
customer-data requests in one list, column « Type ») · Incidents. A ticket is its own page,
`/backoffice/support/[id]`: thread, « Répondre » (canned replies in the owner's language, attachments, internal note,
« Envoyer » / « Envoyer et attendre la boutique »), the ticket and its shop on the side, « Ouvrir la boutique » (§4)
with the ticket kept on the session — « Quitter » returns to the ticket. Reads: `GET admin/bo/support/{summary,
canned-replies}` (`admin.support.read`), `…/deletions` (`admin.deletion.read`), `…/incidents` (`admin.health.read`);
`GET admin/support/tickets` gains `sort` and `createdFrom` / `createdTo`. One new write:
`POST admin/bo/support/tickets/:id/priority { priority }` (`admin.support.write`, audit `support.priority`, a closed
ticket ⇒ `409 TICKET_CLOSED`) — a merchant opens a ticket as « normal » or « urgent », the support sets the others.
Left out: merging tickets, changing a ticket's category, an « active » switch and placeholders on canned replies, the
public status page and « prévenir les boutiques » switches of an incident.

**Filters by relation, pictures (owner's test 23/12).** Tickets: the row carries state, category and « Délai dépassé »; the panel has four sections — Ticket (priority, channel, day opened), Boutique (the shop and its plan), Personnes (who opened it, who it is assigned to, with « Moi » and « Non assigné »), Incident (the linked incident). A ticket filtered on the free plan also shows shops with no live subscription.
Canned replies filter by missing language, never used in 30 days, author and day of last change, sort by category, and show category and author. Deletion requests filter by the account to delete and by the administrator behind the request; the shop column shows the logo and, for an account, the owned shop first then the count of the others. Incidents filter by severity, by who declared them and by « avec des tickets liés »; a row opens its linked tickets.
The ticket page shows the shop's logo and the photos of the requester, the assignee and each author. Left out: « Fusionner » (tickets cannot be merged).

### 5.5 Paiements — `BO-06` `1133:45318`, `BO-06b` `1161:51439`, `BO-06c` `1161:52427`, `BO-06d` `1161:53308`, `BO-06e` `1161:54323`
`/backoffice/payments`, tabs (`?tab=`), ONE list each: Abonnements · Factures · À enregistrer · Crédits achetés · Codes
promo; the sentence under the title and the tab counters come from `GET admin/bo/payments/summary`
(`admin.billing.read`). An invoice opens in a side sheet (`?sheet=<invoice id>`): the invoice, the payments received,
the PDF and « Enregistrer un paiement ». « À enregistrer » = what waits for a payment recorded by hand today: every
unpaid invoice and the renewals to come of the shops that pay by transfer, CCP or cash (`GET admin/invoices?toRecord=true`),
the oldest term first. Additive filters: subscriptions `workspaceId`, `from`, `to`; invoices `id`, `method`, `planSlug`,
`toRecord`; pack purchases `packId`, `workspaceId`; sort keys on the four lists.
Left out: a payment proof **sent by the shop** (validate / refuse / ask again — shops cannot declare a transfer today;
the proof is a file the administrator attaches when recording), « réactiver tout de suite » and « envoyer le reçu »
switches (a full payment always reactivates), the promo code of a credit purchase, « s'applique à » on promo codes, the
refund of a credit purchase.

**Filters by relation, pictures (owner's test 23/12).** Each list is filtered by the records it is tied to: the shop and its owner everywhere; the plan and the promo code on subscriptions; the plan, the credit pack and the administrator who recorded a payment on invoices (also `provider`, `dueFrom`, `dueTo`); the pack and the account that bought on credit purchases (also `method`); the offer, the creator, the shop a code is reserved for and a shop that used it on promo codes. A malformed id answers 422; the older `planSlug` keeps working.
Rows carry the shop's logo; a subscription row carries its promo code; a credit purchase row carries who bought. On promo codes « S'applique à » filters on who may use the code. On « À enregistrer », « Moyen » is how the shop pays its subscription and the date filter is the invoice term.
Left out: the payment proof sent by a shop (reference, sending day) and the promo code of a credit purchase — neither exists on the platform.

### 5.6 IA — `BO-09` `1135:45318`, `BO-09b` `1135:46012`, `BO-09i` `1163:50763`, `BO-09c` `1140:25857`, `BO-09d` `1163:45318`, `BO-09e` `1163:46495`, `BO-09f` `1163:47620`, `BO-09g` `1163:48686`, `BO-09h` `1163:49734`
`/backoffice/ai`, eight tabs (`?tab=`), one table each:
- **Consignes générales** — the instructions every agent of every shop follows on how to talk to customers, edited by
  Djaber's administrators (≤ 12 000 characters). Owner request of 24/12/2026: the editor is **filled with the original
  text** — the conversation rules that were written in the code (`DEFAULT_GENERAL_RULES`, « HOW TO TALK … », about
  5 000 characters) — because that is what the agents already follow. While nothing was saved, or while the original text
  is saved as it is, the prompt is the one of before, byte for byte.
  - **Save** with a reason (`PUT admin/bo/ai/instructions { text, reason, version }`, `admin.ai.write`; a save made
    meanwhile ⇒ `409 CONFLICT`, the draft is kept); list of the versions (who, when, why), « Voir » and « Restaurer »
    (`POST admin/bo/ai/instructions/restore`). Stored in `PlatformSetting` key `ai_instructions`, value
    `{ text, mode: 'full' }`, audited `setting.update`. **Effect:** the saved text takes the place of the conversation
    rules inside the identity section of the prompt (after who the agent is and its personality, before the shop's policies
    and the owner's instructions). One rule stays written by the code right after the text, because it reads an option of
    each shop: how often a product is suggested (`suggestionCount`). Everything else the code writes is not part of this
    text and cannot be changed here: taking the order, delivery, handoff to the team, language, form of the answers.
  - **Modèles** (« save the format and load it ») — « Enregistrer comme modèle » keeps the text of the editor under a
    name (2–60 characters; the same name, case ignored, replaces the model; 20 at most); « Modèles » lists the original
    text and the saved models, « Charger » puts one in the editor — nothing changes for the shops before « Enregistrer » —
    and « Supprimer » removes one after a second click (`POST admin/bo/ai/instructions/templates { name, text }`,
    `DELETE admin/bo/ai/instructions/templates/:id`, `admin.ai.write`, audited `setting.update`; stored in
    `PlatformSetting` key `ai_instructions_templates`, value `{ items }`). A read-only role may open the list and load.
  - **Idées à ajouter** — ten ready rules the original text does not hold (topics outside the shop, rude customer,
    competitors, sensitive data, payment in advance, links and numbers, delivery delays, complaint after delivery,
    wholesale, promised results). « Ajouter » appends the rule to the text of the editor (greyed when it is already there
    or when there is no room); it is applied only by « Enregistrer ». The rules are written in English like the original
    text; their title and description are in the administrator's language (`features/backoffice/ai/ideas.ts`).
  - **Zone de danger** (super administrators; greyed while the editor holds unsaved changes) — « Revenir au texte
    d'origine » saves the original text as a new version; « Tout effacer » saves an empty text: the agents then have no
    conversation rule at all (order, delivery and shop rules stay). Both ask for a reason; the second also asks to type
    « EFFACER ». An empty text is refused everywhere else (`422 fields.text`; the API accepts it only with
    `allowEmpty: true`, which only the danger zone sends). The previous text stays in the versions and can be restored.
  - A text saved before 24/12/2026 (value without `mode`) keeps its former effect — its own section `platform_rules`
    between `=== PLATFORM RULES (set by Djaber for every shop; …) ===` and `=== END OF PLATFORM RULES ===`, after the rules
    of the code — until the next save; the editor shows it as one piece (original text, blank line, that text).
  - Read once per process at most every 5 s (the worker follows a save within 5 s); a failed read never blocks an answer
    to a customer. Used by the reply job and by the merchant's test screen. One text for the three languages.
- **Modèles & fournisseurs** — providers and their keys (« Tester la clé »), the model and its backup per use, forced
  backup: the existing `admin/ai-providers`, `admin/ai-models`, `admin/ai-routes` routes.
- **Consommation** (`GET admin/bo/ai/usage`) and **Coûts** (`GET admin/bo/ai/costs`) — calls, tokens, credits, provider
  cost in DZD against what the shops paid in credits, margin; grouped by day · model · use · provider · shop · plan;
  `period` 7d / 30d / 90d or `from` + `to` (days of Africa/Algiers, 366 at most). Costs apply TODAY's provider prices
  and the pricing version in force to the whole period (a run stores its tokens, not its cost) — said under the table.
- **Calculateur** — the existing price calculator and `GET admin/bo/ai/pricing-versions` (in force / scheduled / past).
- **Qualité des réponses** (`GET admin/bo/ai/quality`) — answers to customers, reported answers by reason, hand-offs
  decided by the AI, errors, answers given by the backup model, not understood, model time (average and 95th
  percentile), likes / dislikes; per shop · agent · model.
- **Agents types** — the existing `admin/agent-presets` routes in one table (edit, duplicate, preview, archive,
  restore, delete, « Aperçu onboarding »).
- **Apprentissage** (`GET admin/bo/ai/learning`) — what the agents raised to their shop and what the shop did with it,
  FAQ entries proposed and not switched on; counts only, no customer text.
Left out (not in the platform): trying an unsaved text, a text per language, a diff between versions, « règles de
vente », calls / time / cost per use, sliders of length and creativity, budget and alerts, export, a 1–5 rating of
customers, comparing two models, « produits lus », settings of the learning.

**Filters by relation, pictures (owner's test 23/12).** The four figure tabs are filtered by shop, plan, AI agent, agent template, page and its network, model and its provider; a shop without a running subscription is on the free plan. Rows: Consommation = Boutique · Agent IA · Page · Plan · Modèle; Coûts = Grouper par · Usage · Plan; Qualité = Boutique · Agent type · Modèle · Réseau; Apprentissage = État · Plan; « Grouper par » and « Période » stay on the row.
Consommation can also be grouped by agent and by page, Qualité by page; a shop, agent or page line shows its picture and links to the shop record. Consommation shows the answers given, the reported answers and the orders the AI created; Qualité shows conversations, those orders and their rate per 100 conversations. A call made outside a conversation (an agent test) belongs to no page.
Agents types shows how many shops and agents use each template and opens « Qualité » on it. Modèles is filtered by provider and model; the versions of the instructions and of the pricing grid by the administrator who saved them.
Left out: the filters « Langue » and « Note » and the columns NOTE / NOTE CLIENTS / PRODUITS LUS (not stored); the three-column line BOUTIQUE · AGENT · PAGE of BO-09c (the table is grouped).

### 5.7 Réseaux sociaux — `BO-10` `1135:47488`, `BO-10b` `1164:47226`, `BO-10c` `1164:48162`
`/backoffice/social`, tabs (`?tab=`) Toutes · Facebook · Instagram · À reconnecter — ONE list of the pages of every
shop (`GET admin/bo/social/pages`, `admin.workspaces.read`): shop, plan, agent that answers, state, connected since,
and over the chosen period (`24h | 7d | 30d`) messages received, answered by the AI, share, orders created from the
page — counts only, never a customer's name, phone or message. Filters by relation: shop, plan, agent state / agent,
state, last message. A row opens the record of the page (`?sheet=<page id>`, `GET admin/bo/social/pages/:id`);
« Libérer la page » is the existing audited action (a Facebook page takes its Instagram accounts with it). Tiles and
tab counters: `GET admin/bo/social/summary`. `/backoffice/social/meta` — the state of the link with Meta
(`GET admin/bo/social/meta`, `admin.health.read`): driver, webhooks received and refused, pages waiting for Meta.
« Answered by the AI » = a customer message whose next message sent on the conversation was written by the AI agent.
Left out (no route or data): export, « prévenir la boutique », « voir les messages », changing or pausing the agent of
a page from here, « tester la réception » (development never calls Meta), the share of Meta's sending limit used, the
three switches of « Limites et refus », « validée par Meta ».

**Filters by relation, pictures (owner's test 23/12).** The row is Boutique · Réseau · Agent IA · État · Plan · Dernier message; the panel adds the owner of the shop, whether an agent answers and the period of the figures. `GET /admin/bo/social/pages` accepts `planId` (several) and `ownerId` and returns `avatarUrl` and `workspace.logoUrl`. A row shows the page's picture and the shop's logo; the record of a page stays a side sheet (`?sheet=<id>`).

### 5.8 Rapports — `BO-11` `1136:46635`, `BO-11b` `1164:49571`, `BO-11c` `1164:50592`, `BO-11d` `1164:51613`, `BO-11e` `1164:52652`, `BO-11f` `1164:53669`, `BO-11g` `1164:54696`, `BO-11h` `1164:55709`, `BO-11i` `1164:56720`
`/backoffice/reports`, nine tabs (`?tab=`), each with tiles, ONE chart and ONE table; the period (`7d | 30d | 90d | 365d` or
`from` + `to`, days of Africa/Algiers, 366 at most) and « Comparer à la période d'avant » (`?compare=1`) stay when the
tab changes; the other filters (shop, plan…) belong to the tab that is left and are dropped with it (§3). Routes `GET admin/bo/reports/<tab>`:
- **Vue d'ensemble** (`overview`) — 12 tiles, orders per day, one line per shop (orders, sales, parcels, pages).
- **Boutiques** (`shops`) — new, departures, active over 7 days, without an order; new shops per week.
- **Ventes & commandes** (`sales`) — orders per day; table grouped by wilaya · shop · plan · origin, a line opens its detail.
- **IA** (`ai`, key `admin.ai.read`) — AI replies per day; by plan · shop · model; the rates in force under the table.
- **Livraison** (`delivery`) — parcels per delivery company, « Livraison propre » included.
- **Réseaux sociaux** (`social`) — messages per hour of the day; one line per page.
- **Revenus Djaber** (`revenue`, key `admin.billing.read`) — revenue per month over 6 months; one line per offer.
- **Clients finaux** (`customers`) — marks 1 to 5, one line per wilaya; counts only, never a name, phone or address.
- **Exports** (`exports`) — the report, journal and accounting files with who asked; « Nouvel export » (`?sheet=new`).
« Exporter » in the header = the table on screen with its filters, as a CSV job (`POST admin/bo/reports/exports` →
`202 { jobId }`, idempotent, audit `report.export`, at most 5 000 lines). Export is stricter than reading: the revenue
report needs `admin.billing.write`, the others `admin.overview.write` (super admin) — else `403 FORBIDDEN`.
Definitions: sales of the shops = delivered orders (counter sales excluded); « répondus par l'IA » = the AI's share of
the replies sent; « envois en échec » = parcels with status `failed`; AI cost in dinars = today's rate for the whole
period.
Left out (not in the platform): filters « catégorie » and « origine » of a shop, tiles « essai → payant » and « durée
moyenne », revenue and margin per plan in the IA table, the number of EcoTrack companies, Excel / PDF files, choice of
columns, scheduled sending.

**Filters by relation, pictures (owner's test 23/12).** Every report tab filters by the records it is linked to (shop, owner, offer, wilaya, agent template, AI model, AI agent, page; the exports list by the administrator who asked). A filter changes the tiles, the chart and the table together; a figure that cannot follow a filter shows « — » instead of an unfiltered number. The offer filter uses the offer's id; old links with the slug keep working. Tables show the shop's logo or the page's picture.
Left out: « Catégorie » and « Origine » of a shop (no such data) and a name on an export.

### 5.9 Journal — `BO-07` `1133:46318`, `BO-07b` `1164:45580`, `BO-07c` `1164:46578`
`/backoffice/journal` — ONE list on `GET admin/audit-logs` (`admin.audit.read`), extended: filter `origin` (who acted:
an administrator from the back office, an administrator inside a shop, a merchant, the system…), sorts `actor`, `kind`,
`reason`; a line written during a session inside a shop carries the session (`context.impersonation`: mode, reason,
start, end, number of actions, ticket). A row opens the detail sheet (`?sheet=`): who, what, on what, before / after,
reason, device (browser and system read from the user agent, IP). « Exporter » = the existing signed export
(`POST admin/audit-logs/export`, CSV or JSON) with `origin`, `includeDiff` and a `reason` written on the `audit.export`
line. `GET admin/bo/journal/options` gives the kinds of object of the « Objet » filter.
An action is written in words (« Ticket de support ouvert », « Boutique modifiée »): `bo.journal.action.<slug>` in
fr / ar / en for every action the platform writes (216 on 23/12); an action without a sentence shows its code in a chip,
and a new action gets its sentence in the same commit as the code that writes it.
Left out: sort by shop (the journal has no relation to the shop), saved views, a signature per line (only the export
file is signed), the city of the device, an Excel file, « masquer les téléphones et e-mails » in the export.

**Filters by relation, pictures (owner's test 23/12).** The row carries Personne (an administrator or a member of a shop), Boutique, Action, Période and the switch « Dans une boutique par l'équipe », which shows every line written during a session of an administrator inside a shop. The panel adds the role the person held (`actorRole`: team roles and shop roles), the origin, the object and a rolling period. The export follows the role filter and the switch. A line shows the photo of the person and the logo of the shop. Left out: sort by shop.

### 5.10 Configuration — `BO-08` `1133:47230`, `BO-08b` `1165:45318`, `BO-08c` `1165:46021`, `BO-08d` `1165:46590`, `BO-08e` `1165:47161`, `BO-08f` `1165:47640`, `BO-08g` `1165:48101`, `BO-08h` `1165:48899`
`/backoffice/settings` — a rail of sections inside the page (`?section=`; a section the role cannot read is left out),
sub-tabs in `?tab=`, one table per section or sub-tab:
- **Offres** (`admin.billing.read`): Offres · Packs de crédits · Versions de tarification (read here; a version is
  created from the calculator of IA).
- **Contenus** (`admin.cms.read`): one tab per type of content (aide, annonces, textes légaux, e-mails, textes des
  offres, messages système, pages) on `GET admin/bo/settings/contents` (sort on every column, filters, counts).
- **Application & service** (`admin.settings.read`): mobile versions, maintenance, banner, linked services, trial
  functions — panels.
- **Règles & limites** (`admin.settings.read`): product validation, limits, legal contacts, and « Interdit à
  l'administrateur dans une boutique » — the four switches of §4; each change opens a dialog that says what it opens
  and asks for a reason (`PUT admin/settings/impersonation`, super admin; a save made meanwhile by someone else is said
  and the draft kept).
- **Équipe** (`admin.team.read`): members and pending invitations in one table, roles, activity of each member over 30
  days (`GET admin/bo/settings/team/activity`).
- **Tâches en échec** (`admin.health.read`): Échecs · Files. Failed jobs of every queue in one list
  (`GET admin/bo/settings/failed-jobs`, the 500 newest per queue; `meta.capped` says when more exist), a job opens in
  `?sheet=<queue>:<id>`; « Relancer » (existing, `admin.health.replay`), « Écarter »
  (`POST admin/bo/settings/failed-jobs/:jobId/discard { queue }`, `admin.health.write`, audit `queue.discard`; a job
  that is not failed ⇒ `409 CONFLICT`).
- **« Relances des clients silencieux »** (Règles & limites; PV-DJABER-04 point 7, 31/12/2026, replacing the paid panel of
  PV-DJABER-01 D4 — no Figma frame: built with the panel and dialog of the same tab): two lines — « Relances activées »
  (chip « ACTIVÉES » / « DÉSACTIVÉES ») and « Qui écrit les relances » (chip « Plateforme » / « IA », with its hint) — and
  « Modifier » (`admin.settings.write`): a dialog with the switch, the choice Plateforme / IA, a warning when they are turned
  off (« Plus aucune boutique n'enverra de relance … ») or given to the AI (« Les boutiques paieront chaque relance au prix
  d'une réponse IA. »), and the reason. Saved with `PUT /admin/settings/cart_reminders { value: { enabled, sender }, reason,
  version }` (03 PFS-09); `409` ⇒ the panel reads the setting again, the choices stay. Each change is told to the shops.
  Each shop chooses its number of reminders itself (03 §20 SET `cartReminders`) and writes its own text there.
Left out (not in the platform): certitude slider, « sous surveillance après N refus », the delays of the customer
reminders (fixed: 1 h, 6 h, about 23 h — their price is the panel « Relances des clients silencieux » above), « demander une note après la livraison », « 2FA obligatoire », password attempts, limits the platform does not
have, maintenance scopes « boutiques » / « IA seulement », importance of the banner, expiry / margin of a pack, tiles
« réussies 24 h » / « délai moyen » of the jobs, « prévenir la boutique ».

**Filters by relation, pictures (owner's test 23/12).** Contenus: the row filters are heading, missing language, state, last writer (picked among administrators) and day of change; the panel adds who created the entry and, for announcements, the audience. Équipe: each person is shown with their photo; « Invité par » filters the pending invitations. Versions de tarification: filtered by the administrator who saved a version and by the day it applies.
Tâches en échec: a failed job names the shop it worked for (name and logo, « Plateforme » when none) and can be filtered by shop (`workspaceId`); the tasks list shows the last success of each queue and filters on the day of its last failure. A success is kept about one hour, so an empty cell means none is left, not that the task never ran. Left out: the « Famille » filter on the tasks list, « Prévenir la boutique », the tiles « réussies 24 h » and « délai moyen ».

## 6. Switch from the old administration

While the new screens are written the old `/admin/*` pages stay as they are. When every area above is written and
tested: the old pages are deleted, each old address answers with a redirect to its new place (`/admin` → `/backoffice`,
`/admin/workspaces` → `/backoffice/shops`, `/admin/users` → `/backoffice/shops?tab=accounts`, `/admin/audit` →
`/backoffice/journal`, …) so the links of old e-mails and notifications still open, and the links the platform writes
(notifications, e-mails, « Administration » in the merchant menu) point to `/backoffice`.

## 7. Tests

Unit tests for the rules, an integration test per new endpoint (happy, 422, 403 per platform role, idempotency where a
creation), a Playwright journey per area on the rebuilt app, and the button sweep of every screen before an area is
called done.

What runs, and what « clean » means:
- `apps/web/e2e/m12-backoffice.spec.ts` — one case per screen and per tab (61), the record of a shop (six tabs), the page
  of a ticket, then the journeys (menu, « Chercher partout », entering a shop to act and leaving). A screen is clean
  when: no request answered ≥ 400 or left without an answer, no script error, no text key shown instead of its text, no
  skeleton left, at most one table, and the layout rules of §3 (table inside its box, no cell over its neighbour, no
  tile text wider than its tile, no sideways scroll of the page). `BO_SHOTS=<folder>` saves one picture per screen: the
  pictures are looked at, a green run is not enough (23/12: the first green run hid a subject written over a shop name).
- The same screens in Arabic (`BO_LOCALE=ar`, right to left) and at phone width (`BO_WIDTH=390`).
- Button sweep: `bash .local/qa/run-buttons.sh backoffice <shards>` (`QA_BUTTONS=backoffice`), read with
  `node tools/qa/buttons-report.mjs backoffice`.
- Arabic texts follow `packages/shared/src/i18n/arabic-plurals.spec.ts` (dual, 3–10, 11–99 in the accusative; never a
  bare count before a counted noun).
