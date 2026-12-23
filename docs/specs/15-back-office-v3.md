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

## 3. Rules of every screen

- Frame: `BoPage` (`features/backoffice/kit.tsx`): eyebrow, title, one sentence, header actions; tabs with `BoTabs` /
  `useBoTab` (the tab is `?tab=`; changing the tab drops the filters of the tab that is left).
- **One table per page.** KPI tiles, one chart and one explanatory panel may sit above the table.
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

## 4. Acting inside a shop

Replaces the read-only rule of 04 §17 « Start » / « During » (D21-bis) — see 04 §17, corrected the same day.

- `POST /admin/impersonation/sessions { workspaceId, reason (≥ 10), ticketId?, mode: 'read' | 'write' }` (default
  `read`). Key `admin.workspaces.impersonate` for `read`, `admin.workspaces.act` for `write` (roles `super_admin` and
  `support`). `ImpersonationSession.mode` is stored. Window: `impersonationMinutes` of the platform settings.
- **`read`** is unchanged: every non-GET request and every export is refused `403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION`.
- **`write`**: the administrator works in the shop with the rights of its **owner**; a shop that is suspended can still
  be opened. Refused whatever the settings (`403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION`):
  - the owner's own account: every non-GET under `/me` (password, 2FA, sessions, e-mail, account deletion, devices);
  - money of the shop: paying or changing the subscription, buying credits, payment methods (`/billing/…` writes) —
    the administrator changes a plan or adds credits from the back office, with a reason;
  - deleting or transferring the shop, leaving it;
  - exports and data exports (the file holds names and phones in clear), as in `read`.
- Refused unless Djaber allows it in Configuration › Règles & limites (`PlatformSetting` key `impersonation`, four
  switches, all **forbidden by default**): writing to the shop's customers (messages of the inbox, templates, bulk
  messages), seeing or creating keys (API keys, webhook secrets, courier and integration credentials), inviting or
  removing members and changing roles, exporting customers.
- Every request under the session is audited `impersonation.action` (method, path, allowed) and counted; **every write
  the shop's own audit records keeps the administrator as actor** (`actorType: 'admin'`, `impersonationSessionId`), so
  the shop's history and the Journal read « by {administrator}, inside the shop ». Customer names and phones stay
  masked on the screens as in `read`, except where the action needs them (an order the administrator edits).
- Web: the red bar reads « Vous agissez dans {boutique} · chaque action est enregistrée à votre nom · {mm} min ·
  Quitter »; `read` keeps « lecture seule ». Leaving returns to the shop's record in the back office.

## 5. Areas

Existing routes are those of `api-contract.md` §3.13 (`admin/…`). « New » = to add under `admin/bo/<area>/…`.

### 5.1 Accueil — `BO-01` `1131:45318`, `BO-01b` `1164:48923`
What needs a decision today (products to judge, tickets, payments to record, connections to redo), the alerts, the
figures of the day, the last actions of the team. Search everywhere (Ctrl K): shops, people, pages, tickets, invoices,
with direct actions. Existing: `admin/analytics`, `admin/alerts`. New: `admin/bo/home` (the counters and the lists of
the page in one call), `admin/bo/home/search?q=`.

### 5.2 Boutiques — `BO-02` `1131:46257`, `BO-02c` `1159:45318`, `BO-02d` `1155:46380`, `BO-02e` `1159:46556`, `BO-02b` `1131:47282`, `BO-02f` `1157:46346`, `BO-02g` `1157:47401`, `BO-02h` `1157:48377`, `BO-02i` `1157:49357`, `BO-02k` `1157:50386`, `BO-02j` `1159:47618`, `BO-03` `1132:45318`
Tabs « Boutiques | Comptes ». The record of a shop is a page with tabs: Résumé · Abonnement & paiements · Équipe & accès
· Agents IA & pages · Commandes & livraison · Journal. Actions (each a dialog with a reason): entrer dans la boutique
(§4), suspendre / réactiver, changer l'offre, prolonger, ajouter / retirer des crédits, niveau de confiance, libérer
une page, programmer / annuler la suppression, créer une boutique; on an account: renvoyer la vérification,
réinitialiser le mot de passe, désactiver la double authentification, fermer les sessions, bloquer / débloquer.
Existing: `admin/workspaces…`, `admin/users…`, `admin/channels…`, `admin/impersonation/sessions`.

### 5.3 Modération — `BO-04` `1136:45318`, `BO-04b` `1160:45318`, `BO-04c` `1160:46364`, `BO-04d` `1160:47399`, `BO-04e` `1160:48316`, `BO-04f` `1160:49268`, `BO-04g` `1160:50143`, `BO-04h` `1160:51063`
Tabs: Produits à valider · Boutiques à surveiller · Clients signalés · Réponses de l'IA signalées · Contestations ·
Décisions · Mots, marques et numéros interdits. The AI's opinion on a product and the switches « Faire lire les produits
par l'IA » / « Laisser l'IA décider seule » (PV-DJABER-03 D16). Existing: the moderation, safety and settings routes of
`admin-ops`.

### 5.4 Support — `BO-05` `1132:46535`, `BO-05b` `1161:47926`, `BO-05c` `1161:48604`, `BO-05d` `1161:49577`, `BO-05e` `1161:50491`
Tabs: Tickets · Réponses types · Suppressions de données · Incidents. A ticket is its own page (thread, reply, context
of the shop, « Entrer dans la boutique » with the ticket as the reason). Existing: support, deletion-requests,
data-deletion and incident routes.

### 5.5 Paiements — `BO-06` `1133:45318`, `BO-06b` `1161:51439`, `BO-06c` `1161:52427`, `BO-06d` `1161:53308`, `BO-06e` `1161:54323`
Tabs: Abonnements · Factures · À enregistrer · Crédits achetés · Codes promo. Recording a manual payment, relances,
remise, accounting export. Existing: `admin/subscriptions…`, `admin/invoices…`, `admin/payments`, `admin/credit-packs/purchases`,
`admin/promo-codes…`.

### 5.6 IA — `BO-09` `1135:45318`, `BO-09b` `1135:46012`, `BO-09i` `1163:50763`, `BO-09c` `1140:25857`, `BO-09d` `1163:45318`, `BO-09e` `1163:46495`, `BO-09f` `1163:47620`, `BO-09g` `1163:48686`, `BO-09h` `1163:49734`
Tabs: Consignes générales · Modèles & fournisseurs · Consommation · Coûts · Calculateur · Qualité des réponses · Agents
types · Apprentissage. Existing: `admin/ai-providers`, `admin/ai-models`, `admin/ai-routes`, `admin/ai-pricing…`,
`admin/agent-presets…`, `admin/analytics`. New: the general instructions (`PlatformSetting` key `ai_instructions`,
versioned like the other platform settings, read by the prompt builder before the shop's own instructions; empty = the
prompt of today, unchanged), costs and consumption grouped by model / use / provider / shop / plan / day, budget and
alerts, quality figures.

### 5.7 Réseaux sociaux — `BO-10` `1135:47488`, `BO-10b` `1164:47226`, `BO-10c` `1164:48162`
Every connected page and Instagram account of every shop, the connections to redo, the record of a page, « Libérer la
page », the state of the link with Meta. Existing: `admin/channels`, `admin/channels/:id/release`, the Meta figures of
the health routes.

### 5.8 Rapports — `BO-11` `1136:46635`, `BO-11b` `1164:49571`, `BO-11c` `1164:50592`, `BO-11d` `1164:51613`, `BO-11e` `1164:52652`, `BO-11f` `1164:53669`, `BO-11g` `1164:54696`, `BO-11h` `1164:55709`, `BO-11i` `1164:56720`
Tabs: Vue d'ensemble · Boutiques · Ventes & commandes · IA · Livraison · Réseaux sociaux · Revenus Djaber · Clients
finaux · Exports. Each tab: period, KPI tiles, one chart, filters, one table with a « Grouper par » where the frame has
one. Platform-wide figures: no customer name or phone. New: `admin/bo/reports/<tab>`.

### 5.9 Journal — `BO-07` `1133:46318`, `BO-07b` `1164:45580`, `BO-07c` `1164:46578`
Everything that was done, by whom, on what; detail with before / after; filter « Origine : administrateur dans une
boutique »; signed export. Existing: `admin/audit-logs…`.

### 5.10 Configuration — `BO-08` `1133:47230`, `BO-08b` `1165:45318`, `BO-08c` `1165:46021`, `BO-08d` `1165:46590`, `BO-08e` `1165:47161`, `BO-08f` `1165:47640`, `BO-08g` `1165:48101`, `BO-08h` `1165:48899`
Sections (rail inside the page, `?section=`): Offres (offers, credit packs, pricing versions) · Contenus (help pages,
announcements, legal texts, e-mails) · Application & service (mobile versions, maintenance, banner, linked services,
trial functions) · Règles & limites (product validation, messages to customers, security incl. the switches of §4,
limits, support delays) · Équipe (people, roles, invitations) · Tâches en échec. Existing: plans, credit-packs, cms,
legal, settings, team and health routes.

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
