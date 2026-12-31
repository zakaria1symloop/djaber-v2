# Djaber v2 — API contract (implementation reference)

Companion of `../specs/06-api.md` (endpoints) and `../specs/05-data-model.md` (entities). This file fixes the **wire format** so that NestJS (API), Next.js (web) and Flutter (mobile) agree without reading each other's code. Types are TypeScript-like; every DTO lives in `packages/shared/src/schemas` and is the single source for zod schemas (API validation), web types and Flutter codegen. M11: the OpenAPI 3 document is generated from the running routes and their zod DTOs (`zodToOpenAPI` of nestjs-zod) and published at `/api/docs` (Swagger UI), `/api/docs/openapi.json` and `/api/docs/postman.json` (Postman v2.1).

Frame names in brackets `[FIG …]` point at the Figma page "Web V2" (id `898:24126`). Every feature is decided (`../specs/README.md` Decisions D1–D78, closed 2026-10-11); no DTO below is provisional.

---

## 1. Conventions

### 1.1 Base, versioning, content

| Topic | Rule |
|---|---|
| Base URL | `https://api.djaber.ai/api/v1` (`/api/v1` relative in web/mobile) |
| Content | `application/json; charset=utf-8`, camelCase keys, ISO-8601 UTC timestamps (`2026-10-06T10:58:00.000Z`), integer DZD for money, `null` for absent optional values (never omitted on reads) |
| Ids | UUID v7 strings |
| Dates vs instants | `*At` = instant; date-only inputs (`from`, `to`, `day`) = `YYYY-MM-DD` interpreted in `Africa/Algiers`, `to` inclusive end of day |
| Localized text | Server returns strings already localized for `Accept-Language` **except** admin resources that edit all locales (`{ fr, ar, en }` objects) |
| Request id | Every response carries `X-Request-Id`; echoed as `error.ref` |
| Deprecation | `Deprecation`/`Sunset` headers; breaking changes ⇒ `/api/v2` |

### 1.2 Authentication

| Client | Mechanism |
|---|---|
| Users (web) | `Authorization: Bearer <access JWT>`; access token **15 min**; refresh token in `httpOnly; Secure; SameSite=Lax` cookie `djaber_rt` (`Path=/api/v1/auth`; `Secure` in production; `REFRESH_COOKIE_CROSS_SITE=true` — web and API on two sites, as live (Vercel + VPS) — ⇒ `SameSite=None; Secure; Partitioned`), rotated on every `POST /auth/refresh` (no token at all — no cookie, no body — ⇒ `204` with no body: a visitor's browser holds no session, not an error, journey J12 PUBLIC-12; a presented token that is refused stays 401) (a token rotated less than `REFRESH_REUSE_GRACE_S` = 60 s ago, whose family still has a live token, is accepted once more and gets a new token of the same family — tabs opened together, lost response; PV 28/10); revoking a session (logout, revoke-all, admin `POST /admin/users/:id/revoke-sessions`, block) puts its family id (`sid` claim) on a Redis denylist (`auth:revoked-sid:<familyId>`, TTL = access TTL + 60 s) ⇒ its access token gets 401 `UNAUTHORIZED` at once (family id + reuse detection ⇒ whole family revoked, `AUTH_REFRESH_REUSED`) |
| Users (mobile) | Same JWT; refresh token returned in the body and kept in secure storage; `POST /auth/refresh { refreshToken }` |
| 2FA | `POST /auth/login` → `{ mfaToken }` (5 min, single use) when `totpEnabled`; `POST /auth/2fa/verify { mfaToken, code | recoveryCode }` → tokens. Platform roles **must** have 2FA (`TWO_FA_REQUIRED_FOR_ROLE`) |
| Sensitive actions | Re-authentication by `password` and/or `totpCode` in the body (role changes, force update, ownership transfer, account deletion, 2FA disable) — never via a second token |
| API clients | `X-API-Key: dj_live_…` / `dj_test_…` (prefix 8 chars shown in UI); scopes per 06 §5; bound to one workspace; `X-Workspace-Id` ignored |
| Impersonation (R-F; `mode` since specs 15 §4) | `super_admin` or `support` opens `POST /admin/impersonation/sessions { workspaceId, reason (≥ 10 chars), ticketId?, mode?: 'read' \| 'write' } → { data: { sessionId, token, expiresAt, mode, policy } }` (30 min; `write` needs `admin.workspaces.act`); every request then carries `Authorization: Bearer <token>` + `X-Impersonation-Session: <sessionId>`; read session: every non-GET request and every export ⇒ `403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION`; write session: refused only by the rules of 04 §17 « Acting inside a shop », same code with `details { rule: 'account' \| 'money' \| 'shop' \| 'messages' \| 'secrets' \| 'members' \| 'export', mode }`; after `expiresAt` ⇒ `401 ADMIN_IMPERSONATION_EXPIRED`; every request audited `impersonation.action`; `DELETE /admin/impersonation/sessions/:id` ends it |

JWT access payload: `{ sub: userId, wid?: workspaceId (last used), role?: MemberRole, pr: PlatformRole, imp?: impersonationSessionId, iat, exp }`. The WebSocket handshake reuses the access token (06 §6); `auth.expiring` is emitted 60 s before `exp`.

### 1.3 Tenancy

- `X-Workspace-Id: <uuid>` on every user request. Missing ⇒ the user's `ownedWorkspaceId`, else last used, else `400 WORKSPACE_REQUIRED`.
- Not a member ⇒ `404 NOT_FOUND` (never 403, to avoid leaking existence). `Workspace.status='suspended'` ⇒ `403 WORKSPACE_SUSPENDED` on every route, reads included (except `GET /workspace`, `/me*`, `/support/*`, `/billing/*`, `GET /credits`, `/help/*`: a shop suspended for an unpaid invoice must still open and pay it, and reach the help). `Workspace.status='deletion_scheduled'` ⇒ every mutation ⇒ `409 WORKSPACE_DELETION_SCHEDULED {at}` (except `POST /workspace/deletion/cancel`).
- `readOnly` members (plan limit) get `403 READ_ONLY_MEMBER` on every mutation.
- Admin routes (`/admin/*`) ignore `X-Workspace-Id` and take `workspaceId` as a path/query param.

### 1.4 Success envelope

```ts
// single resource
{ data: T, meta?: { warnings?: Warning[] } }
// list (offset)
{ data: T[], meta: { page: number, pageSize: number, total: number, warnings?: Warning[] } }
// list (cursor: messages, notifications, inbox)
{ data: T[], meta: { nextCursor: string | null, hasMore: boolean } }
// async job
202 { data: { jobId: string } }
// bulk
200 { data: { results: BulkResult[] }, meta: { ok: number, failed: number } }

type Warning = { code: string; params?: Record<string, string | number>; field?: string };
type BulkResult = { id: string; ok: boolean; error?: ApiErrorBody; data?: unknown };
```

The 06 §1 envelope above is the only success shape; any `{ items, page, pageSize, total }`, `{ results: [...] }` or `{ jobId }` shorthand in the specs reads as `data` / `meta.page` / `meta.pageSize` / `meta.total`, `{ data: { results } }` and `{ data: { jobId } }`.

### 1.5 Error envelope

```ts
type ApiErrorBody = {
  code: string;                       // 11-error-catalogue key, e.g. "ORDER_INVALID_TRANSITION"
  message: string;                    // localized (Accept-Language), safe to display
  params?: Record<string, string | number>; // interpolation values ({from, to, limit…})
  fields?: Record<string, string>;    // field → validation key ("validation.phone")
  details?: unknown;                  // provider message, per-item errors, courier field mapping
  ref: string;                        // request id (X-Request-Id) — shown in support tickets
};
// HTTP body
{ error: ApiErrorBody }
```

Status codes: 400 malformed (a malformed id in the path is a 404 `NOT_FOUND`, like an unknown id) · 401 unauthenticated · 402 `INSUFFICIENT_CREDITS` · 403 forbidden / plan / suspended / `LEGAL_REACCEPT_REQUIRED` · 404 not found or other workspace · 409 conflict (`CONFLICT` with `details: { changedBy, changedAt, current }` for merge-by-section `[FIG DLG Modifié par quelqu'un d'autre]`; `WORKSPACE_DELETION_SCHEDULED`) · 410 expired tokens · 413/415 uploads · 422 validation / business rule · 426 `APP_UPDATE_REQUIRED {minVersion, storeUrl, message}` · 429 `RATE_LIMITED` (+ `Retry-After`) · 500 `INTERNAL` · 503 provider down / `MAINTENANCE_MODE {until}`.

### 1.6 Pagination, filtering, sorting

| Param | Format | Notes |
|---|---|---|
| `page`, `pageSize` | ints; `pageSize ∈ {25, 50, 100}` (default 25; inbox/messages/notifications use `cursor` + `limit ≤ 50`, default 50) | `[FIG "1–25 sur 31 · 25 / page"]` |
| `cursor` | opaque base64 of `(sortValue, id)` | stable under inserts |
| multi-value | comma list: `status=new,confirmed` | arrays also accepted as `status[]=` |
| ranges | `min<Field>` / `max<Field>` ints | `minTotal=1000&maxTotal=20000` |
| dates | `from=YYYY-MM-DD&to=YYYY-MM-DD` **or** `period=today\|7d\|30d\|month\|last_month\|90d\|year\|custom` | custom ≤ 732 d (`REPORT_RANGE_TOO_LONG`) |
| search | `q=` server-side (ILIKE / trigram), min 2 chars, client debounces 300 ms | `GET /products`: with `q` the rows come by match before `sort` — name or SKU equal to the text, then containing it, then look-alikes (06 « Catalogue (GDS) », NUM-032) |
| sort | `sort=-orderedAt,clientName` (leading `-` = desc); whitelisted per list (§4) | unknown field ⇒ `400 BAD_REQUEST` |
| saved views | `view=<savedViewId>` expands stored filters; explicit params override | D42 |
| KPIs | `GET …/stats` accepts the same filters as the list; "KPIs follow the filters" `[FIG ORD-05 filter panel]` | |
| includes | `include=client,items` on detail endpoints only (documented per DTO) | |
| state in URL | the web app mirrors all list params in the URL (shareable, back-navigation) | `[FIG REF Filtres]` |

### 1.7 Idempotency

- Header `Idempotency-Key: <uuid v4>` generated per submit attempt and reused on retry.
- **Required** (400 `IDEMPOTENCY_KEY_MISSING`) on: `POST /orders`, `/orders/:id/payments`, `/orders/:id/status`, `/orders/bulk/*`, `/orders/:id/shipments`, `/shipments/bulk`, `/sales`, `/sales/:id/payments`, `/purchases`, `/purchases/:id/receive`, `/purchases/:id/payments`, `/stock/adjustments`, `/inventories/:id/validate`, `/cash`, `/cash/close`, `/conversations/:id/messages`, `/billing/checkout`, `/credits/packs/checkout`, `/credits/packs/iap/validate`, `/products/import/:jobId/commit`, `/orders/import/:jobId/commit`, every AI tool write (`create_order`, keyed by `aiRunId:callId`).
- Optional elsewhere. Scope = `(workspaceId, actorKey, key)`; stored 24 h; same key + different body ⇒ `422 IDEMPOTENCY_MISMATCH`; replay ⇒ stored status + body + header `Idempotent-Replayed: true` — the stored answer is the whole answer, its `meta.warnings` included (a partial manual payment replays with `INVOICE_PARTIAL_PAYMENT`). A second request with the same key while the first is still running ⇒ `409 CONFLICT` and nothing runs (the client retries and then reads the stored answer); a replay writes no audit line.
- **Honoured when sent** (the admin windows send one per submit; a platform route has no workspace: scope = the key): `POST /admin/invoices/:id/mark-paid`, `POST /admin/workspaces/:id/credits`, `POST /admin/workspaces/:id/credits/remove` (22/12 SUB-006: the manual payment ignored its key — the retry of a paid invoice answered `409`, the retry of a partial payment recorded a second one), with the creations of the admin desks (`POST /admin/workspaces`, `/admin/plans`, `/admin/subscriptions`, `/admin/credit-packs`, `/admin/promo-codes`, `/admin/platform-members/invitations`, `/admin/ai-models`, `/admin/ai-pricing/versions`, `/admin/agent-presets`, `/admin/cms`, `/admin/audit-logs/export`, `/admin/impersonation/sessions`). A route outside these two lists ignores the header.
- Mobile: queue nothing offline (MOB-07); the key is created when the user taps submit and kept until a 2xx/4xx arrives.

### 1.8 Optimistic concurrency

`PATCH` bodies of Order, Product, Agent, Conversation, Workspace settings carry `version`; mismatch ⇒ `409 CONFLICT` with `details.current` (full current resource) so the client can merge by section and resubmit `[FIG AGT-04 CONFLIT 409]`.

Platform settings — keys of `PUT /admin/settings/:key` (`SETTING_KEYS`): `limits`, `legal_contacts`, `sensitive_categories`, `cart_reminders` = `{ enabled: boolean, sender: 'platform' | 'ai' }` (PV-DJABER-04 point 7, 31/12/2026 — replaces the paid `{ creditsPerReminder, planOnly }` of 24/12: on / off for every shop and who writes the reminders to a silent customer; both fields required, no other key ⇒ else `422` `fields.value.enabled` / `fields.value.sender`; no row or the shape of 24/12 ⇒ `{ enabled: true, sender: 'platform' }`; a save that turns them off or on or changes the writer while on queues `jobs / cart-reminders-fanout`; 03 PFS-09), `moderation_ai_instructions` = `{ text }` (24/12/2026: what the administrators wrote for the AI reading of the products; trimmed, ≤ 4 000 characters ⇒ else `422 fields.value.text: 'validation.length'`; `''` removes it; no other key; 04 §12), `moderation_policy` = `{ manualReviewAll: boolean, aiReview?: boolean, aiAutoDecide?: boolean }` (D16, 22/12: the two AI keys — absent ⇒ `aiReview` true, `aiAutoDecide` false; booleans only, no other key; `aiAutoDecide: true` with `aiReview: false` ⇒ `422 VALIDATION_ERROR fields.value.aiAutoDecide: 'validation.invalid'`; 04 §12 « AI reading »), and since 22/12 (PV-DJABER-02 D12) `review_links` = `{ facebookUrl, androidUrl, iosUrl }` — each an `https://` address of at most 200 characters or `''` (a key left out is stored `''`; unknown key, other scheme, no host, spaces ⇒ `422 VALIDATION_ERROR fields.value.<name>: 'validation.url'`; too long ⇒ `'validation.length'`). Same permission (`admin.settings.write`; read `admin.settings.read`), motive, version row and audit (`setting.update`) as the other keys; listed by `GET /admin/settings` once saved. Read by the thank-you of a 4 or 5-star order rating (the links that are set are written under it).

Platform settings (ADM-13; 22/12, run PFS-018 — two tabs, the second save undid the first without a word). The save carries what the tab read: `PUT /admin/settings/:key { value, reason, version }`, `PUT /admin/maintenance { …, version }`, `PUT /admin/incident-banner { …, version }` — `version` = `PlatformSettingDto.version` / `MaintenanceDto.version` / `IncidentBannerDto.version` (0 = never saved) — and `PUT /admin/app-versions/:platform { …, updatedAt }` = `AppVersionDto.updatedAt`. Another member saved since ⇒ `409 CONFLICT`, nothing written, `details { changedBy: UserRef | null, changedAt: ISO | null, current }` (`current` = the DTO now stored: `PlatformSettingDto`, `MaintenanceDto`, `IncidentBannerDto`, `AppVersionDto`). For an app version the check comes before the 2FA re-check: a stale force update never asks for a code. `version` / `updatedAt` left out (scripts, older clients) ⇒ no check. Web: the page says « Modifié par {name} {ago} » under the panel, keeps the fields typed, shows the other member's values in the fields left untouched and saves again on the version now read; a dialog says it inline, keeps its fields and a second « Enregistrer » replaces the other version knowingly.

### 1.9 Rate limits (per 02 AUTH-08 + Figma)

| Scope | Limit | Code |
|---|---|---|
| Login | 5 failures / 15 min / IP+email | `RATE_LIMITED` |
| Forgot password, verify resend, public account deletion | 3 / h / email (deletion: 3 / h / IP, plus at most one deletion e-mail per address per 24 h — silent, same 200; none while a sent link is still valid — UX-061) | |
| 2FA verify | 5 / 15 min / mfaToken | |
| Users | 1 200 req / min / user | |
| API keys | 600 req / min / key (`X-RateLimit-Limit/Remaining/Reset` headers) | |
| Playground | 60 turns / h / workspace | `PLAYGROUND_RATE_LIMITED` |
| Page analysis / agent generation | 3 / day / workspace (generation 1 / page / 24 h) | `ANALYSIS_RATE_LIMITED` |
| Channel info sync | 1 / 10 min / channel | `RATE_LIMITED` |
| Shipment sync | 1 / 5 min / shipment | `TRACKING_SYNC_RATE_LIMITED {retryAfter}` |
| Stock recommendations regenerate | 1 / 10 min / workspace | `RECO_RATE_LIMITED` |
| Invitation resend | 60 s cooldown | `RATE_LIMITED` |

### 1.10 Uploads

`POST /uploads` multipart `{ file, kind }` → `{ id, url, mime, size, width?, height? }`. Limits: image ≤ 5 MB (jpeg/png/webp/gif), pdf ≤ 10 MB, audio ≤ 25 MB, csv/xlsx ≤ 5 MB, docx/txt ≤ 5 MB. Errors `UPLOAD_TOO_LARGE {max}`, `UPLOAD_TYPE_INVALID`, `IMAGE_TOO_LARGE`, `IMAGE_TYPE_INVALID`; warning `IMAGE_SMALL {px}` below 600 px. Product images: 10 images per product (`IMAGES_LIMIT`), 5 MB each, min 600 px.

### 1.11 Jobs

`202 { data: { jobId } }` → `GET /jobs/:id` → `JobDto`; WebSocket `job.updated`; `job.finished` / `job.failed` notification. Job results with files expose `resultUrl` (signed, 24 h).

```ts
type JobDto = {
  id: string; kind: JobKind; status: 'queued'|'running'|'done'|'partial'|'failed'|'cancelled';
  progress: number; total: number | null;           // 0–100, or processed/total
  result: unknown | null;                            // per-kind payload (e.g. BulkResult[] for bulk jobs)
  resultUrl: string | null; error: ApiErrorBody | null;
  createdAt: string; updatedAt: string; expiresAt: string | null;
};
```

### 1.12 Role enforcement

Every handler declares `@RequirePermission('<group>.<action>')` (02 §3 + 06 §9) or `@PlatformRole(...)`; the API never relies on the UI hiding a button. "Actions ⌄" menus `[FIG ORD-05 v2]` are built from `GET …/:id` → `actions: ActionDescriptor[]` so that forbidden items are greyed with the right code:

```ts
type ActionDescriptor = { key: string; enabled: boolean; reasonCode?: string; reasonParams?: Record<string, string | number>; primary?: boolean; shortcut?: string };
```

UX-060 (retest 12/11): `reasonParams` carries the values of the reason's placeholders (`TRACKING_SYNC_RATE_LIMITED.retryAfter` in seconds, `from` / `to` status values…); the client shows the reason as a sentence, never the code. An action the state machine does not allow in the current state is **left out** of `actions` (`NOT_OFFERED_REASONS` in `@djaber/shared`: `ORDER_INVALID_TRANSITION`; parcel actions of another parcel state), whatever the member's permission. Money reasons: `ORDER_NOTHING_TO_REFUND` / `ORDER_ALREADY_REFUNDED` (refund), `ORDER_ALREADY_PAID` (record payment, payment link), `ORDER_PAYMENT_LOCKED` only on a closed order — the same codes answer `POST /orders/:id/refunds` and `/payment-link`.

---

## 2. Shared primitives

Every enum union not written inline (`ChannelStatus`, `SubscriptionStatus`, `MemberRole`, `PlatformRole`, `NotificationType`, `CreditAction`, `PaymentMethod`, `PaymentMethodBilling`, `DeliveryStatus`, `MovementType`, `CallResult`, `CashCategory`, `JobKind`, `ReportType`, `TicketCategory`, …) = the Prisma enum of the same name in `prisma-schema.prisma`, values verbatim.

```ts
type Locale = 'fr' | 'ar' | 'en';
type LocalizedText = { fr: string; ar?: string; en?: string };
type Money = number;                       // integer DZD
type Pill<T extends string> = T;           // enum rendered with the Component sheet colours [FIG REF]
type UserRef = { id: string; firstName: string; lastName: string; avatarUrl: string | null };
type ClientRef = { id: string; name: string; phone: string | null; riskLevel: 'normal'|'high'; isPlaceholder: boolean; blocked: boolean; orderCount: number };
type ChannelRef = { id: string; platform: 'facebook'|'instagram'; name: string; avatarUrl: string | null; status: ChannelStatus };
type AgentRef = { id: string; name: string; status: 'draft'|'active'|'paused' };
type ProductRef = { id: string; name: string; sku: string; price: Money; primaryImageUrl: string | null; hasVariants: boolean; trackStock: boolean };
type Address = { wilayaId: number; wilayaName: string; communeId: number | null; communeText: string | null; address: string | null; isStopdesk: boolean; stopdeskId: string | null; stopdeskName?: string | null };
type SourceBadge = { source: 'ai'|'manual'|'mobile'|'api'|'import'; agent?: AgentRef; channel?: ChannelRef; user?: UserRef; apiKeyName?: string; importFileName?: string }; // [FIG ORD-05 v2 SOURCE column]
```

---

## 3. Per-module DTOs

Only the main resources; secondary ones follow the same `XxxDto` / `CreateXxxDto` / `UpdateXxxDto` pattern with the fields of 05.

### 3.1 Auth & account

```ts
type LoginDto = { email: string; password: string; device?: { platform: 'web'|'android'|'ios'; name?: string; appVersion?: string } };
type LoginResult = { accessToken: string; refreshToken?: string /* mobile only */; expiresIn: 900; user: MeDto } | { mfaToken: string };
type MeDto = {
  id: string; email: string; firstName: string; lastName: string; phone: string | null; locale: Locale; avatarUrl: string | null;
  emailVerifiedAt: string | null; totpEnabled: boolean; platformRole: PlatformRole; status: 'active'|'blocked'|'deletion_scheduled';
  ownedWorkspaceId: string | null; prefs: UserPrefs; memberships: { workspaceId: string; name: string; logoUrl: string | null; role: MemberRole; readOnly: boolean }[];
  pendingLegal: { key: 'terms'|'privacy'|'account_deletion'|'content_rules'; version: number; url: string }[];   // D39; same rows as GET /legal/pending
  deletionScheduledAt: string | null;
};
type UserPrefs = { listDensity: 'compact'|'comfortable'; soundOnMessage: boolean; dismissedAnnouncementIds: string[]; reportFavorites: string[] };
type SavedViewDto = { id: string; page: SavedViewPage; name: string; filters: Record<string, unknown>; sort: string | null; columns: string[]; density: 'compact'|'comfortable'|null; isDefault: boolean; isShared: boolean; sharedBy: UserRef | null; readOnly: boolean /* shared by another member: apply / duplicate only */; sharedWith: number /* members other than the author who see a shared view (delete confirmation count, 04 §24); 0 when not shared */; createdAt: string; updatedAt: string };   // GET /me/saved-views?page · POST · PATCH|DELETE /:id · POST /:id/share { isShared? } (LST-03)
type DeletionRequestDto = { id: string; status: 'pending_confirmation'|'grace'|'blocked'|'anonymised'|'cancelled'; requestedAt: string; scheduledAt: string | null; blockedReason: 'ACCOUNT_OWNS_WORKSPACE'|'WORKSPACE_HAS_DEBT'|null; exportUrl: string | null };
type DeviceDto = { token: string; platform: 'android'|'ios'|'web'; appVersion: string; deviceName: string | null; locale: Locale; lastSeenAt: string };   // POST /me/devices (≤ 20 per user, DEVICE_LIMIT {max: 20}; upsert on token) · DELETE /me/devices/:token
type LegalPendingDto = { key: 'terms'|'privacy'|'account_deletion'|'content_rules'; version: number; url: string }[];   // GET /legal/pending · POST /legal/accept { key, version } → 204
```

### 3.2 Workspace & members

```ts
type WorkspaceDto = {
  id: string; name: string; slug: string; logoUrl: string | null; phone: string | null; address: string | null; senderWilayaId: number | null;
  locale: Locale; timezone: string; stockMode: 'simple'|'advanced'; onboardingStep: number; freeDeliveryThreshold: Money | null;
  autoPauseOnManualReply: boolean; handoffReminderMin: number; onlinePaymentEnabled: boolean; autoSendToCourier: boolean; defaultCourierAccountId: string | null;
  targetMarginPct: number; systemMessages: Record<'handoff'|'out_of_hours'|'out_of_stock'|'welcome', LocalizedText>;   // R-G; defaults seeded at creation
  status: 'active'|'suspended'|'deletion_scheduled'; suspendReason: 'fraud'|'unpaid'|'content'|'owner_request'|'other'|null; suspendNote: string | null /* the admin's detail, only while suspended */; deletionScheduledAt: string | null;
  trustLevel: 'new'|'standard'|'trusted'|'watch';                                   // D36, D52
  safetyRules: { riskAfterReturns: number; autoBlockEnabled: boolean /* default false: the auto-block rule is OFF until switched on */; autoBlockAfterUncollected: number /* its threshold, ≥ 1, default 3 */; handoffOnRisk: boolean }; blockedWords: string[]; // D37
  billingInfo: { companyName?: string; nif?: string; address?: string } | null;
  plan: { slug: string; name: string; limits: PlanLimits; usage: PlanUsage; periodEnd: string; status: SubscriptionStatus };
  version: number;
};
type PlanLimits = { maxPages: number; maxAgents: number; maxProducts: number; maxConversationsPerMonth: number; maxMembers: number; maxApiKeys: number; maxWebhooks: number; monthlyCredits: number; features: string[] }; // -1 = unlimited
type PlanUsage = { pages: number; agents: number; products: number; conversationsThisMonth: number; members: number; creditsUsed: number };
type MemberDto = { id: string; user: UserRef & { email: string }; role: MemberRole; readOnly: boolean; joinedAt: string; lastSeenAt: string | null };
type InvitationDto = { id: string; email: string; role: MemberRole; sentAt: string; expiresAt: string; resendAvailableAt: string };
```

### 3.3 Channels & inbox

```ts
type ChannelStatus = 'active'|'paused'|'pending_review'|'needs_reconnect'|'disabled'|'disconnected';
type ChannelDto = {
  id: string; platform: 'facebook'|'instagram'; externalId: string; name: string; avatarUrl: string | null; followersCount: number | null;
  status: ChannelStatus; pausedReason: 'manual'|'plan'|null; parentChannelId: string | null; agent: AgentRef | null; icebreaker: string | null;
  reviewInvite: { enabled: boolean; text: string | null; url: string | null }; // PV-DJABER-04 point 3: url = Facebook reviews tab / Instagram profile, null when none
  counts: { conversations: number; active: number; needsHuman: number; unread: number; messages7d: number; inbound7d: number; productsInScope: number };
  health: { webhookSubscribed: boolean; tokenValid: boolean; tokenCheckedAt: string | null; permissions: Record<string, 'granted'|'pending'|'missing'>; lastInboundAt: string | null; lastSyncAt: string | null };
  connectedAt: string; connectedBy: UserRef; actions: ActionDescriptor[];
};
type ConversationListItemDto = {
  id: string; channel: ChannelRef; client: ClientRef; status: 'active'|'needs_human'|'resolved'|'archived'; aiPaused: boolean; agent: AgentRef | null;
  pageHasAgent: boolean;                                                                // an agent is linked to the page: pauseAi / resumeAi descriptors refused with `CONVERSATION_NO_AGENT` otherwise (unless `agent` answered it)
  assignee: UserRef | null; unreadCount: number; lastMessageAt: string; lastMessagePreview: string; lastMessageDirection: 'in'|'out';
  within24h: boolean; lastAiIntent: AiIntent | null; language: string | null; handoffReason: string | null; blocked: boolean; cart: { items: number; recapShownAt: string | null; orderId: string | null } | null;
};
type MessageDto = {
  id: string; direction: 'in'|'out'; type: MessageType; author: 'customer'|'ai'|'human'|'system'; authorUser: UserRef | null; agent: AgentRef | null;
  text: string | null; attachments: { type: string; url: string; mime: string; size: number; caption?: string; width?: number; height?: number; durationSec?: number }[];
  transcript: string | null; transcriptStatus: 'pending'|'done'|'failed'|'too_long'|null;
  payload: { cards?: { productId: string; name: string; price: Money; imageUrl: string | null; variants?: string }[]; postback?: string; quickReplies?: string[]; system?: { kind: string; params: Record<string, unknown> } } | null;
  sentAt: string; deliveryStatus: 'pending'|'sent'|'failed'|'skipped_window'; error: string | null; aiRunId: string | null; customerReaction: 'like'|'dislike'|null;
};
type SendMessageDto = { text?: string; uploadId?: string; quickReplyId?: string };    // Idempotency-Key required
type ConversationCounts = { all: number; active: number; needs_human: number; resolved: number; archived: number; unread: number; blocked: number };
```

### 3.4 Agents & AI

```ts
type AgentDto = {
  // owner request 11/11 — names approved by a moderator (approved* = what the AI uses; agent_name items, 04 §12)
  nameReview?: { status: 'pending' | 'approved' | 'rejected'; approvedName: string | null; approvedDisplayName: string | null; reason: string | null };
  id: string; name: string; description: string | null; status: 'draft'|'active'|'paused'; pausedReason: 'manual'|'plan'|null; isActive: boolean;
  personality: 'professional'|'friendly'|'casual'|'technical'; customInstructions: string; productCardTemplate: string | null; closingInstructions: string | null; humanHandoffRules: string | null;
  model: { id: string; label: string; provider: string }; temperature: number; maxTokens: number; responseDelaySec: number;   // model/temperature/maxTokens are read-only (R-H: assigned by AiRoute + preset)
  sellAllProducts: boolean; productCount: number; imageRecognition: boolean; voiceTranscription: boolean;
  channels: ChannelRef[]; preset: { key: string; name: string; version: number; updateAvailable: number | null } | null;
  currentVersion: number; lastActiveAt: string | null; scheduledActivateAt: string | null; wizardStep: number | null;
  wizard: AgentWizardFields | null;                                                     // 05 §15, D54: the structured Agent columns, compiled server-side into customInstructions / humanHandoffRules at every save
  metrics30d: { conversations: number; handledWithoutHuman: number; orders: number; confirmedPct: number; delivered: number; avgLatencyMs: number; p95LatencyMs: number; credits: number; satisfaction: { score: number; votes: number } | null };
  pendingInsights: number; version: number; actions: ActionDescriptor[];
};
type AgentWizardFields = {
  displayName: string | null; avatarMode: 'page'|'upload'|'initials'; avatarUrl: string | null;
  languages: ('darija'|'arabizi'|'fr'|'ar'|'kabyle'|'en')[]; defaultLanguage: string | null; tone: 'warm'|'professional'|'casual'|'premium'|null; formality: 'follow_customer'|'tu'|'vous'|null; emojiLevel: 'none'|'moderate'|'many'|null;
  catalogScope: 'all'|'categories'; scopeCategoryIds: string[]; outOfStockBehavior: 'say_unavailable'|'suggest_alternative'; showMissingVariants: boolean;
  policies: { delivery?: string; payment?: string; returns?: string; hours?: string }; faqCount: number;
  capabilities: { replyText: boolean; imageRecognition: boolean; voiceTranscription: boolean; takeOrders: boolean; quoteDelivery: boolean; crossSell: boolean };
  orderFields: { key: 'product'|'quantity'|'name'|'phone'|'wilaya'|'commune'|'address'|'phone2'|'note'; required: boolean; locked: boolean }[];
  maxQtyPerOrder: number | null; maxAmountPerOrder: Money | null; riskyClientBehavior: 'take_and_flag'|'handoff'; recapMode: 'always'|'when_unsure';
  handoffRules: { kind: 'human_request'|'refund'|'complaint'|'anger'|'3_unclear'|'off_topic'|'over_limits'|'risky_client'|'keyword'; enabled: boolean }[]; handoffKeywords: string[];
  businessHours: { from: string; to: string; days: number[] } | null;               // handoff / out-of-hours texts = Workspace.systemMessages (R-G)
};
type UpdateAgentDto = Partial<Omit<AgentDto, 'id'|'metrics30d'|'actions'|'channels'|'model'|'temperature'|'maxTokens'>> & { channelIds?: string[]; productIds?: string[]; step?: 1|2|3|4|5; version: number; note?: string };
type AgentVersionDto = { version: number; createdAt: string; createdBy: UserRef; note: string | null; source: string; isCurrent: boolean };
type AgentReadinessDto = { ready: boolean; checks: { key: string; ok: boolean; label: string; count?: number; link?: string }[] };
// full-test 15/11: + `hourlyUsed` (turns of the workspace this hour), `systemMessages`; 429 PLAYGROUND_RATE_LIMITED carries `params.retryAfter`
// (seconds left in the hour). Shared link: `POST /agent-test/:token/messages { text, history?, sessionId?, turnKey? }` → `{ reply, cards,
// systemMessages }`, the turns count in the workspace's 60 / h; `GET /agent-test/:token` → `agentName` = the moderated name or ''.
// Journey retest R10-1: `POST /agents/:id/test` and `POST /agent-test/:token/messages` take an optional `turnKey` ([A-Za-z0-9-]{8,64}):
// the same key sent again (the page re-asks when no answer came) returns the same turn — never a second run, counted once — and every
// answer carries the header `Server-Timing: queue;dur=<ms>, total;dur=<ms>[, replay]`.
// Journey re-run J04r-6 / AI-CHAT-11 (18/11): `GET /agents/:id/test/usage` (`agents.test`) → `{ used, limit, retryAfter }` — the workspace's
// test turns of this hour (playground + shared links), read when the playground opens; `retryAfter` = seconds left in the hour once
// `used = limit`, else null. Nothing is counted by this read.
// `AgentReadinessCheck` + `total?` (policies n / 4); `POST /agents/bulk/pause|resume` per-item message for « not active / not paused ».
type PlaygroundTurnDto = { reply: string; status: 'OK'|'UNCLEAR'|'UNKNOWN'|'HANDOFF'; intent: AiIntent; confidence: number; model: string; tokens: { input: number; output: number }; latencyMs: number; toolCalls: { name: string; args: unknown; result: unknown; simulated: boolean }[]; cards: ProductRef[]; creditsInProd: number; language: string; promptPreview: string[] };
type AgentInsightDto = { id: string; type: 'unclear'|'unknown_topic'|'handoff'|'error'; customerMessage: string; aiResponse: string | null; detail: string | null; conversationId: string; messageId: string | null; status: 'pending'|'resolved'|'dismissed'; topicKey: string | null; occurrences: number; channel: ChannelRef; createdAt: string };
type AiRunDto = { id: string; kind: string; status: string; intent: AiIntent | null; model: string; provider: string; usedFallback: boolean; tokens: { input: number; output: number }; latencyMs: number | null; confidence: number | null; credits: number; toolCalls: { name: string; args: unknown; result: unknown }[]; error: string | null; startedAt: string };
```

### 3.5 Catalogue & stock

```ts
type ProductListItemDto = {
  id: string; sku: string; name: string; category: { id: string; name: string; color: string } | null; unit: { id: string; abbreviation: string } | null;
  price: Money; oldPrice: Money | null; costPrice: Money | null; marginPct: number | null; trackStock: boolean; sellOutOfStock: boolean /* orders accepted at zero stock, PV 22/10 */; stock: number | null; minStock: number; stockState: 'ok'|'low'|'out'|'untracked';
  hasVariants: boolean; variantSummary: string | null; isActive: boolean; archived: boolean; primaryImageUrl: string | null;
  aiState: 'proposed'|'excluded'; moderation: { status: 'not_required'|'pending'|'approved'|'rejected'|'appealed'; etaLabel?: string; reason?: string } | null; // [FIG MOD list pills]
  rating: { average: number; count: number } | null; // PV-DJABER-04 point 6 « Évaluation »: average (one decimal) of the rated orders holding the product, and their number; null without one
  updatedAt: string; actions: ActionDescriptor[];
};
type ProductDto = ProductListItemDto & {
  description: string | null; weightGrams: number | null; keywords: string[]; images: { id: string; url: string; width: number; height: number; isPrimary: boolean; altText: string | null; moderationFlag: string | null }[];
  variants: VariantDto[]; stockDetail: { total: number | null; reserved: number; availableForAi: number; lastInventoryAt: string | null }; // `stock` stays the number of ProductListItemDto
  pricing: { weightedCost: Money | null; expensesPerUnit: Money; trueCost: Money | null; marginDzd: Money | null; marginPct: number | null; sales30d: { units: number; revenue: Money } }; // sales30d = delivered orders (deliveredAt) + completed counter sales (soldAt), reports' « 30 j » period (04 §4, J14-10)
  agents: AgentRef[]; mentions30d: { conversations: number; orders: number }; moderationDetail: ModerationDetailDto | null; version: number;
};
type VariantDto = { id: string; name: string; sku: string | null; attributes: Record<string, string>; price: Money; costPrice: Money | null; stock: number; minStock: number; isActive: boolean; stockState: 'ok'|'low'|'out'; reserved?: number; rating?: { average: number; count: number } | null }; // `rating` (PV-DJABER-04 point 6): `GET /products/:id` only — the rated orders holding that variant. `reserved`: `GET /products/:id` only — units of the variant held by `new` orders (0 for a product sold beyond its stock); client row 95
type ModerationDetailDto = { status: string; submittedAt: string; decidedAt: string | null; decision: string | null; merchantMessage: string | null; rejectedFields: string[]; rules: string[]; history: { at: string; status: string; actor: 'system'|'moderator'|'merchant'|'ai'; note: string | null }[]; appeal: { status: 'available'|'used'|'expired'; deadlineAt: string | null; decision: string | null } };
// reason: in ⇒ restock|initial|inventory|correction|other; out ⇒ breakage|loss|inventory|correction|other; set ⇒ any (else 422 fields.reason)
type StockAdjustmentDto = { productId: string; variantId?: string; type: 'in'|'out'|'set'; quantity: number; reason: 'restock'|'breakage'|'loss'|'initial'|'inventory'|'correction'|'other'; note?: string; force?: boolean };
type StockMovementDto = { id: string; product: ProductRef; variant: { id: string; name: string } | null; type: MovementType; quantity: number; before: number; after: number; unitCost: Money | null; value: Money | null; /* PV-DJABER-03 D11: purchase price of one unit when the movement was written; value = quantity × unitCost (signed), null when unknown */ reason: string | null; note: string | null; reference: { type: string; id: string; label: string } | null; actor: UserRef | null; createdAt: string };
type InventoryCountDto = { id: string; number: string; scope: 'all'|'category'|'alerts_only'; categoryId: string | null; status: 'draft'|'counting'|'validated'|'cancelled'; blockCounterSales: boolean; lines: { productId: string; variantId: string | null; name: string; expectedQty: number; countedQty: number | null; difference: number; differencePct: number; note: string | null }[]; summary: { lines: number; discrepancies: number; value: Money }; startedBy: UserRef; startedAt: string; validatedAt: string | null };
type BulkPriceDto = { ids: string[]; op: 'increase'|'decrease'|'set'; value: number; unit: 'percent'|'dzd'; roundUpTens?: boolean; applyToVariants?: boolean; preview?: boolean };
type StockRecommendationDto = { id: string; type: 'restock'|'stockout_imminent'|'promote'|'price'|'supplier'|'agent'; priority: 'high'|'medium'|'low'; status: string; title: string; body: string; rule: string; suggestedAction: { kind: string; label: string; params: Record<string, unknown> }; product: ProductRef | null; supplier: { id: string; name: string } | null; agent: AgentRef | null; estimatedValue: Money | null; generatedAt: string; snoozedUntil: string | null }; // GDS-10, /stock-recommendations*
```

### 3.6 Clients

```ts
type ClientListItemDto = ClientRef & { phone2: string | null; source: 'manual'|'ai'|'import'|'api'; totalSpent: Money; lastOrderAt: string | null; tags: string[]; channels: ChannelRef[]; quality: ('placeholder'|'no_phone'|'no_address'|'duplicate')[]; createdAt: string; actions: ActionDescriptor[] };
type ClientDto = ClientListItemDto & { email: string | null; notes: string | null; addresses: (Address & { id: string; isDefault: boolean })[]; metrics: { orders: number; spent: Money; ordersSpent: Money; sales: number; salesSpent: Money; salesDue: Money /* Σ total − amountPaid of the completed counter sales, journeys 16/11 J06-5 */; returns: number; returnPct: number; cancels: number; conversations: number }; mergedFrom: { id: string; name: string; at: string }[]; recentOrders: OrderListItemDto[]; conversations: ConversationListItemDto[] };
type MergeClientsDto = { keepId: string; mergeId: string };
```

### 3.7 Orders

```ts
type OrderStatus = 'new'|'confirmed'|'preparing'|'shipped'|'delivered'|'cancelled'|'returned';
type OrderListItemDto = {
  id: string; number: string; orderedAt: string; client: ClientRef; source: SourceBadge; assignee: UserRef | null;
  items: { name: string; variant: string | null; qty: number }[]; itemCount: number; total: Money; amountPaid: Money; remaining: Money;
  status: OrderStatus; confirmationStatus: 'pending'|'no_answer'|'confirmed'|'rejected'|'wrong_number'|'callback'; callAttempts: number; callbackAt: string | null;
  paymentStatus: 'unpaid'|'partial'|'paid'|'pending_link'|'refunded'; paymentMethod: PaymentMethod; deliveryStatus: DeliveryStatus; shipment: { provider: string; trackingNumber: string | null; status: ShipmentStatus; stale: boolean } | null;
  wilaya: { id: number; name: string } | null; isStopdesk: boolean; riskLevel: 'normal'|'high'; channel: ChannelRef | null; conversationId: string | null; labelPrintedAt: string | null; actions: ActionDescriptor[];
  rating: number | null; // PV-DJABER-04 point 5 « Évaluation »: the 1–5 rating the customer gave after delivery (D5); null = none
};
type OrderDto = OrderListItemDto & {
  clientName: string; clientPhone: string; clientPhone2: string | null; address: Address | null; items: OrderItemDto[];
  subtotal: Money; discount: Money; tax: Money; deliveryFee: Money; courierCost: Money | null; deliveryOutOfPocket: Money | null; /* D10: courierCost − deliveryFee; negative = the shop keeps the difference; null while courierCost is null */ returnFee: Money | null; feeExplanation: string; // "GRILLE SÉTIF · DOMICILE 400 → OFFERTE"
  notes: string | null; cancelReason: string | null; cancelNote: string | null;
  payments: PaymentEntryDto[]; paymentLink: { url: string; status: string; expiresAt: string } | null;
  calls: { id: string; user: UserRef; result: CallResult; callbackAt: string | null; notes: string | null; calledAt: string }[];
  history: { at: string; effectiveAt: string | null; actor: { type: string; name: string }; field: string; from: string | null; to: string; reason: string | null }[]; // journey J05r-5: a date value (`callbackAt`) is always the ISO instant, never a localized text — the clients format it; `assigneeId` values are the member's name
  shipments: ShipmentDto[]; orderNotes: { id: string; author: UserRef; body: string; createdAt: string }[]; sheetsSynced: boolean;
  confirmedAt: string | null; shippedAt: string | null; deliveredAt: string | null; cancelledAt: string | null; version: number;
  review: { rating: number | null; askedAt: string | null; pending: boolean; answeredAt: string | null } | null; // PV-DJABER-02 D5: null until asked (or kept for the next message)
};
type OrderItemDto = { id: string; product: ProductRef; variantId: string | null; productName: string; variantName: string | null; sku: string | null; unitPrice: Money; costPrice: Money | null; quantity: number; discount: Money; total: Money; stockWarning: 'last_unit'|'insufficient'|'backorder'|null };  // on what is left once this order has its units (a `new` order only reserves); `backorder` = sold beyond stock (J02-6)
type CreateOrderDto = {
  client: { id: string } | { name: string; phone: string; phone2?: string; email?: string };
  items: { productId: string; variantId?: string; quantity: number; unitPrice?: Money; discount?: Money }[];
  delivery?: { wilayaId: number; communeId?: number; communeText?: string; isStopdesk: boolean; stopdeskId?: string; address?: string; deliveryFee?: Money /* Admin+ override */ };
  paymentMethod: PaymentMethod; amountPaid?: Money; discount?: Money; notes?: string; status: 'new'|'confirmed'; orderedAt?: string; conversationId?: string; assigneeId?: string;
};
type OrderStatusChangeDto = { to: OrderStatus; reason?: string; note?: string; effectiveAt?: string; amountCollected?: Money; restoreStock?: boolean; returnFee?: Money; notifyCustomer?: boolean; version: number };
type CallLogDto = { result: CallResult; callbackAt?: string; notes?: string };
type PaymentEntryDto = { id: string; amount: Money; method: PaymentMethod; reference: string | null; note: string | null; paidAt: string; createdBy: UserRef; collectedAtDelivery?: boolean /* order payments, journey J05r-2: the cash collected at the door when the order was delivered — shown « COD » as in the Caisse and the reports (`cashDisplayMethod`); a deposit stays « Espèces » */ };
type OrderStatsDto = { total: number; toConfirm: number; noAnswer: number; uncalledOver2h: number; confirmedNotSent: number; inTransit: number; staleOver5d: number; delivered30d: number; deliveredPct30d: number; returns: number; revenue30d: Money; sourceMix: { ai: number; manual: number; mobile: number; api: number; import: number } }; // [FIG ORD-05 v2 KPIs]
type ExportOrdersDto = { scope: 'selection'|'filter'|'all'; ids?: string[]; format: 'csv'|'xlsx'|'pdf'; columns: 'standard'|'all'; includeItems?: boolean; courierFormat?: 'zrexpress' };
```

### 3.8 Delivery

```ts
type ShipmentStatus = 'pending'|'sent'|'picked_up'|'in_transit'|'out_for_delivery'|'delivered'|'failed'|'returned'|'cancelled'|'stale';
type ShipmentDto = {
  id: string; orderId: string; orderNumber: string; client: ClientRef; provider: 'manual'|'zrexpress'|'ecotrack'|'yalidine'; courierAccount: { id: string; displayName: string } | null;
  status: ShipmentStatus; trackingNumber: string | null; labelUrl: string | null; publicTrackingUrl: string; codAmount: Money; weightKg: number | null; contentSummary: string | null;
  address: Address; courierCost: Money | null; failureReason: 'address'|'unreachable'|'refused'|'damaged'|'other'|null; deliveryAttempts: number; lastError: string | null;
  lastSyncedAt: string | null; syncAvailableAt: string | null; portalUrl: string | null; events: { at: string; rawStatus: string; mappedStatus: ShipmentStatus | null; description: string | null; location: string | null; source: string; actor: UserRef | null }[];
  createdAt: string; actions: ActionDescriptor[];
};
type CreateShipmentDto = { courierAccountId?: string; wilayaId: number; communeId?: number; communeText?: string; address?: string; isStopdesk: boolean; stopdeskId?: string; codAmount?: Money; weightKg?: number; contentSummary?: string };
type DeliveryOverviewDto = { toSend: number; pendingPickup: number; inTransit: number; staleOver5d: number; failedToday: number; delivered30d: number; deliveredPct30d: number; returned30d: number; returnedPct30d: number; avgDays: number | null; byCourier: { provider: string; sent: number; delivered: number; failed: number; returned: number; avgDays: number | null; codCollected: Money }[] };
type CourierAccountDto = { id: string; provider: 'zrexpress'|'ecotrack'|'yalidine'; displayName: string; baseUrl: string; isActive: boolean; isDefault: boolean; sender: { name: string | null; phone: string | null; address: string | null; wilayaId: number | null }; capabilities: { parcel: boolean; tracking: boolean; label: boolean; rates: boolean; stopdesk: boolean; cancel: boolean; retry: boolean }; lastTest: { at: string; ok: boolean; latencyMs: number | null; error: string | null } | null; stats: { sent: number; failed30d: number; activeShipments: number }; credentialsSet: true };
type FeeRuleDto = { wilayaId: number; code: string; nameFr: string; nameAr: string; homePrice: Money; stopdeskPrice: Money; returnPrice: Money; isActive: boolean; source: 'default'|'custom'; courierCost: Money | null; courierStopdeskCost: Money | null; outOfPocket: { home: Money | null; stopdesk: Money | null } };
// PV-DJABER-03 D10: courierCost / courierStopdeskCost = cached home / office rate of the shop's default courier (active), else null; outOfPocket = courier rate − grid price per price
// (negative = the shop keeps the difference; null without a rate, on a wilaya not served, and for an office price of 0). Returned by GET /delivery/fees, PUT and DELETE /delivery/fees/:wilayaId.
type FeeQuoteDto = { fee: Money; base: Money; free: boolean; reason: string; courierCost: Money | null; wilayaServed: boolean };
```

**M6 additions** (zod schemas and view types in `packages/shared/src/schemas/delivery.ts`; names there are the wire names):

- `ShipmentDto` also carries `error: { code, field, message } | null` (courier validation field), `lastEventAt`, `noMovement` ("Sans mouvement"), `returnPending` (courier return not yet confirmed), `returnStock: 'restored'|'not_restored'|null` (DLV-048, 20/12: what the return of the order did to the stock, read from the stock journal — null when not returned or when no tracked unit was taken; on `GET /orders/:id` shipments and `GET /shipments/:id`), `failureHandled: 'delivered'|'cancelled'|'returned'|null` (UX-064: a `failed` parcel whose order was closed meanwhile — not a failure to handle; also on the `GET /shipments` row `shipment`), `labelSource: 'courier'|'djaber'`; `labelUrl` is always null (labels through `GET /shipments/:id/label`); `actions` = `sync, label, retry, retry_delivery, change_courier, cancel, mark_failed, mark_delivered, mark_returned, open_order, call_client`.
- EcoTrack companies (PV-DJABER-02 D8, 22/12): `POST /delivery/couriers` with `provider: 'ecotrack'` and no `displayName` names the account after the delivery company of `credentials.baseUrl` (shared catalogue `ECOTRACK_COMPANIES` / `ecotrackCompanyOf(baseUrl)`: « Anderson » for `https://anderson.ecotrack.dz`, « DHD », « Conexlog » …), « EcoTrack » for an EcoTrack host outside the catalogue; `PATCH /delivery/couriers/:id` with `credentials.baseUrl` of another company renames the account the same way when its name was still the default one (« EcoTrack » or the former company's name) and no new `displayName` is sent — a name the shop typed stays. No field added to the DTOs: clients read the company from `baseUrl` with the shared lookup. Accepted hosts unchanged (`ECOTRACK_URL_RE`).
- `CourierAccountDto` also carries `credentialHints` (masked `••••3f9a`, EcoTrack `baseUrl` in clear), `webhookUrl`, `webhookSecretSet`, `createdAt`, `updatedAt`, `actions`; `capabilities` adds `webhook`, `batchTrack`. `GET /delivery/couriers/providers` → `CourierProviderView[]` (per-provider fields, `labelSource`; `manual` = "Livraison propre", `account: false`). Create body = discriminated union on `provider` (`credentials` = `{ token, key }` | `{ baseUrl, token }` | `{ apiId, apiToken }`, + `displayName?`, `isDefault?`, `isActive?`, `sender?`, `webhookSecret?`); ZR Express: `credentials` = `{ apiKey, tenantId }` (new platform, account `baseUrl` = `https://api.zrexpress.app`) or `{ token, key }` (Procolis, `baseUrl` ''); `CourierAccountDto.platform` = `app` | `procolis` for ZR Express, `yalidine` | `guepex` for Yalidine, `ecotrack` | `noest` for EcoTrack (22/12: NOEST = `credentials { token, userGuid }`, account `baseUrl` `https://app.noest-dz.com`, default `displayName` « NOEST »; the EcoTrack entry of `/providers` adds `platforms[]`, `ecotrack` first; new keys stay on the account's platform), capabilities per platform; the ZR entry of `/providers` adds `platforms[]` (`app` first) with their own fields / capabilities / `labelSource`. Yalidine (03/12): create body `platform?: 'yalidine'|'guepex'` (Guepex = the same API on `api.guepex.app`, account `baseUrl` `https://api.guepex.app`, default `displayName` « Guepex »); the Yalidine entry of `/providers` adds `platforms[]` (`yalidine` first, same fields); `PATCH /delivery/couriers/:id` `platform?` moves a Yalidine account's saved keys to the other host (`409 COURIER_HAS_ACTIVE_SHIPMENTS {count}` while parcels are in flight; `422 VALIDATION_ERROR fields.platform` on another provider; `409 CONFLICT` when the shop already has an account on that host). `POST /delivery/couriers/:id/test` → `CourierTestResultView` (200 also when the test fails: `ok:false`, `error: COURIER_CREDENTIALS_INVALID|COURIER_UNAVAILABLE`); Yalidine (03/12): keys refused on the account's host are tried once on the other host — accepted there, the account moves to it (same rules as `PATCH platform`: not under parcels in flight, not onto a host the shop already has an account on) and `hostSwitched` = `yalidine` | `guepex` (else null). `PATCH platform` renames a default name (« Yalidine » ⇄ « Guepex ») also when the body repeats the unchanged name.
- `POST /orders/:id/shipments` → **202** `{ data: ShipmentDto }` (`pending`); body adds `note?`. `POST /shipments/bulk { orderIds, courierAccountId?, weightKg? }` → 202 `{ data: { jobId } }`, `Job.result = { results: BulkSendRowResult[], ok, failed, queued }`. `POST /shipments/bulk/sync { ids }` → 202 job; `POST /shipments/bulk/ship-manual { ids }` (order ids) → bulk results.
- `POST /shipments/:id/cancel { then: confirmed|cancelled, reason?, note? }` → 200 (not created yet / manual) or 202 (courier asked by the worker); `retry`, `retry-delivery`, `change-courier`, `sync` → 202 `{ data: ShipmentDto }`; `mark-failed { reason, note? }`, `mark-delivered { amountCollected?, reason?, deliveredAt?, notifyCustomer? }`, `mark-returned { reason?, restoreStock, returnFee?, note? }` → 200 (`returnFee` omitted here and on `POST /orders/:id/return` ⇒ the grid `returnPrice` for a courier parcel, 0 for a self-delivered one — journey J08r-3). `PATCH /workspace freeDeliveryThreshold`: integer 1…100 000 000 or `null` (off); 0 / decimal / string ⇒ 422 `validation.price` (J08r-1).
- `GET /shipments/:id/label?format=a6|thermal|a5&source=auto|djaber` → `{ url, fileName, size, source, format, expiresAt }` (+ `meta.warnings: LABEL_UNAVAILABLE` for couriers without labels); `POST /shipments/labels { orderIds?|shipmentIds?, format, markPrinted }` → 202 job (`LabelsJobResult`: `count, pages, skipped[{ id, code: SHIPMENT_NOT_CREATED|NOT_FOUND }], courierLabels, djaberLabels`); `POST /products/bulk/labels { ids, copies?, withPrice?, includeVariants? }` → 202 job.
- `GET /shipments` (`ShipmentsQuery` + `courierAccountId`, `ids`; sort `lastEventAt|lastSyncedAt|createdAt|orderNumber`, default `-lastEventAt`) → `DeliveryRowView[]` (one row per order with its latest parcel; `shipment.syncAvailableAt` = end of the « Actualiser » wait, like `ShipmentView.syncAvailableAt`, and the row's `sync` descriptor carries `TRACKING_SYNC_RATE_LIMITED {retryAfter}` during it — UX-056 leftovers); tabs = `DELIVERY_TABS` presets. `GET /delivery/overview` → `{ kpis: DeliveryOverviewDto, tabs, failures[], stale[], couriers: { active, defaultId } }`.
- `GET /delivery/rates?courierAccountId&wilayaId?&stopdesk?` → `{ courierAccountId, provider, rates[{ wilayaId, homePrice, stopdeskPrice, price, fetchedAt }], fetchedAt, stale, refreshing, supported }`; `POST /delivery/fees/copy-from-courier { courierAccountId, wilayaIds?, dryRun? }` → `{ rows[{ wilayaId, nameFr, before, after, changed }], missing, written, dryRun, refreshing }`.
- Shop options (owner decision 21/12/2026, 03 §20 SET « Options de la boutique »): `WorkspaceDto.options: ShopOptions` — always complete, the defaults filled in (`packages/shared` `schemas/shop-options.ts`: `reservedStockRemoval`, `unfinishedOrderRows`, `delayNotice`, `suggestionCount`, `packOffer`, `outOfStockInList`, `shippedWhen`, `autoSendScope`, and since 22/12 `courierQuestion` = `office` (default) · `off` · `always`, PV-DJABER-03 D6 / D9). `PATCH /workspace { options: Partial<ShopOptions>, version? }` (`workspace.settings`): the keys given are saved over the shop's current choices, the others stay; an unknown key or choice → `422 VALIDATION_ERROR`; the same choices again are no change (no version bump); stale `version` → `409 CONFLICT` with `details.current.options`; audited as `workspace.update`. Stored in `Workspace.options` (JSON, migration `20261221100000_shop_options`); services read it through `completeShopOptions` / `shopOptionsOf`.
- `PATCH /workspace` accepts `autoSendToCourier` (D9).
- Shop phone (PV Djaber 28/12 point 3, 31/12/2026): `POST /workspaces` accepts `phone` (DZ number, normalised; an invalid one ⇒ 422 `fields.phone = validation.phone`); `PATCH /workspace { phone: null }` ⇒ 422 `fields.phone = validation.required` (changeable, never removed). `WorkspaceDto.phone: string | null` — null only for a shop created before the rule, at sign-up or by the back office; the web then asks owner / admins for it (`ShopPhoneGate`). WS `courier.updated { id, reason }` (account created / updated / deleted / rates).

### 3.9 GDS (suppliers, purchases, sales, cash)

```ts
type PurchaseDto = { id: string; number: string; supplier: { id: string; name: string } | null; status: 'draft'|'pending'|'partial'|'received'|'cancelled'; supplierInvoiceRef: string | null; items: { id: string; product: ProductRef; variantId: string | null; productName: string; variantName: string | null; quantity: number; receivedQty: number; unitCost: Money; total: Money }[]; subtotal: Money; tax: Money; shippingCost: Money; total: Money; amountPaid: Money; paymentStatus: 'unpaid'|'partial'|'paid'; paymentMethod: PaymentMethod | null; payments: PaymentEntryDto[]; purchasedAt: string; expectedAt: string | null; receivedAt: string | null; late: boolean; notes: string | null; createdBy: UserRef; actions: ActionDescriptor[] };
type ReceivePurchaseDto = { items: { id: string; receivedQty: number; unitCost?: Money }[]; receivedAt?: string; supplierInvoiceRef?: string; paymentNow?: { amount: Money; method: PaymentMethod } };
type SaleDto = { id: string; number: string; client: ClientRef | null; status: 'draft'|'completed'|'cancelled'; items: { product: ProductRef; variantId: string | null; productName: string; variantName: string | null; quantity: number; unitPrice: Money; discount: Money; total: Money }[]; subtotal: Money; discount: Money; tax: Money; total: Money; amountPaid: Money; remaining: Money; paymentStatus: 'unpaid'|'partial'|'paid'; paymentMethod: PaymentMethod; payments: PaymentEntryDto[]; seller: UserRef; soldAt: string; cancelReason: string | null; actions: ActionDescriptor[] };
type CreateSaleDto = { clientId?: string; items: { productId: string; variantId?: string; quantity: number; unitPrice?: Money; discount?: Money }[]; discount?: Money; tax?: Money; paymentMethod: PaymentMethod; amountPaid: Money; notes?: string; status?: 'draft'|'completed' };
type CashTransactionDto = { id: string; type: 'income'|'expense'; amount: Money; category: CashCategory; method: 'cash'|'ccp'|'card'|'transfer'|'other'; description: string | null; reference: { type: string; id: string; label: string } | null; date: string; isAutomatic: boolean; locked: boolean; lockReason: 'CAISSE_EDIT_AUTOMATIC'|'CASH_DAY_CLOSED'|null; balanceAfter: Money; createdBy: UserRef | null; proofUrl: string | null };
type CashClosingDto = { day: string; openingBalance: Money; income: Money; expense: Money; closingBalance: Money; closed: boolean; closing: { id: string; theoreticalBalance: Money; countedBalance: Money; difference: Money; note: string | null; closedBy: UserRef; closedAt: string; reopenedBy: UserRef | null; reopenedAt: string | null } | null };   // GET /cash/days (one row per day, open and closed) · POST /cash/days/:day/reopen { reason }
type CloseCashDto = { day: string; countedBalance: Money; note?: string };   // POST /cash/close (Idempotency-Key required); note required when difference ≠ 0
```

**M7 additions** (zod schemas and view types in `packages/shared/src/schemas/gds.ts` and `recommendations.ts`; names there are the wire names):

- Suppliers: `SupplierListItemView` (`purchaseCount`, `purchases12m { count, total }`, `totalSpent` (cancelled and drafts excluded), `balance`, `lastPurchaseAt`, `actions`) / `SupplierView` (+ `terms`, `paymentTermsDays`, `avgLeadDays`, `leadDaysMeasured`, `productCount`, `recentPurchases`). `POST /suppliers/:id/payments` → `{ supplier, allocations[{ purchaseId, number, amount }] }`.
- Purchases: `PurchaseDto` above + `units { ordered, received }`, `remaining`, `items[].remainingQty`, `cancelReason`, `cancelledAt`, `movementCount`, `receipts[{ at, units }]` (journeys 16/11 J07-11; a cancelled purchase with received units keeps `remaining` > 0 and is payable, J07-5). `ReceivePurchaseDto` adds `newItems[{ productId, variantId?, receivedQty, unitCost }]` (lines added in the receive dialog); `items[].receivedQty` = units received now. `PATCH` edits lines only while `draft|pending` (else `409 CONFLICT details.reason=PURCHASE_LOCKED`). `GET /purchases/stats` → `PurchaseStatsView`.
- Sales: `SaleDto` above + `customerName`, `customerPhone`, `items[].catalogPrice` (the catalogue price when the line price was edited — `SaleItem.catalogPrice` column, M7), `items[].costPrice`, `cancelledBy`, `stockRestored`, `cancellableUntil`. `CreateSaleDto` accepts `client { name, phone }` (found by phone or created) instead of `clientId`, and `soldAt`; `UpdateSaleDto` accepts the same `client { name, phone }` on a draft (finishing a draft with a new client); on a completed sale `paymentMethod` rewrites the payment entries taken with the sale's mode and their cash rows (journey J06r-1; a row of a closed day ⇒ `409 CASH_DAY_CLOSED {date}`). `amountReceived: Money | null` (journey J06r-5b): the amount typed as received when the sale was validated (≥ `amountPaid`, the change is the difference; null on a draft and on sales validated before 18/11). `GET /sales/stats` → `SaleStatsView` (+ `blockedByInventory { id, number } | null`, J07-7).
- Members: `PATCH /workspace/members/:id { role?, hiddenSections? }` (Owner); `MemberDto.hiddenSections` and `/me` `memberships[].hiddenSections` (`MEMBER_SECTIONS`); a key of a hidden section answers `403 FORBIDDEN`.
- Orders: `client: { id, phone? }` — a client without a phone is ordered for only with `phone` (it completes the client); without it `422 fields[client.phone]`, a phone of another client `409 CLIENT_PHONE_EXISTS`.
- Products: `ProductListItemView.priceRange { min, max } | null` = price range of the active variants (null without variants); `marginPct` and the `minMargin` / `maxMargin` filters use the true cost of `GET /products/:id/margins` (expenses included). Inbox `MessageCardView.priceMax?` closes the price range of a card of a product with variants.
- Cash: `CashTransactionDto` above + `correctsTransactionId`, `createdAt`, `actions`; `reference.type ∈ order|sale|purchase|closing|cash` (a manual correction carries the document of the row it corrects, `cash` only when that row has none; manual corrections have `open_reference`, rows with a proof `view_proof`). `proofUrl` and every other signed link (`/files/<key>?exp&sig`) is served by the API whatever the storage driver; `&dl=<file name>` answers `Content-Disposition: attachment`. `GET /cash` takes `day` (default today) or `period|from|to`; `meta` adds `openingBalance`, `from`, `to`; `GET /cash/stats` (same filters) → `CashStatsView { openingBalance, income, expense, net, currentBalance, counts (`sales` = sale payment rows, captioned « n paiements de ventes » — not the number of sales, journeys 16/11 J06-6; + `otherIncome` / `otherExpense`: the rows of each tile that are neither sales / COD nor purchases / fees — full-test 15/11 SALES-CASH-21), unclosedDays, day }`; `GET /cash/days` → `CashDayView` (= `CashClosingDto` + `theoreticalCash`, `actions`); `GET /cash/:id`.
- Inventories: `InventoryCountDto` above + `summary.counted`, `categoryName`, `validatedBy`, `lines[].currentExpectedQty` (expected + movements since the start), `lines[].noteRequired`, `actions`; `GET /inventories/scope-preview?scope&categoryId` → `{ products, variants, lines }`.
- KPIs: `GET /stock/movements/stats` (filters of `GET /stock/movements`) → `MovementStatsView` (PV-DJABER-03 D11: `netValue` = Σ quantity × the unit cost kept on each movement; `losses { value, units, unknownUnits } | null` = exits with the reason `loss` / `breakage` not counter-passed — value of the known costs, all the units, the units without a purchase price; both `null` in simple stock mode; the export `GET /stock/movements/export` adds the columns « Prix d'achat unitaire (DA) » and « Valeur (DA) » after « Après »); `GET /products/stats` (filters of `GET /products`) → `ProductStatsView`; `GET /stock/overview` adds `purchasing: StockPurchasingView | null` (advanced mode + `gds.read`; `pendingReceipt` + `pendingValue` = count and total of the pending / partial purchases, `dueToSuppliers` = still owed on pending / partial / received ones — full-test 15/11 STOCK-05). `StockMovementView` adds `reversalOf { id, createdAt } | null`, `reversedAt`, `lockedBy: reversed | reversal | document | null`; `reference.label` is never a raw id (STOCK-06).
- Pack name (Houssem 31/12/2026, migration `20261231140000_recommendation_pack_name`): `Recommendation.name` (bundle only). `POST /recommendations` / `PATCH /recommendations/:id` accept `name` (trimmed, ≤ 80 ⇒ else 422 `fields.name = validation.length`; `''` / null removes it; kept when absent; null on a cross-sell / up-sell rule). `RecommendationView.name: string | null`; shared `packDisplayName(r)` = the name, else « product + recommended ». The AI offer / recap / order message use it (« 🎁 Pack « Pack Soirée » : … », « Remise pack (Pack Soirée) : -300 DA »).
- Recommendations: `StockRecommendationDto` above + `ruleLabel`, `suggestedAction.label`, `appliedAt`, `applied`, `dismissedAt`, `actions`; `GET /stock-recommendations/stats` → `StockRecoStatsView`; `DELETE /stock-recommendations/mute?productId&type` (unmute). Cross-sell: `RecommendationView` (13/12: `type` also `bundle`, `discount: number|null`; `POST /recommendations` / `PATCH` take `discount` — 422 `fields.discount` when absent or not below the price of both products, 409 `RECOMMENDATION_ALREADY_EXISTS` for the same two products either way round), `GET /recommendations/stats` → `RecommendationStatsView`; job result `RecommendationsJobResult`.
- Order import: `POST /orders/import/mapping { jobId, mapping }` → 202; preview / commit results `OrderImportPreviewResult` in `Job.result`.

**M8 additions — analytics & reports** (zod schemas and view types in `packages/shared/src/schemas/analytics.ts` and `reports.ts`; names there are the wire names):

- Analytics › delivery (PV-DJABER-03 D10): `kpis.outOfPocket` = Σ (`Shipment.courierCost − Order.deliveryFee`) of the parcels of the period (not cancelled, courier cost known) charged less than they cost; `hint { parcels, kept, keptParcels, net }` = their number, Σ and number of the parcels charged more than they cost, `value − kept`.
- Analytics (`analytics.read`, every member): `GET /analytics/overview` and `GET /analytics/{conversations|responses|consumption|agents|channels|products|orders|delivery}` with `AnalyticsQuerySchema { period?, from?, to?, compare?: 'previous'|'none', channelId? }` → `AnalyticsViewOf[tab]`. Every view: `range: AnalyticsRange { period, from, to, days, compare, previous, timezone, channelId, includesToday, source { rollupDays, liveDays } }`, `generatedAt`, `empty`, `hasChannels`, `kpis: Record<key, AnalyticsKpi { value, unit, previous?, deltaPct?, deltaPts?, figure?: 'revenue'|'net_revenue'|'pipeline'|'cash_collected'|'ai_revenue', hint? }>`, `series: { keys, points[{ day, values, previousDay, previous }] }` + per-tab tables. Period errors `REPORT_CUSTOM_RANGE_REQUIRED`, `INVALID_DATE_RANGE`, `REPORT_RANGE_TOO_LONG` (> 732 d).
- Reports (`reports.read`, Owner + Admin): `GET /reports` → `ReportsHubView`; `GET /reports/schedules` → `ReportScheduleView[]`; `GET /reports/:key` with `ReportQuerySchema` (`format=json|csv|xlsx|pdf`, `page`, `pageSize`, `sort`, `q`, `categoryId`, `productId`, `supplierId`, `clientId`, `days`, `lang` + the period) → json `ReportDataView` + `meta.page/pageSize/total`; csv ≤ 5 000 rows / pdf → `ReportFileView { url, fileName, size, expiresAt, rows, format }`; csv > 5 000 / xlsx → `202 { jobId }` (Job `kind: export`, `result: ReportJobResult { kind: 'report', reportKey, from, to, format, rows?, fileName?, size? }` from creation). `POST /reports/:key/schedule { email, dayOfMonth 1–28 }` (`reports.schedule`, plan feature `scheduled_reports` ⇒ `403 PLAN_FEATURE_REQUIRED { feature }`) → `ReportScheduleView` (201 new / 200 same e-mail updated); `DELETE /reports/:key/schedule { email }` (or `?email=`) → 204.
- Exports added: `GET /orders/export?format=pdf`, `GET /delivery/export` (`ShipmentsExportQuerySchema`, `delivery.send`), `GET /purchases/export` (`PurchasesExportQuerySchema`), `GET /sales/export` (`SalesExportQuerySchema`) (`gds.read`) → `202 { jobId }`.
- Other M8 fields: `ChannelSummaryView.aiResolutionPct30d`, `GET /agent-insights` → `meta.counts { pending, resolved, dismissed }`, `HomeQueueItem.handled?: { at, by }`.
- `GET /dashboard/home` (2026-12-02): every `kpis.*` figure and `pages[].{needsHuman,unread,conversations,messages7d,aiOrders30d}` is nullable — `null` = section hidden from the member.
- `GET /dashboard/home` (2026-11-12, UX-062 / UX-063 / UX-065): `kpis.revenueSources30d { deliveredOrders, sales }` = the rows summed by `kpis.revenue30d.value` (04 §4 Revenue, same 30 d); STOCK `HomeQueueItem.since` = the stock movement that brought the line to its threshold (low) or to 0 (out), else the product / variant creation; `queue.items` are the first 8 by `compareHomeQueueItems` (urgency, then `since` ascending, then `key`), `queue.counts` count the open cards per kind (STOCK: every alert line) (the web draws one "Tout voir" link per kind with hidden cards).

### 3.10 Billing & credits

```ts
type PlanPublicDto = { id: string; slug: string; name: string; description: string; priceMonthly: Money; priceYearly: Money; yearlyDiscountPct: number; trialDays: number; limits: PlanLimits; isFeatured: boolean; current?: boolean };
type SubscriptionDto = { id: string; plan: PlanPublicDto; status: SubscriptionStatus; billingCycle: 'monthly'|'yearly'|'none'; provider: 'none'|'chargily'|'manual'; appliedPrice: Money; discountPct: number | null; currentPeriodStart: string; currentPeriodEnd: string; cancelAtPeriodEnd: boolean; dunningStage: 'd_minus_7'|'d0'|'d_plus_3'|'expired'|null; trialEndsAt: string | null; usage: PlanUsage; pausedResources: { type: 'channel'|'agent'|'member'; id: string; name: string }[] };
type CheckoutPreviewDto = { amountNow: Money; prorataDays: number | null; nextAmount: Money; nextAt: string; creditsNow: number; pausedResources: { type: string; name: string }[]; promo: { code: string; kind: string; value: number; periods: number | null } | null };
type InvoiceDto = { id: string; number: string; kind: 'subscription'|'credit_pack'|'manual'; date: string; label: string; amount: Money; status: 'upcoming'|'unpaid'|'paid'|'void'|'refunded'; method: PaymentMethodBilling | null; paidAt: string | null; pdfUrl: string | null; dueAt: string | null; remaining: Money };   // POST /billing/invoices/:id/pay → { data: { checkoutUrl } }
type CreditsDto = { plan: { used: number; limit: number; remaining: number; periodStart: string; /** a trial period ends at trialEndsAt (J12-1) */ periodEnd: string; /** the period is the trial's */ trial?: boolean }; packs: { remaining: number }; total: number; negative: boolean; burnRatePerDay: number; /** null unless it falls before plan.periodEnd (J01-6) */ exhaustedEta: string | null; /** platform CreditPricing.creditPriceDzd */ pricePerCreditDzd: number; /** mean DA / credit of the active web packs (J12-4) */ packPricePerCreditDzd: number | null; /** current plan list price / monthlyCredits (yearly: priceYearly / 12), null on a free / unlimited plan (J12-4) */ planPricePerCreditDzd?: number | null };
type CreditLedgerRowDto = { id: string; at: string; action: CreditAction; bucket: 'plan'|'pack'; credits: number; balanceAfter: number; detail: string; agent: AgentRef | null; conversationId: string | null; aiRunId: string | null };
type CreditPackDto = { id: string; slug: string; name: string; credits: number; priceWebDzd: Money; googleProductId: string | null; appleProductId: string | null; storePriceLabel: string | null; isFeatured: boolean };
type IapValidateDto = { platform: 'google_play'|'app_store'; productId: string; transactionId: string; receipt?: string /* app_store: signed transaction JWS */; purchaseToken?: string /* google_play: required */ }; // POST /credits/packs/iap/validate (D74; Idempotency-Key required; idempotent on transactionId)
type IapValidateResult = { status: 'credited'|'already_credited'|'invalid'|'pending'; creditsAdded: number; balance: CreditsDto };   // errors: 404 IAP_PRODUCT_UNKNOWN · 422 IAP_RECEIPT_INVALID · 409 IAP_RECEIPT_ALREADY_USED (mobile treats as success) · 503 IAP_STORE_UNAVAILABLE
```

**M9 additions — billing, credits, packs, IAP, order payments** (zod schemas and view types in `packages/shared/src/schemas/billing.ts`; names there are the wire names):

- `SubscriptionDto` adds `nextPlan { id, slug, name, cycle, at } | null` (change booked for the renewal, by the Owner or the platform; the running plan when only its cycle changes), `nextPayment { amount, cycle, at } | null` (what the renewal will cost, QA 13/12; null when nothing is due), `unpaidInvoice { id, number, amount, remaining, dueAt } | null`, `expiredFrom { planSlug, planName, at } | null` (02 §5 banner), `actions[{ key: change_plan|cancel|pay_invoice|buy_pack, enabled, reasonCode? }]`.
- `CheckoutPreviewDto` adds `mode: 'upgrade'|'new_period'|'renewal'|'downgrade'`, `targetPlan { id, slug, name, cycle }`, `amountBeforePromo`, `effectiveAt`. `POST /billing/checkout` → `{ checkoutUrl: string|null, ref: string|null, prorata: number|null, preview }` (`checkoutUrl: null` = downgrade booked or amount waived). Prorata (02 §5 corrected): same cycle `round((new − current) × daysLeft / periodDays)`; cycle change upward / from trial: new period, unused value deducted.
- `GET /billing/checkout/return?ref` → `CheckoutReturnDto { status: verifying|success|pending|failed|expired, kind: subscription|pack|invoice, invoiceId, invoiceNumber, planUntil, planName, credits, failureReason }`; one gateway `verify` per poll.
- `POST /billing/cancel { reason? }`, `DELETE /billing/cancel` (= `POST /billing/cancel/undo`) → `SubscriptionDto`. `GET|PUT /billing/info`, `GET /billing/payments` → `BillingPaymentDto`.
- `InvoiceDto` adds `dunningStage`, `lines[{ label, amount, quantity? }]`; `pdfUrl` = `/api/v1/billing/invoices/:id/pdf` (authenticated; also for `upcoming` since the retest of 11/11 — the document reads « À venir » with its due date). `POST /billing/invoices/:id/pay` → `{ checkoutUrl, ref }`.
- `CreditPackDto` adds `pricePerCreditDzd`; `POST /credits/packs/checkout` → `{ checkoutUrl, ref, purchaseId }`; `GET /credits/packs/purchases` → `PackPurchaseDto`; `IapValidateResult` adds `purchaseId`. `GET /credits/ledger/export?format=csv|xlsx&…` → `202 { jobId }`. `CreditsCalculatorDto` adds `plans[]` and `suggestion` (AT-PCK-04 formula).
- `POST /billing/promo/validate` → `PromoCheckDto { code, kind, value, periods, planSlugs, referral }`; `POST /billing/promo/redeem` → `PromoRedeemDto` (+ `creditsAdded`, `trialEndsAt`, `balance`).
- Orders: `OrderDetailView.paymentLink = { id, url: string|null, status: creating|pending|paid|failed|expired|refunded|mismatch, expiresAt: string|null, amount } | null`; `POST /orders/:id/payment-link { send? }` → `201 OrderPaymentLinkDto` (checkout created by the worker); `GET /orders/:id/payment-link`; `POST /orders/:id/refunds { amount, reason, method? }` → order detail; order `actions` add `payment_link`, `refund`. `PATCH /workspace` accepts `onlinePaymentEnabled`.
- `WorkspaceDto.plan` adds `cancelAtPeriodEnd`, `dunningStage`, `expired { at, planName } | null`, `paused { channels, agents, members }`.
- Admin invoice PDF (QA 07/12 UX-152): `GET /admin/invoices/:id/pdf` (`admin.billing.read`) → `application/pdf`, the merchant's document (`GET /billing/invoices/:id/pdf`) in the admin's language; every row of `GET /admin/invoices` offers `pdf`. `AdminSubscriptionRowDto.endedAt` (UX-153): the day an expired / cancelled subscription stopped (« Cancel now » ⇒ its `cancelledAt`), null while current; `GET /admin/subscriptions` lists one row per workspace (S-1: the last ended one when none is current).
- Admin (M9 endpoints): `POST /admin/invoices/:id/mark-paid` → `AdminMarkPaidResultDto { invoice, paymentId, remaining, reactivated }` (+ `meta.warnings` `INVOICE_PARTIAL_PAYMENT`); `POST /admin/workspaces/:id/credits { credits, reason, type? }` → `{ ledgerEntryId, balance }` (+ in-app notification `credits.granted` to the Owner); `POST /admin/workspaces/:id/credits/remove { credits, reason }` (`admin.billing.write`, tester report 22/10 UX-019) → `{ ledgerEntryId, balance }` — plan credits only, more than what is left ⇒ 422 `VALIDATION_ERROR` (`fields.credits = validation.range`, `details.max`); the Owner gets the e-mail `billing/credits-removed` and the notification `credits.removed` with the reason (tester log 26/10 UX-040).
- Simulators (fake drivers): `GET|POST /dev-payments/:checkoutId` (fake Chargily checkout page) and `GET /dev/google/consent` (simulated Google consent) are served in development, test and on the staging test site, 404 in production (tester reports 22/10 UX-029, 25/10; production refuses to start with `PAYMENT_DRIVER=fake`); `POST /dev/billing/{subscription|clock|pack|store-refund}`, `GET /dev/billing/help` are development / test only (404 in staging and production).

### 3.11 Safety, support, moderation (merchant side) — D36–D38

```ts
type CustomerBlockDto = { id: string; client: ClientRef | null; phone: string | null; reason: BlockReason | null; note: string | null; source: 'manual'|'auto_rule'|'platform'; blockedBy: UserRef | null; blockedAt: string; reportStatus: 'open'|'reviewing'|'actioned'|'dismissed'|null; unblockable: boolean };
type CreateReportDto = { type: 'conversation'|'customer'|'ai_message'|'product'; conversationId?: string; clientId?: string; messageId?: string; productId?: string; reason: 'harassment'|'fraud'|'spam'|'inappropriate_content'|'ai_incorrect'|'other'; details?: string; blockAlso?: boolean };
type SupportTicketDto = { id: string; number: string; subject: string; category: TicketCategory; priority: TicketPriority; channel: TicketChannel; status: 'open'|'pending_customer'|'resolved'|'closed'; createdAt: string; lastMessageAt: string; awaitingMe: boolean; slaDueAt: string; satisfaction: number | null; messages: { id: string; authorKind: 'user'|'support'|'system'; author: UserRef | null; body: string; attachments: { name: string; url: string; size: number }[]; at: string }[]; context: Record<string, string> /* what the form attached + `locale: 'fr'|'ar'|'en'`: the language of the workspace's Owner, written by the server at creation (22/12) — ADM-12 inserts canned replies in it; absent on older tickets ⇒ French */ };
type CreateTicketDto = { category: TicketCategory; priority: 'normal'|'urgent'; message: string /* ≥ 20 */; attachments?: string[] /* uploadIds */; context?: Record<string, string> /* a `locale` sent here is replaced by the server's */ };
type AppealDto = { message: string /* ≤ 500 */; attachmentUploadId?: string };
```

### 3.12 Notifications

```ts
type NotificationDto = { id: string; type: NotificationType; group: 'orders'|'queue'|'ai'|'stock'|'parcels'|'payments'|'pages'|'credits_plan'|'members'|'integrations'|'jobs'|'moderation'|'safety'|'support'|'platform'; title: string; body: string; deepLink: { web: string; mobile: string }; readAt: string | null; createdAt: string }; // type → group and deep links: see 03 §15; `deepLink.mobile` = `djaber://` + `deepLink.web`
type NotificationPreferenceDto = { type: NotificationType; inApp: true; email: boolean; push: boolean; sound: boolean };
```

### 3.13 Platform admin (main resources)

Localized names in admin responses (plan, credit pack: `plan.name`, `planName`, `pack.name`, `PlanAdminDto.name`) are in the request language (`Accept-Language` / `?lang`, the language the admin is viewed in), French when that translation is empty; a workspace without subscription shows the free plan's name in that language (`Gratuit` / `Free` / `مجاني`).

```ts
type AdminWorkspaceRowDto = { id: string; name: string; slug: string; owner: UserRef & { email: string; emailVerified: boolean; totpEnabled: boolean }; plan: { slug: string; name: string }; subscriptionStatus: SubscriptionStatus; status: 'active'|'suspended'|'deletion_scheduled'; trustLevel: string; credits: { used: number; limit: number; exhausted: boolean }; pages: { count: number; platforms: string[] }; orders30d: number; conversations30d: number; createdAt: string; lastActivityAt: string | null; actions: ActionDescriptor[] };
type ModerationItemDto = { id: string; type: 'product'|'product_image'|'agent_prompt'|'category'|'agent_name'; workspace: { id: string; name: string; trustLevel: string; plan: string; priorRejections: number; approvedProducts: number }; product: { id: string; name: string; price: Money; marketReference: Money | null; category: string | null; variants: number; images: { url: string; flag: string | null }[]; description: string | null } | null; aiScore: number | null; aiFlags: { code: string; field?: string; message: string }[]; aiOpinion: { verdict: 'ok'|'doubt'|'forbidden'; reason: string; found: { kind: 'forbidden_word'|'forbidden_category'|'protected_brand'|'sensitive_category'|'other'; text: string; field?: string }[]; at: string; model: string | null; decided: 'approved'|'rejected'|null } | null; priority: 'normal'|'urgent'; waitingMinutes: number; slaBreached: boolean; status: ModerationItemStatus; assignee: UserRef | null; reviewer: UserRef | null; decision: string | null; merchantMessage: string | null; rejectedFields: string[]; submittedAt: string; decidedAt: string | null; source: string; appeal: { message: string; attachmentUrl: string | null; submittedAt: string; deadlineAt: string } | null };
type ModerationDecisionDto = { decision?: 'counterfeit'|'prohibited'|'inappropriate_image'|'misleading'|'missing_info'|'other'; reasonTemplateKey?: string; merchantMessage: string; rejectedFields?: string[] };
type ReportAdminDto = { id: string; type: ReportType; reporterKind: ReporterKind; reporter: UserRef | null; workspace: { id: string; name: string } | null; target: { kind: string; id: string; label: string; meta?: Record<string, string> }; reason: ReportReason; details: string | null; excerpt: { author: string; text: string; at: string }[]; severity: Severity; status: ReportStatus; assignee: UserRef | null; decision: ReportDecision | null; createdAt: string; signals: string[] };
type AdminTicketDto = SupportTicketDto & { workspace: { id: string; name: string; plan: string; status: string }; user: UserRef & { email: string; role: MemberRole | null; platform: string }; assignee: UserRef | null; firstResponseAt: string | null; slaHours: number; slaRemainingMin: number; incident: { id: string; title: string } | null; previousTickets: { count: number; avgSatisfaction: number | null }; internalNotes: boolean };
type PlanAdminDto = PlanPublicDto & { version: number; isActive: boolean; isVisible: boolean; archivedAt: string | null; subscribers: number; maxApiKeys: number; maxWebhooks: number; syncHistoryDays: number; features: string[]; sortOrder: number };
type PlanImpactDto = { subscribers: number; overLimit: { limit: string; count: number }[]; priceChangeAt: string; emailDueBy: string };
type AiRouteDto = { capability: 'text'|'vision'|'transcription'|'embeddings'; primary: { modelId: string; label: string; provider: string }; fallback: { modelId: string; label: string; provider: string } | null; realCostUsdPer1k: number; credits: number; marginPct: number; state: 'ok'|'failover'|'degraded'; failoverSince: string | null; /* QA 21/12: the stored forced flag (the only thing « Lever la bascule » clears) */ failoverForced: boolean; /* why the primary cannot answer: its model is off, its provider is off, or its breaker is open — null when it can */ primaryIssue: 'model_off'|'provider_off'|'errors'|null; /* models of the route a provider refused a request for as too large, last 24 h */ tooLarge: { role: 'primary'|'fallback'; at: string }[]; timeoutSec: number; errorThresholdPct: number };
type AppVersionDto = { platform: 'android'|'ios'; latestVersion: string; latestBuild: number | null; minVersion: string; recommendedVersion: string; storeStatus: 'published'|'in_review'|'rejected'|'rollout'; rolloutPct: number | null; storeUrl: string; updateMessage: LocalizedText; devicesBelowMin: { count: number; pct: number } };
type FeatureFlagDto = { key: string; description: string | null; webPct: number; mobilePct: number; targeting: { planSlugs?: string[]; workspaceIds?: string[]; abTest?: boolean }; isActive: boolean; updatedBy: UserRef; updatedAt: string };
type AuditLogDto = { id: string; at: string; actor: { type: string; id: string | null; name: string; role: string | null }; action: string; target: { entity: string; id: string | null; label: string; workspace?: { id: string; name: string } }; reason: string | null; context: { ip: string | null; userAgent: string | null; impersonationSessionId: string | null; twoFactor: boolean }; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type HealthDto = { queues: { name: string; waiting: number; active: number; failed: number; delayed: number; p95Ms: number; state: 'ok'|'warning'|'incident'|'paused'; note: string | null }[]; metaWebhooks: { received24h: number; invalidSignatures: number; ackOver5s: number; p95Ms: number; medianToReplyMs: number }; ai: { errorRate24hPct: number; failoverActive: boolean; provider: string }; duplicates7d: number; incidents: { id: string; title: string; status: string; startedAt: string }[] };
type CreditPackAdminDto = CreditPackDto & { storeTier: string | null; isActive: boolean; visibleWeb: boolean; visibleMobile: boolean; sales30d: number; sortOrder: number };
type PromoCodeDto = { id: string; code: string; kind: 'percent_discount'|'fixed_discount'|'credits'|'trial_extension'; value: number; periods: number | null; planSlugs: string[]; target: 'new_workspaces'|'existing'|'all'|'workspace'; targetWorkspaceId: string | null; maxUses: number | null; perWorkspaceLimit: number; validFrom: string | null; validTo: string | null; isActive: boolean; uses: number; createdBy: UserRef | string; state: 'active'|'used'|'expired'|'inactive' };
type DeletionRequestAdminDto = DeletionRequestDto & { user: UserRef & { email: string }; workspaces: { id: string; name: string; role: MemberRole; status: string }[]; blockedReason: 'ACCOUNT_OWNS_WORKSPACE'|'WORKSPACE_HAS_DEBT'|null; exportSentAt: string | null };
type ImpersonationSessionDto = { id: string; admin: UserRef; workspace: { id: string; name: string }; reason: string; ticketId: string | null; startedAt: string; expiresAt: string; endedAt: string | null; actionsCount: number; active: boolean; mode: 'read' | 'write' };   // POST → { sessionId, token, expiresAt, workspace, mode, policy: { messageCustomers, secrets, members, exportCustomers } }
type CmsEntryAdminDto = { id: string; key: string; type: CmsType; category: string | null; target: Record<string, unknown>; channels: string[]; startsAt: string | null; endsAt: string | null; link: string | null; sortOrder: number; status: CmsStatus; currentVersion: number; locales: { locale: Locale; title: string; body: string; status: CmsLocaleStatus; fallbackToFr: boolean; updatedBy: UserRef; updatedAt: string }[]; versions: { version: number; publishedAt: string; publishedBy: UserRef }[]; createdBy: UserRef; createdAt: string; updatedAt: string };
```

**M10 admin core (api-a) — wire details beyond 06 §2 / §8.11** (zod + types: `packages/shared/src/schemas/admin.ts`): every platform route answers `403 TWO_FA_REQUIRED_FOR_ROLE` while the caller has no 2FA; list rows carry `actions: ActionDescriptor[]`; extra read routes used by the frames: `GET /admin/channels?q&workspaceId` (find the holder of a page before `POST /admin/channels/:id/release`), `GET /admin/payments?provider&status&from&to&q` (ADM-05 tab "Paiements manuels"), `GET /admin/ai-routes` (all capabilities), `GET /admin/audit-logs/:id`, `GET /admin/audit-logs/actions` → `string[]` (every action slug present in the log, for the « Action » filter — full-test 15/11 ADMIN-14), `GET /admin/jobs/:id` (the caller's workspace-less jobs: audit / invoices exports, CMS translation; a failed job answers `error: { code, params?, details? }` — the catalogue code, its message placeholders and, when the job says more, `details.reason`: the CMS translation gives `VALIDATION_ERROR` + `{ reason: 'translation_invalid', locale, why }` when the model's answer does not validate (`why` ∈ no_json / truncated / fields / locale / title / body / language; the entry is unchanged) and `AI_PROVIDER_ERROR` + `{ reason: 'translation_provider', locale }` when no model answered — QA 21/12), `POST /admin/plans/:id/restore`; `PATCH /admin/plans/:id { …, dryRun?, reason }` → `{ plan, impact: PlanImpactDto }` (`reason` ≥ 10 chars required unless `dryRun`, J13-4); `POST /admin/cms/:id/unpublish { reason }` (≥ 10 chars); `POST /admin/cms/:id/publish { fallbackToFr?, reason }` and `PUT /admin/ai-routes/:capability { …, reason }` (≥ 10 chars, journey J13r); `GET /admin/products` rows carry `priceRange { min, max } | null` and `aiStatus` follows the AI catalogue rule (J13r-8); moderation items carry `product.priceRange` and `product.submittedPrice` (J13r-3); merchant `moderation.changesRequested` / `moderationDetail.changesRequested` / `GET /products/:id/moderation` `changesRequested` (J13r-2); `POST /admin/agent-presets/:id/{archive|restore} { reason? }`; `POST /admin/audit-logs/export` takes every list filter (`action[]`, `entity[]`, `q`, `impersonationSessionId` too — J13-1); `POST /admin/workspaces/:id/extend { days: 3|7|30 | until, reason }`; `GET /admin/conversations/:id?reason=` (reason ≥ 10 chars, audited `viewer.open`); `POST /admin/impersonation/sessions` → `{ sessionId, token, expiresAt, workspace }`. Connect report code `PLAN_LIMIT_GRANDFATHERED` (D63) joins `ConnectReportCode`.

### 3.14 Public pages

```ts
type AppVersionCheckDto = { minVersion: string; recommendedVersion: string; latestVersion: string; forceUpdate: boolean; recommendUpdate: boolean; message: string; storeUrl: string; maintenance: { until: string | null; text: string } | null };
type StatusPageDto = { overall: 'operational'|'degraded'|'incident'; components: { key: string; name: string; status: 'operational'|'degraded'|'incident'; uptime90d: number }[]; incidents: { id: string; title: string; status: string; severity: string; startedAt: string; resolvedAt: string | null; durationMinutes: number | null; postMortem: string | null /* OPS-05, 22/12: the post-mortem of a RESOLVED incident as typed (one text, not localized); null while open or when none was written */; updates: { at: string; status: string; body: string }[] }[]; banner: string | null; updatedAt: string };
type CmsEntryDto = { key: string; type: CmsType; locale: Locale; requestedLocale: Locale; fallback: boolean; title: string; body: string; version: number; publishedAt: string; versions: { version: number; publishedAt: string }[] };   // GET /cms/:key?lang= · GET /legal/:key · GET /help/articles/:key (public, published locales only)
type DataDeletionStatusDto = { code: string; status: 'pending'|'done'|'no_data'|'not_found'; requestedAt: string | null; completedAt: string | null; summary?: { conversations: number; clientsAnonymised: number; clientsDeleted: number; orders: number; workspaces: number } | null };   // no_data = processed, nothing matched (MSG-08); summary on done only
type AdminDataDeletionRequestDto = { id: string; code: string; statusUrl: string; source: 'callback'|'admin'; status: 'pending'|'done'|'no_data'|'not_found'; target: string | null /* masked, pending only */; workspaceId: string | null; requestedAt: string; completedAt: string | null; affectedWorkspaces: number; summary: DataDeletionStatusDto['summary']; resolution: 'ids_for_pages'|'none'|'failed'|null };   // GET /admin/data-deletion-requests?status&source&page&pageSize · POST /admin/data-deletion-requests { phone? | externalSenderId?, workspaceId?, reason, ticketId? } ⇒ 201 (same pending request ⇒ the existing row)
type TrackingPublicDto = { orderNumber: string; shopName: string; status: ShipmentStatus; statusLabel: string; events: { at: string; status: ShipmentStatus; label: string; location: string | null }[]; courier: string; trackingNumber: string | null; wilayaName: string | null; isStopdesk: boolean; selfDelivery: boolean; updatedAt: string; reportUrl: string };   // GET /track/:publicToken · POST /track/:publicToken/report { reason, details?, email? } (3 / h / IP)
```

---

## 4. List query params per Figma page

Exhaustive table in `../specs/06-api.md` §10 (one row per filter panel). Below, the TypeScript query types the API validates (zod) — the same objects are stored in `SavedView.filters`.

```ts
type Period = 'today'|'7d'|'30d'|'month'|'last_month'|'90d'|'year'|'custom';
type Paging = { page?: number; pageSize?: 25|50|100; sort?: string; view?: string };

type OrdersQuery = Paging & { status?: OrderStatus[]; confirmationStatus?: ConfirmationStatus[]; minCalls?: number; neverCalled?: boolean; paymentStatus?: PaymentStatus[]; paymentMethod?: PaymentMethod[]; hasRemaining?: boolean; deliveryStatus?: DeliveryStatus[]; shipmentProvider?: string[]; source?: ('ai'|'manual'|'mobile'|'api'|'import')[]; channelId?: string[]; importJobId?: string; agentId?: string[]; assigneeId?: string | 'me' | 'none'; wilayaId?: number[]; isStopdesk?: boolean; minTotal?: number; maxTotal?: number; period?: Period; from?: string; to?: string; productId?: string; riskLevel?: 'normal'|'high'; clientId?: string; callbackDue?: boolean; reviewRating?: ('1'|'2'|'3'|'4'|'5'|'none')[]; q?: string }; // sort: orderedAt|total|status|clientName|reviewRating (PV-DJABER-04 point 5)
type ProductsQuery = Paging & { categoryIds?: string[]; status?: ('active'|'inactive'|'archived')[]; type?: ('stock'|'service'|'variants'|'no_variants')[]; stockState?: ('low'|'out'|'in_stock')[]; minQty?: number; maxQty?: number; minPrice?: number; maxPrice?: number; minCost?: number; maxCost?: number; minMargin?: number; maxMargin?: number; agentId?: string[]; noAgent?: boolean; moderationStatus?: string[]; createdFrom?: string; createdTo?: string; updatedFrom?: string; updatedTo?: string; rating?: ('4plus'|'3plus'|'under3'|'none')[]; q?: string }; // sort: name|sku|price|cost|stock|updatedAt|rating (PV-DJABER-04 point 6)
type ClientsQuery = Paging & { source?: string[]; quality?: ('placeholder'|'no_phone'|'no_address'|'duplicates')[]; tags?: string[]; riskLevel?: 'high'; channelId?: string[]; noConversation?: boolean; minOrders?: number; maxOrders?: number; neverOrdered?: boolean; unconfirmed?: boolean /* « À relancer »: an order new / cancelled or a conversation, no order confirmed or beyond, no completed sale; blocked clients left out */; returned?: boolean; minSpent?: number; maxSpent?: number; lastOrder?: 'lt30'|'30_90'|'gt90'|'never'; wilayaId?: number[]; createdFrom?: string; createdTo?: string; blocked?: boolean; archived?: boolean /* journey J09-8: only the cards archived with their history (orders or sales), never a merged one — « Archivés » toggle of the list */; rating?: ('4plus'|'3plus'|'under3'|'none')[] /* PV-DJABER-04 point 8 */; q?: string }; // sort: lastOrderAt|name|totalSpent|createdAt
type InboxQuery = { channelIds?: string[]; status?: ConversationStatus; ai?: 'active'|'paused'|'no_agent'; agentId?: string[]; unread?: boolean; assigneeId?: string | 'me' | 'none'; order?: 'with'|'cart'|'abandoned'|'without'; intent?: AiIntent[]; client?: ('risk'|'placeholder'|'vip')[]; language?: string[]; lastMessage?: 'lt24h'|'gt24h'|'7d'|'custom'; from?: string; to?: string; blocked?: boolean; q?: string; sort?: 'lastMessageAt'|'oldestWaiting'|'unreadFirst'; cursor?: string; limit?: number };
type AgentsQuery = { status?: ('active'|'paused'|'draft')[]; channelId?: string[]; modelId?: string[]; capabilities?: ('voice'|'image'|'orders')[]; presetKey?: string[]; activeDays?: 7|30; defaultLanguage?: string; hasPendingInsights?: boolean; q?: string; sort?: 'lastActiveAt'|'name' };
type ChannelsQuery = { platform?: 'facebook'|'instagram'; status?: ChannelStatus[]; agentId?: string; noAgent?: boolean; pausedBy?: 'plan'; q?: string };
type ShipmentsQuery = Paging & { shipmentStatus?: ('not_sent'|ShipmentStatus)[]; provider?: string[]; deliveryType?: 'home'|'stopdesk'; wilayaId?: number[]; communeId?: number[]; orderStatus?: OrderStatus[]; lastEvent?: 'lt24h'|'2_5d'|'gt5d_stale'; failureReason?: string[]; lastError?: string[]; from?: string; to?: string; q?: string }; // sort: lastSyncedAt
type MovementsQuery = Paging & { productId?: string; variantId?: string; type?: MovementType[]; reason?: string[]; refType?: string[]; refId?: string; createdById?: string | 'system'; from?: string; to?: string; minQty?: number; maxQty?: number; categoryId?: string; q?: string };
type PurchasesQuery = Paging & { status?: string[]; supplierId?: string[]; paymentStatus?: string[]; late?: boolean; from?: string; to?: string; q?: string };
type SalesQuery = Paging & { paymentStatus?: string[]; status?: string[]; createdById?: string[]; clientId?: string; from?: string; to?: string; q?: string };
type SuppliersQuery = Paging & { hasBalance?: boolean; lastPurchase?: Period; isActive?: boolean; q?: string };
type CashQuery = { day?: string; direction?: 'income'|'expense'; category?: CashCategory[]; method?: ('cash'|'cod'|'ccp'|'card'|'transfer'|'other')[] /* retest 11/11 UX-055 + journey J05-6: cod = cash rows of category order collected at delivery (stored label `stored.cash.orderCod*`), cash = the other cash rows (a cash deposit before delivery included); each row carries `displayMethod` */; createdById?: string[]; source?: 'auto'|'manual'; q?: string; from?: string; to?: string };
type StockRecosQuery = { type?: string[]; priority?: ('high'|'medium'|'low')[]; status?: string; categoryId?: string };
type NotificationsQuery = { types?: NotificationType[]; unread?: boolean; from?: string; to?: string; cursor?: string; limit?: number };
type MembersQuery = { role?: MemberRole[]; state?: ('active'|'invited'|'read_only')[]; q?: string };
type LedgerQuery = Paging & { from?: string; to?: string; action?: CreditAction[]; agentId?: string; bucket?: 'plan'|'pack' };
type InsightsQuery = Paging & { agentId?: string; status?: InsightStatus; type?: InsightType[]; channelId?: string; period?: Period; groupByTopic?: boolean };

// Admin
type AdminWorkspacesQuery = Paging & { planSlug?: string[]; status?: string[]; credits?: 'lt20'|'exhausted'; createdFrom?: string; createdTo?: string; wilayaId?: number; withPages?: boolean; withAgents?: boolean; inactiveDays?: number; minPages?: number; maxPages?: number; minProducts?: number; maxProducts?: number; minRevenue?: number; maxRevenue?: number; trustLevel?: string[]; q?: string };
type AdminUsersQuery = Paging & { platformRole?: PlatformRole[]; status?: UserStatus[]; emailVerified?: boolean; totpEnabled?: boolean; lastLogin?: Period; workspaceId?: string; q?: string };
type AdminModerationQuery = Paging & { status?: ModerationItemStatus[]; priority?: 'urgent'; aiFlag?: string[]; scoreMin?: number; scoreMax?: number; trustLevel?: string[]; categoryId?: string; workspaceId?: string; waitingOver?: number /* minutes */; assigneeId?: string | 'me'; q?: string }; // sort: urgency (default), submittedAt
type AdminReportsQuery = Paging & { type?: ReportType[]; severity?: Severity[]; status?: ReportStatus[]; reporterKind?: ReporterKind[]; workspaceId?: string; assigneeId?: string | 'me'; from?: string; to?: string; q?: string };
type AdminTicketsQuery = Paging & { status?: TicketStatus[]; category?: TicketCategory[]; priority?: TicketPriority[]; channel?: TicketChannel[]; planSlug?: string[]; assigneeId?: string | 'me'; slaBreached?: boolean; q?: string };
type AdminSubscriptionsQuery = Paging & { planSlug?: string[]; status?: SubscriptionStatus[]; cycle?: ('monthly'|'yearly')[]; method?: string[]; renewal?: 'lt7d'|'overdue'; q?: string };
type AdminAuditQuery = Paging & { actorId?: string; action?: string[]; entity?: string[]; workspaceId?: string; from?: string; to?: string; impersonation?: 'only'|'exclude'; q?: string };
type AdminCmsQuery = Paging & { type?: CmsType[]; status?: CmsStatus[]; missingLocale?: Locale; target?: string; updatedById?: string; q?: string };
```

---

## 5. WebSocket events (additions to 06 §6)

`moderation.updated { productId, status }` · `report.updated { id, status }` · `ticket.updated { id, status, lastMessageAt }` · `inventory.updated { id, progress }` · `cash.updated { day }` · `agent.version_created { agentId, version }` · `workspace.updated { status, trustLevel }` · `impersonation.started/ended { sessionId }` (to the admin room and the impersonated workspace room; the merchant banner reads "Vous agissez en tant que {workspace} · lecture seule · {mm} min · Quitter" on the admin side only). Admin room `admin:platform` receives `health.updated`, `moderation.queue { pending, urgent }`, `reports.queue`, `tickets.queue`.

## 6. Outbound webhook events (additions to 06 §4)

`order.delivered` (already listed), `order.cancelled`, `order.returned`, `product.updated`, `product.moderation_changed` (D36), `customer.blocked` (D37). Payload stays `{ id, event, createdAt, workspaceId, data }`.

## 7. M11 — integrations and public pages (wire details; zod + types: `packages/shared/src/schemas/integrations.ts`, `public-pages.ts`)

- **API keys** (`integrations.manage`): `GET /api-keys` → `ApiKeysOverviewDto { keys: ApiKeyDto[], used, limit, featureEnabled, rateLimitPerMinute: 600, scopes, actions }`; `POST /api-keys { name, scopes[], environment }` → 201 `ApiKeyDto & { key }` (full key once; SHA-256 stored; prefix `dj_live_xxxxxxxx`); `POST /api-keys/:id/revoke` (and `DELETE /api-keys/:id`) → `ApiKeyDto`. Plan: feature `api_keys` (`PLAN_FEATURE_REQUIRED`) and `Plan.maxApiKeys` (`PLAN_LIMIT {resource:'api_keys'}`). Use: `X-API-Key` (or `Authorization: Bearer dj_…`), `X-RateLimit-Limit/Remaining/Reset`; 06 §5 whitelist via `@ApiScope` / `@ApiScopes({ read, write })`; any other route ⇒ `403 API_SCOPE_FORBIDDEN {scope}`.
- **Outbound webhooks** (`integrations.manage`; API key `webhooks:manage`): `GET /webhooks` → `WebhooksOverviewDto`; `POST /webhooks { url, events[] }` → 201 `WebhookEndpointDto & { secret }` (`whsec_…`, once); `GET|PATCH|DELETE /webhooks/:id`; `POST /webhooks/:id/test` → 202 `WebhookDeliveryDto` (`ping`); `POST /webhooks/:id/enable`; `POST /webhooks/:id/rotate-secret` → `& { secret }`; `GET /webhooks/:id/deliveries?status&event&page&pageSize` and `GET /webhooks/deliveries?endpointId&…` (journal) → paged `WebhookDeliveryDto`; `GET /webhooks/deliveries/:id`; `POST /webhooks/deliveries/:id/replay` → 202. Events: `WEBHOOK_EVENTS` (15). Attempts: 7 (`ping` 1), `failureCount` = consecutive failed attempts, disabled at 50 (`WEBHOOK_ENDPOINT_DISABLED`). Signature 03-events §6.
- **Google Sheets** (`integrations.manage`): `GET /integrations/google-sheets` → `SheetsIntegrationDto { state: not_connected|pick_sheet|active|error, driver, featureEnabled, verificationPending, googleEmail, spreadsheetId, spreadsheetTitle, spreadsheetUrl, sheetName, filters, columns, lastSyncAt, lastError, rowsSynced, backfill, connectedAt, actions }`; `GET …/status` → `SheetsStatusDto`; `GET …/connect?returnTo` → `{ url }`; `GET …/callback` (public, 302 to `PUBLIC_WEB_URL + returnTo + ?sheets=connected|error&code=`); `POST …/picker-token` → `SheetsPickerTokenDto`; `PUT … { spreadsheetId? | spreadsheetUrl? | createNew?, sheetName, filters? }`; `POST …/backfill { from, to }` → 202 `{ jobId }` (job kind `backfill`); `DELETE …` → `SheetsIntegrationDto` (not_connected).
- **Public**: `GET /cms/:key?lang&preview` and `GET /legal/:key` → `CmsEntryDto` (+ `category`, `previousBody`, `preview`); `GET /cms/preview/:token`; `GET /cms?type&category&lang` → `CmsListItemDto[]`; `GET /cms/announcements?lang` → `AnnouncementView[]` (live, channel `web`, target = every workspace); merchant `GET /announcements` → `AnnouncementView[]` (channel `banner`, my workspace targeted, not dismissed), `GET /announcements/:id` → `AnnouncementView` (`state` live|scheduled|ended|withdrawn, `dismissed`; 404 when never published or not for my workspace), `POST /announcements/:id/dismiss` → 204 (`workspace.read`; kept in `User.prefs.dismissedAnnouncementIds`, 100 max); `GET /captcha/config` → `{ provider: none|fake|turnstile, siteKey }` (public forms send `captchaToken`; `422 VALIDATION_ERROR fields.captchaToken = validation.captcha`); account deletion `POST /account-deletion/request { email, consent: true, locale? }` → `{ sent: true }` (3 / h / IP; one deletion e-mail per address per 24 h and none while a link is still valid — the earlier link stays valid; same answer and ≥ 400 ms whatever happened, UX-061), `GET|POST /account-deletion/confirm/:token` → `AccountDeletionPublicDto` (POST body `{ exportData? }`, returns `cancelToken`), `POST /account-deletion/cancel/:token`, `POST /account-deletion/export/:token` (grace only, the cancel token; starts « Exporter mes données » unless one is running or ready, 5 / h / IP; UX-047); `GET /me/data-export` → 202 `{ jobId }`, `GET /me/data-export/:jobId` → `DataExportDto`.
- **Audit fixes 2026-10-15** (fix/gaps-agents-inbox-orders): `DELETE /agents/:id/activate` → `AgentDto` (cancels a scheduled activation: `scheduledActivateAt` → null, the draft stays a draft; idempotent; not a draft ⇒ `409 CONFLICT`; `agents.manage`); readiness row `emailVerified.link` = `/settings/security`; `ConversationListItemDto.pageHasAgent`; deep links: failed parcel ⇒ `/delivery?tab=all&ids=<orderId>&sheet=<shipmentId>`, jobs ⇒ the screen that started them (`/orders/import?job=` for `order-import-*`, `/products/import?job=`, `/delivery?job=` for `bulk_send` / `tracking_refresh` / `labels`, `/channels/:id/analysis|history`, `/agents/:id/configuration` for `faq_extraction`, else `/reports?job=`); `job_finished` / `job_failed` data carry `channelId` / `agentId` of the job payload.
- **Live additions 2026-10-14…16** (go-live and tester fixes): (a) **Meta connect** — `GET /channels/connect/facebook` asks the permissions of `META_FACEBOOK_SCOPES` when set (live: `pages_show_list, pages_manage_metadata, pages_messaging, pages_read_engagement`), else the full list of 05-integrations §1.5; `redirect_uri` = `PUBLIC_API_URL` + `META_OAUTH_CALLBACK_PATH`; with `META_LEGACY_PATHS=true` the V1 paths `/api/webhooks/meta`, `/api/webhooks/meta/data-deletion`, `/api/pages/callback/{platform}` reach the v2 routes (06 §3). The callback page posts the report to its opener, else redirects to `<PUBLIC_WEB_URL>/channels/connect/return?connectReport=<id>|connectError=<CODE>`; the web hands it over a `BroadcastChannel` to the starting window, which reads `GET /channels/connect/reports/:id`. Page analysis (`GET|POST /channels/:id/analysis`) treats `pages_read_engagement` **or** `pages_read_user_content` as the read permission of page analysis (`PAGE_ANALYSIS_PERMISSION_REQUIRED` only without both). (b) **Geo** — every wilaya field (orders, clients, addresses, delivery, workspace `senderWilayaId`, admin filters, AI tools) accepts 1–69 (`WILAYA_COUNT`); `GET /geo/wilayas` answers 69 rows (`max-age=86400`); courier adapters receive `courierWilayaId()` (parent code for 59–69); `GET /delivery/fees` answers 69 rows. (c) **Clients** — `email` trimmed + lower-cased, blank optional `email` / `phone2` ⇒ `null`, malformed ⇒ 422 `validation.email`. (d) **Lists** — `pageSize` stays `25 | 50 | 100` (the onboarding tunnel reads products / agents with 25; `pageSize=1` is a 422). (e) **Sales** — `UpdateSaleDto.client { name, phone }` on a draft (above). (f) **Inbox** — `ConversationListItemDto.pageHasAgent` + `CONVERSATION_NO_AGENT` (above).
- **Full-test 15/11 additions (orders / delivery / roles / clients)**: `POST /clients/:id/restore` (`clients.delete`, archived card back; 409 `CONFLICT` when not archived or merged, 409 `CLIENT_PHONE_EXISTS` when a live card took the number); `CLIENT_PHONE_EXISTS` of an archived card carries `details: { clientId, archived: true }`; an archived client's `actions` = `open`, `restore`; `actions` of a live client: `archive` when it has any order (else `delete`), `open_conversation` only when it has a conversation; `GET /clients?sort=name` sorts case- and accent-insensitively; `GET /clients/:id` `addresses` falls back to the last order's address (`id = "order:<orderId>"`, `isDefault: true`) when the card has none. `GET /shipments` sort `lastEventAt` (default `-lastEventAt`) besides `lastSyncedAt|createdAt|orderNumber`; `DeliveryRowView.shipment.lastEventSource: 'courier'|'djaber'`. `OrderListItemView.remaining = 0` on a cancelled / returned order; the `cancel` descriptor has no shortcut. `CourierAccountView` read without `delivery.manage`: `credentialHints {}`, `sender` all null, `lastTest null`, `webhookUrl null`. Notification `job_finished` / `job_failed` of an export opens its list (`/movements`, `/clients`, `/orders`, `/delivery` `?job=`; other sources `/reports?job=`), data `exportKind`.
- **Carry-over additions**: `POST /agents/:id/pause { confirm?, sendOutOfHours? }`; `POST /agents/generate/:jobId/apply { …, override?: { instructions?, faq?, policies? } }`; `GET /agents?productId=`; `GET /clients/tags?q=` → `{ tag, count }[]`; `GET /products?supplierId=`; `POST /shipments/labels { …, onePdfPerOrder?, includeRecap? }`; report filters `source`, `channelId`, `groupBy` where `REPORT_DEFINITIONS` lists them; WS `resync { since }` → `{ at, since, conversations, orders, notificationsUnread }`, `conversation.typing { conversationId, userId?, ai?, active?, at }`, `product.updated.originSessionId`.

## Recette of 22–24/11/2026 — API changes

| Route / type | Change |
|---|---|
| `OrderListItemView`, `OrderView` | `noDelivery: boolean` — an order that is not delivered (services only). Its `actions` carry no `prepare`, `send_courier`, `ship_manual`, `edit_address`; primary action `deliver` once confirmed. |
| `POST /orders/:id/status` | `ORDER_ADDRESS_REQUIRED` does not apply to a `noDelivery` order. 422 `ORDER_LINE_VARIANT_MISSING {product}` when a line’s product has variants and the line has none. |
| `OrderItemView.stockWarning` | `insufficient` drives the « Stock » check of the confirm dialog. |
| `ProductListItem.aiState`, `stockDetail.availableForAi`, card preview `visibleToCustomers` | `proposed` / visible also for a `pending` product that has an approved version. |
| `GET /products?agentId=` / `?noAgent=1` | « sold by an agent » = in the agent’s scope and showable by the AI (03 L60). |
| `POST /products/bulk/price`, product import (update) | Clear `oldPrice` when the new price reaches it. Products export never writes an old price ≤ price. |
| `GET /channels/:id/analysis` | `items[].duplicateOf` is recomputed on read for a finished result. |
| `GET /invitations/:token`, `POST /invitations/:token/accept` | 410 `INVITATION_EXPIRED` carries `details: { reason: "accepted" }` for an invitation already accepted. |
| `GET /billing/checkout/return` | `failureReason`: `canceled`, the bank’s reason, or `null` — never `PAYMENT_FAILED`. |
| `POST /admin/workspaces/:id/extend` | 422 `PLAN_IS_FREE` on a Free-plan workspace; the `extend_trial` action is disabled with that reason. |
| `GET /admin/workspaces/:id/plan-preview?planId&cycle&when` | `admin.workspaces.write`; `AdminPlanPreviewDto { before, after, …, paused: { type: 'channel'|'agent'|'member'; id; name }[] }` (UX-133): price, end of period and credits of the change, nothing written; `paused` (22/12) = what the limits of the new plan put on hold when it applies (`LimitService.preview`, the rule of the merchant's own window), empty while a trial goes on. |
| `GET /admin/subscriptions` rows | `nextAmount` (what the renewal will cost), action `edit`, sort `±currentPeriodEnd`; QA 13/12: `nextPlan { id, slug, name } \| null` and `nextCycle` (the change booked for the renewal). |
| `POST /admin/plans/:id/archive\|restore`, `DELETE /admin/plans/:id` (QA 13/12) | Body `{ reason }` (≥ 10 characters, else `422 ADMIN_REASON_REQUIRED`); the delete answers `409 PLAN_IN_USE` first. `impact.priceChangeAt` = the first renewal the new price reaches, null when it reaches nobody. |
| `AgentDto.productIds` | Used by the Knowledge tab for the products added one by one. |
| Shipment `error` | `{ code: COURIER_VALIDATION, field, message }`: `field` names the refused field (phone, commune, address, wilaya, weight, cod, stopdesk). |
| Config | `AI_STABLE_TOOLS` (`on` / `off`, default `off`), `AI_REPLY_THINKING` (`low` / `off`, default `low`), `PAYMENT_DRIVER`, `CHARGILY_MODE`. |

Same table as `../specs/06-api.md` (last section); the names above are the contract.

## Changes of 26/11/2026 — the agent learns from the team (owner decision)

- `AgentDto` (list and detail): `autonomy: { pct: number | null; conversations: number; handoffs: number; days: 30 }` and `learningPending: number` (FAQ suggestions learnt from the team, waiting for a review).
- `AgentFaqDto.source` gains `human_reply`; new field `sourceConversationId: string | null`. A `human_reply` entry with `isActive: false` is a suggestion: approved by `PATCH /agents/:id/faq/:fid { isActive: true, answer? }` (permission `agents.manage`; `AGENT_FAQ_LIMIT` applies at that moment), ignored by `DELETE /agents/:id/faq/:fid`.
- `AgentMetricsDto.handoffs` / `resolutionRate`, analytics `autonomyPct`, channel `aiResolutionPct30d`: now counted per conversation (a conversation with at least one AI turn that ended in a hand-off), `unknown` turns and hand-offs by a member no longer count (`packages/shared/src/autonomy.ts`).
- Job `learn-from-reply` (queue of the jobs, id `learn:<conversationId>:<handoffAt>`, delay 10 min), queued through the outbox in the transaction of the member's message.

## Client list of 02/12/2026 — API changes

| Route / type | Change |
|---|---|
| `GET /orders`, `/orders/stats`, `/orders/export` | filter `importJobId` (uuid, else 422): the orders of one import, workspace-scoped. |
| `POST /orders/import`, `/orders/import/mapping` | `OrderImportPreviewResult.rows[].warnings?` (`ORDER_INSUFFICIENT_STOCK { product, beyond }`, the row stays valid) and `rows[].noDelivery?`. 21/12 (client row 80): mapping fields `deliveryType?`, `stopdesk?`; `rows[].values.isStopdesk? / stopdeskId? / stopdeskName?` (office row; absent on a home row); warning `NOT_FOUND { office, wilaya, offices }` on `stopdesk` (office named but not found: imported as an office order without an office); row errors `VALIDATION_ERROR` on `deliveryType`, `WILAYA_NOT_SERVED { reason: 'stopdesk', wilaya }`; the `address` column is not required when `deliveryType` or `stopdesk` is mapped. Required columns: `clientName, phone, items`; `wilaya, address` unless every order of the file is made of services only (decided by the preview job, `IMPORT_COLUMNS_MISSING`). Commit refuses `ORDER_ADDRESS_REQUIRED` a `noDelivery` row whose product is now tracked. |
| Product import report | `report.variants?` = variant rows written; notification variant `job.finished.importVariants { imported, variants, skipped }`. |
| `ORDER_INSUFFICIENT_STOCK` `details` | `{ productId, variantId, available, physical, reserved, free }` (reserved = other unconfirmed orders). |
| `OrderItemView.stock` | `{ physical, reserved, free } \| null` — `new` orders, tracked lines. |
| `PATCH /orders/:id` items | a member without `orders.money` may keep the price of a line that had no variant when it gets one. |
| `POST /stock/adjustments` | `reason` must fit `type` (see `StockAdjustmentDto`). Shop option `reservedStockRemoval` (21/12): `out` / `set` downwards that would leave fewer units than the `new` orders hold ⇒ `422 STOCK_INSUFFICIENT { available: free }`, `fields.quantity`, `details { productId, variantId, available, physical, reserved, free, forceable }` — `warn` (default): passes with `force: true`; `refuse`: never; `allow`: not checked. `POST /stock/movements/:id/reverse` of a manual entry: same refusal (`forceable: false`, no `force` on a reversal). |
| `send_courier` action | `DELIVERY_ORDER_ALREADY_SENT` carries `reasonParams { provider }` (`manual` = self-delivery). |
| `GET /shipments`, `GET /delivery/overview`, `GET /orders/stats` | `noDelivery` orders are not « to send »; `lastEvent=gt5d_stale` / tab `no_movement` include `stale` parcels. |
| `PlaygroundTurnDto.cards[]`, `SharedTestReplyDto.cards[]` | `gallery?: string[]` — every picture of the product (`productPhotos`). |
| `GET /orders/unfinished?page&pageSize&status=open\|closed&reason&q` (ORD-13) | `UnfinishedOrderView[]` + `meta`; `GET /orders/unfinished/stats` → counts by reason. `orders.read`. Types in `packages/shared/src/schemas/unfinished-orders.ts`. |
| `GET /orders/unfinished/:id/draft`, `POST /orders/unfinished/:id/handle`, `/:id/reopen` | the values of the order form; close by hand / reopen. `orders.write`, another workspace ⇒ 404. WS `order.unfinished { id }`. Shop option `unfinishedOrderRows` (21/12, 04 §21): with `per_request` (default) a conversation may hold several open rows — `reopen` next to another open row is accepted (`per_conversation`: `409 CONFLICT`, as before), and for an open row the customer is no longer on (a newer request of the conversation is open, or they wrote again after 6 h of silence) `UnfinishedOrderView.lastActivityAt` is the last message of that request and `live` is false; when a newer open row exists, `customer.name` / `phone` / `phone2` of the older row and the `client` of its `draft` fall back on those of the newest open row where the older row has none (nothing is written on it), and `?q=` (name or number, `status=open`) matches every open row of the conversation; no field added. |
| AI `create_order` | result and `recap` gain `discount?` (packs of the order) and `recap.packOffer?` `{ id, sourceId, name, price, was, discount }`; the order's `discount` column holds it. |

## Points of 21/12/2026 — super admin (reports, plans, settings, health)

| Endpoint / type | Change |
|---|---|
| `SafetyReportView` (`GET /safety/reports`, `POST /safety/reports`, `GET /safety/reports/:id`) | `targetLabel: string \| null` — what was reported: the product's name for a `product` report, otherwise the client's name (of the report or of its conversation). |
| notification `report_resolved` | deep link `/settings/security#reports` (mobile `djaber://settings/security#reports`): the block « Vos signalements à Djaber ». |
| `ReportAdminDto.actions[]` (`GET /admin/reports`, `/admin/reports/:id`) | `block_confirmed` on a `merchant` report and `platform_blacklist` on a report without phone are disabled with `reasonCode: 'VALIDATION_ERROR'` + `reasonParams.cause` ∈ `report_about_merchant \| report_without_phone`. |
| `POST /admin/reports/:id/decide` | `decision: 'block_confirmed'` on a report of type `merchant` ⇒ `422 VALIDATION_ERROR { decision }`. `reported_to_meta` records the decision only (no call to Meta). |
| `POST /admin/support/tickets/:id/messages` (22/12) | optional `expectedStatus: TicketStatus` = the status the sheet shows (sent with every public answer; an internal note sends none). The ticket is read under a lock; when it is `resolved` and `expectedStatus` says otherwise ⇒ `409 CONFLICT` with `details: { status }` (the status now) — nothing is posted, nobody is notified. Without `expectedStatus`, or with `expectedStatus: 'resolved'`, a public answer reopens a resolved ticket as before. `closed` ⇒ `409 TICKET_CLOSED`. |
| `POST /admin/support/tickets/:id/{resolve\|reopen\|…}` (22/12) | the status is checked and changed under the same lock: of two « Résoudre » sent together one answers 200, the other `409 CONFLICT`; one audit line, one notification. |
| `POST /support/tickets` (22/12) | at most 10 tickets an hour per workspace, channels `web` + `mobile` (`TICKETS_PER_HOUR_MAX`, tickets opened by support not counted): the 11th ⇒ `429 RATE_LIMITED { retryAfter }` + header `Retry-After`, nothing created. On success the mail `support/ticket-received` is queued in the same transaction (to the author, locale = `SupportTicket.context.locale`, params `number`, `subject`, `dueAt`, `url`). |
| `ReportAdminDto.target.meta.conversationId` (22/12) | present when the report has a conversation (types `conversation`, `customer` reported from a thread, `ai_message`): the treatment panel links it to the read-only viewer `/admin/viewers/conversations/:id` (`GET /admin/conversations/:id?reason` → `viewer.open`; `POST /admin/conversations/:id/unmask` → `viewer.unmask`, super admin only). |
| `ReportAdminDto.excerpt[]` (22/12) | at most 10 lines (04 §13): the reported message, at most the 4 that followed it and the ones before it; with no message named, the 10 last messages. Phone numbers are masked — the customer's number on file and any number typed in a message. |
| `POST /safety/reports` with `type: 'ai_message'` (22/12) | also writes `AgentInsight(type='error', detail='reported_by_team:<reason>')` for the agent of the reported answer, in the same transaction (03 §24 SAFE-03); read with `GET /agent-insights?agentId&type=error`. |
| `ModerationItemDto.aiOpinion` (D16, 22/12) | the opinion of the AI model on this version of a product (04 §12 « AI reading »): `reason` is one French sentence written by the model, `decided` says the AI took the decision alone (then `reviewer` is null and the item is `auto_approved` or `rejected` with `reasonTemplateKey: 'ai_review'`). `null`: not read (switched off, no answer, older content version, not a product). `aiFlags` keeps the alerts of the local rules only. `GET /admin/moderation/items/:id` `history[].byAi: true` marks an earlier review decided by the AI. Merchant side: `moderationDetail.history[].actor = 'ai'` for such a decision; `GET /products/:id/moderation` never returns the opinion. |
| `ModerationItemDto.agent.excerpt` (22/12) | the merchant's own instructions, first 400 characters (`promptExcerpt`): the « [STYLE …] » block generated from the agent settings is never part of it. |
| `POST /me/devices` | the limit is the platform setting `limits.maxDevices` (1–100, default 20); `DEVICE_LIMIT { max }` carries the limit in force. |
| `POST /admin/plans`, `PATCH /admin/plans/:id` | `isActive?: boolean` (creation: default `true`). `isFeatured: true` unsets `isFeatured` on every other plan in the same transaction, without a new version for them; audit `after.unfeatured: slug[]`. |
| `POST /admin/queues/:name/replay-failed` | → `{ queue, replayed, remaining, max, jobIds }` (`QueueReplayAllDto`): `max` = `QUEUE_REPLAY_ALL_MAX` (1 000) failed jobs per call, `remaining` = failed jobs still in the queue after it. |
| `ADMIN_TEXT_MAX` (`packages/shared/src/schemas/admin-ops.ts`) | maximum of the ADM-13 texts: `reason` 500, `flagDescription` 500, `metaNotes` 1 000, `legalUrl` 2 048, `email` 254, `localized` 2 000 (each language of an `OpsLocalizedText`: maintenance text, incident banner, update message, incident title / body, canned reply), `postMortem` 10 000 (resolution of an incident), `flagKey` 60; over it ⇒ `422` with `fields.<name>: 'validation.length'` (`value.accountDeletionUrl` / `value.dpoEmail` for the legal contacts). |
| `PUT /admin/app-versions/:platform` (22/12) | `minVersion`, `recommendedVersion`, `latestVersion` are written `x.y.z` — exactly three numbers (`APP_VERSION_RE`, `isAppVersion` in `packages/shared/src/schemas/admin-ops.ts`); anything else ⇒ `422 VALIDATION_ERROR` with `fields.<name>: 'validation.appVersion'`. The versions the phones send (`X-App-Version`, `GET /app/version?version=`) keep their own, wider rule. |
| `POST /admin/agent-presets/:id/versions/:v/{test\|publish}` (22/12) | French AND Arabic are required to publish (`PRESET_REQUIRED_LOCALES`, 04 §18): the `locales` check carries `params.missing` (every empty language) and `params.required` (the required ones that are empty; empty string ⇒ `ok`); publish ⇒ `422 PRESET_LOCALE_INCOMPLETE { locales }` with `locales` = `fr`, `ar` or `fr, ar`. English may stay empty. |
| `GET /status` → `banner` (22/12) | also read by the merchant web shell (every 60 s, with the maintenance window): a non-null `banner` is shown on every merchant screen, right after the « suspendu » banner, with a link to `/status`. No new endpoint. |

## PV-DJABER-03 D6 / D9 / D7 (22/12/2026) — delivery company wished for an order, courier name read by the customer

| Route / type | Change |
|---|---|
| `OrderView.preferredCourier` | `{ id, displayName, by: 'customer' \| 'merchant' \| 'cheapest' } \| null` (`PreferredCourierView`) — the delivery company wished for the order and who named it. Information only (04 §1.1): no send route reads it. Not in the list rows. |
| `PATCH /orders/:id` | optional `preferredCourierId: uuid \| null` (`UpdateOrderSchema`). An active courier account of the workspace ⇒ `preferredCourierBy = merchant`; `null` clears; the current value ⇒ no change. `422 VALIDATION_ERROR { fields: { preferredCourierId: 'validation.id' } }` (not a uuid) / `'validation.invalid'` (unknown, another workspace, switched off, or an order that is not delivered). Permission `orders.write`, `version` required (409 as before), read-only orders ⇒ `ORDER_TERMINAL` as for any field but notes. History row `field = preferredCourier` (`from` / `to` = displayed names, `to = ''` when cleared); WS `order.updated` with `changed: ['preferredCourier']`. |
| `POST /orders/:id/calls` | optional `preferredCourierId: uuid \| null` (`CallLogSchema`), same validation and effect, in the transaction of the call (a refused value logs no call). Absent = unchanged. A call on a closed order (`ORDER_CALL_ON_TERMINAL` warning) leaves it unchanged. |
| Shop option `courierQuestion` | `PATCH /workspace { options: { courierQuestion: 'office' \| 'off' \| 'always' } }` (`workspace.settings`), default `office`. |
| Shop option `cartReminders` (24/12/2026, PV-01 D4; PV-DJABER-04 point 7) | `PATCH /workspace { options: { cartReminders: 'off' \| 'one' \| 'two' \| 'three' } }` (`workspace.settings`), default `off`; no plan check any more (31/12). `WorkspaceDto.cartReminders: { enabled: boolean; sender: 'platform' \| 'ai' }` — the platform rule (read-only); `WorkspaceDto.cartReminderText: { fr; ar; en }` — the shop's own text of the reminders (`''` = the platform text). `PUT /workspace/cart-reminder-text { fr, ar, en }` (`workspace.settings`, audited `workspace.cart_reminder_text`): each language ≤ 1000 characters, trimmed; `{shop}` the only variable (any case, stored `{shop}`), another `{…}` ⇒ `422 fields.<lang>: 'validation.invalid'`; a missing language or an unknown key ⇒ `422`; answers the `WorkspaceDto`. Plan feature `cart_reminders` in `PLAN_FEATURES`; `CreditAction.cart_reminder` (ledger action, filter `GET /credits/ledger?action=cart_reminder`). |
| AI `create_order` | the `CONFIRMATION_REQUIRED` result of the first recap may carry `recap.courierChoice: { id, name }[]` (two or more companies: the recap asks the question). The created order gets `preferredCourierId` / `preferredCourierBy` (`customer`: named by the customer after the question; `cheapest`: home delivery under `office`); the tool takes no argument for it. |
| AI `lookup_order`, `customer.orderShipped {courier}`, inbox template `{courier}`, `GET /track/:token` `courier` | the « Nom affiché » of the courier account, else the provider's public name (D7, `customerCourierName`). |

## Back office V3 (23/12/2026) — `admin/bo/*` and additions to the admin routes (specs 15)

Every route is `@Platform()` + `@RequirePlatformRole(<key>)`; reads only unless said. Schemas: `packages/shared/src/schemas/backoffice/<area>.ts`.

| Route | Contract |
|---|---|
| `POST /admin/impersonation/sessions` | body gains `mode?: 'read' \| 'write'` (default `read`; `write` needs `admin.workspaces.act`, else `403 FORBIDDEN`); answer gains `mode`, `policy { messageCustomers, secrets, members, exportCustomers }`; `ImpersonationSessionDto.mode`. Under a write session a refused request answers `403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION` with `details { rule, mode }` (04 §17). |
| `PUT /admin/settings/impersonation` | `{ value: { messageCustomers, secrets, members, exportCustomers }, reason }` (`admin.settings.write`, super admin): the four switches of 04 §17, all `false` by default. |
| `GET /admin/bo/home` | `admin.overview.read` → `BoHomeDto { counters { ticket, ticketsLate, payment, product, appeal, report, trial, channel }, todo: BoHomeTodoDto[] (≤ 8 per kind; late first, then the oldest), platform { days: 30, activeShops, newShops, revenue, aiReplies } }`. `BoHomeTodoDto { kind, id, workspace { id, name } \| null, since, late, ref, label, amount, code, detail }` — never a customer's name or phone. |
| `GET /admin/bo/home/search?q=` | `admin.overview.read`; `q` 2–80 characters (`422 VALIDATION_ERROR`); `BoHomeSearchDto { shops[], accounts[], pages[], tickets[], invoices[] }`, ≤ 5 per group; `%` `_` literal. |
| `GET /admin/bo/shops/:id/orders` | `admin.workspaces.read`; `from`, `to` (≤ 366 days, default 30 days), `status`, `source`, `provider`, `channelId`, `wilayaId`, sort, paging → orders without any customer field + `meta.stats`. Unknown shop ⇒ 404. |
| `GET /admin/workspaces` | + filters `courier`, `platform`, `agentState`, `renewal`, `needsReconnect`, `minOrders`, `maxOrders`; sorts `status`, `plan`, `periodEnd`, `creditsUsed`, `pages`, `orders`, `lastActivityAt`; row `periodEnd`, `members`. |
| `GET /admin/users` | + filter `memberRole`; sorts `name`, `status`, `emailVerified`, `totpEnabled`. |
| `GET /admin/bo/moderation/{summary,products,decisions,appeals,shops,rules}` | `admin.moderation.read`; lists paginated, sort keys whitelisted (`422 VALIDATION_ERROR` otherwise). |
| `GET /admin/reports`, `GET /admin/blacklist` | + `reason` (reports), `sort` (both). Without `sort` the order is unchanged. |
| `GET /admin/bo/support/summary`, `…/canned-replies` | `admin.support.read`; canned replies with `used30d`, `q`, `category`, `locale`, sort. |
| `GET /admin/bo/support/deletions` | `admin.deletion.read`: account and customer-data requests in one list (`type`). |
| `GET /admin/bo/support/incidents` | `admin.health.read`. |
| `POST /admin/bo/support/tickets/:id/priority` | `admin.support.write`; `{ priority }`; audit `support.priority`; closed ticket ⇒ `409 TICKET_CLOSED`. |
| `GET /admin/support/tickets` | + `sort` (`sla`, `number`, `subject`, `workspace`, `priority`, `status`, `createdAt`), `createdFrom`, `createdTo` (`YYYY-MM-DD`). Without `sort`: the urgency order. |
| `GET /admin/bo/payments/summary` | `admin.billing.read` → `BoPaymentsSummaryDto` (counts per tab, collected this month, to record, pack purchases of the month, promo codes). |
| `GET /admin/subscriptions`, `/admin/invoices`, `/admin/credit-packs/purchases`, `/admin/promo-codes` | + filters (subscriptions `workspaceId`, `from`, `to`; invoices `id`, `method`, `planSlug`, `toRecord`; purchases `packId`, `workspaceId`) and sort keys; rows gain `owner` (subscription), `subscription` (invoice), `invoice`, `method` (purchase). The purchases search also matches the store transaction id and the invoice number. |
| `GET /admin/bo/social/pages` | `admin.workspaces.read`; `q`, `platform`, `status`, `workspaceId`, `planSlug`, `agent`, `agentId`, `period` (`24h \| 7d \| 30d`), `lastMessageFrom` / `lastMessageTo`, sort, paging → `BoSocialPageRowDto[]` with `figures { received, aiAnswered, aiRatePct, orders }`. No customer field. |
| `GET /admin/bo/social/pages/:id`, `GET /admin/bo/social/summary` | `admin.workspaces.read`: record of one page; tiles and tab counters. |
| `GET /admin/bo/social/meta` | `admin.health.read`: state of the link with Meta (driver, webhooks received / refused, pages waiting). Never calls Meta. |
| `GET /admin/audit-logs` | + filter `origin`, sorts `actor`, `kind`, `reason`; `AuditLogDto.context.impersonation { sessionId, mode, reason, startedAt, endedAt, actionsCount, ticket }` on the lines of a session inside a shop. |
| `POST /admin/audit-logs/export` | + `origin`, `includeDiff` (false drops before / after), `reason` (written on the `audit.export` line). |
| `GET /admin/bo/journal/options` | `admin.audit.read`: kinds of object for the « Objet » filter. |
| `GET /admin/bo/settings/contents` | `admin.cms.read`: CMS entries of a type, sort on every column, `meta { counts, categories, editors }`. |
| `GET /admin/bo/settings/team/activity` | `admin.team.read`: journal lines per member over 30 days. |
| `GET /admin/bo/settings/failed-jobs` | `admin.health.read`: failed jobs of every queue (`queue`, period, `q`, sort); ≤ 500 newest per queue, `meta.capped`. |
| `POST /admin/bo/settings/failed-jobs/:jobId/discard` | `admin.health.write`; `{ queue }`; audit `queue.discard`; not failed ⇒ `409 CONFLICT`; a second call ⇒ 404. |
| `GET /admin/bo/ai/instructions` | `admin.ai.read`: `{ text, version, updatedAt, updatedBy, maxChars, defaultText, isDefault, versions[] (20 newest), versionsTotal, templates[] }`. Nothing saved ⇒ `version` 0 and `text` = `defaultText` (the original text: the conversation rules of the code). |
| `PUT /admin/bo/ai/instructions` | `admin.ai.write`; `{ text (≤ 12 000), reason (≥ 10), version, allowEmpty? }`; an empty text without `allowEmpty: true` ⇒ `422 fields.text`; stale version ⇒ `409 CONFLICT`; short reason ⇒ `422 ADMIN_REASON_REQUIRED`; stored as `{ text, mode: 'full' }`; audit `setting.update` (`PlatformSetting ai_instructions`). |
| `POST /admin/bo/ai/instructions/restore` | `admin.ai.write`; `{ version, reason, readVersion? }`; unknown version ⇒ 404. |
| `POST /admin/bo/ai/instructions/templates` | `admin.ai.write`; `{ name (2–60), text (1–12 000) }` ⇒ 200 with the instructions DTO; same name (case ignored) ⇒ replaced; a 21st name ⇒ `422 fields.name`; audit `setting.update` (`PlatformSetting ai_instructions_templates`). Changes nothing for the agents. |
| `DELETE /admin/bo/ai/instructions/templates/:id` | `admin.ai.write`; unknown model ⇒ 404; audit `setting.update`. |
| `GET /admin/bo/ai/pricing-versions` | `admin.ai.read`: every pricing version with its state (in force / scheduled / past). |
| `GET /admin/bo/ai/usage`, `/costs`, `/quality`, `/learning` | `admin.ai.read`; `period` (`7d \| 30d \| 90d`) or `from` + `to` (≤ 366 days), `groupBy`, `sort`, paging, `q`, `workspaceId`, `planSlug`, and `modelId` / `use` / `type` / `state` where relevant. Counts and amounts only — no customer text. |
| `GET /admin/bo/reports/{overview,shops,sales,delivery,social,customers,exports}` | `admin.overview.read`; `period` (`7d \| 30d \| 90d`) or `from` + `to` (≤ 366 days), `compare`, `workspaceId`, `planSlug`, `groupBy`, `sort`, paging → `{ data: Bo<Tab>RowDto[], meta: { range, previous, groupBy, kpis[], chart, page… } }` (`exports`: `data: BoReportsExportRowDto[]`, `meta.requesters`). Counts and amounts only — no customer field. |
| `GET /admin/bo/reports/ai` · `GET /admin/bo/reports/revenue` | `admin.ai.read` · `admin.billing.read`; same query. |
| `POST /admin/bo/reports/exports` | `Idempotency-Key`; `{ report, …the filters of the table }` → `202 { jobId }` (CSV, ≤ 5 000 lines); `admin.billing.write` for `revenue`, `admin.overview.write` for the others, else `403 FORBIDDEN`; audit `report.export`. |

## Shops and ERP (28/12/2026) — CDC §8.4, specs 16 (zod + types: `packages/shared/src/schemas/stores.ts`)

| Route | Permission | Body → answer |
|---|---|---|
| `GET /store-connections` | `integrations.manage` | `StoreConnectionsOverviewDto` (list, plan feature, limit 5, actions) |
| `POST /store-connections` | `integrations.manage` | `CreateStoreConnectionSchema` → 201 `StoreConnectionCreatedDto` (`connectionKey` once, plugins only). `PLAN_FEATURE_REQUIRED` 403, `STORE_LIMIT` 422, `STORE_URL_INVALID` 422 |
| `GET /store-connections/:id` | `integrations.manage` | `StoreConnectionDetailDto` (100 last problems, last exchanges) |
| `PATCH /store-connections/:id` | `integrations.manage` | `UpdateStoreConnectionSchema` → `StoreConnectionDto` |
| `DELETE /store-connections/:id` | `integrations.manage` | 204; products, quantities and orders stay |
| `POST /store-connections/:id/rotate-key` | `integrations.manage` | `StoreConnectionCreatedDto`; the old key stops at once |
| `POST /store-connections/:id/sync` | `integrations.manage` | `{ full? }` → 202; `STORE_SYNC_KIND` 409 (Sage, or shop not connected yet) |
| `POST /store-connections/:id/issues/:issueId/ignore` | `integrations.manage` | `StoreConnectionDetailDto` |
| `POST /store-connections/:id/import-file` | `integrations.manage` | multipart `file` (Sage articles) → 202; `STORE_FILE_INVALID` 422, `CONFLICT` 409 while a file is read |
| `POST /store-connections/:id/export-orders` | `integrations.manage` | `{ all? }` → `{ fileName, content, count }` (Sage orders, CSV) |
| `GET /orders/:id/stores` | `orders.read` | `OrderStoreRefDto[]` |
| `POST /store-sync/hello` | public, signed (`x-djaber-connection`, `x-djaber-signature`) | `StoreHelloSchema` → `{ connected, name }`; 401 `STORE_AUTH_FAILED`, 422 `STORE_CURRENCY_UNSUPPORTED` |
| `POST /store-sync/ring` | public, signed | `{}` → `{ ok }`: something changed in the shop |

### PV-DJABER-04 point 3 (24/12, built 29/12) — the page's invitation to review it

| Route | Permission | Body → answer |
|---|---|---|
| `PUT /channels/:id/review-invite` | `channels.manage` | `{ enabled: boolean, text: string ≤ 500 }` → `ChannelDto`; `enabled` without a text ⇒ 422 `validation.required` (`text`); empty text clears it; audited `channel.review_invite_set` |

After a rating of 4 or 5 (PV-DJABER-02 D5), the thank-you is followed by the page's text with one link button (Meta button template): « Noter la page » → the Facebook page's reviews tab, « Voir le profil » → the Instagram profile (read from the page name « @username »). Switched off, no text or no link ⇒ the thank-you alone. The Djaber review links (`review_links`, D12) are no longer sent to customers.

### PV-DJABER-04 point 5 (24/12, built 29/12) — « Évaluation » in the orders list

| Where | What |
|---|---|
| `GET /orders` | `rating` on each row (`Order.reviewRating`, 1 to 5, PV-DJABER-02 D5; null = none); `reviewRating=1,2,3,4,5,none` (several ⇒ any of them; `none` = not rated yet); `sort=reviewRating` / `-reviewRating` (no rating last both ways) |
| `GET /orders/export` | column « Évaluation » / « Rating » / « التقييم » in the standard columns, after « Livraison (statut) »: the number alone, empty without a rating (XLSX / CSV; not in the PDF) |

### PV-DJABER-04 point 6 (24/12, built 29/12) — « Évaluation » of the products

Read from the orders each time (no stored figure, no schema change): the average of `Order.reviewRating` (1 to 5, PV-DJABER-02 D5) over the orders of the shop that hold the product — all its variants together, an order with several lines of it counted once — rounded to one decimal, with the number of those rated orders. A variant: the same over the orders holding that variant.

| Where | What |
|---|---|
| `GET /products` | `rating` on each row; `sort=rating` / `-rating` (no rated order last both ways); `rating=4plus,3plus,under3,none` (several ⇒ any of them; ≥ 4 · ≥ 3 · < 3 · none, on the rounded value); an unknown value ⇒ 422 `VALIDATION_ERROR` |
| `GET /products/:id` | `rating` of the product and of each variant |
| `GET /products/export` | last column « Évaluation » / « Rating » / « التقييم »: the number alone, empty without a rated order; product line = product, variant line = variant; filters and sort of the list kept. The import maps that header to nothing (ignored) |

Merchant only: the AI tools, the customer messages and the public pages never read it.

### PV-DJABER-04 point 7 (24/12, built 31/12) — the reminders to a silent customer, ruled by the platform

Choices of Houssem 31/12; replaces the paid reminders of PV-DJABER-01 D4 (24/12) — the corrected PV says « no payment part ». New column `Workspace.cartReminderText Json?` (migration `20261231100000_workspace_cart_reminder_text`, founder approval relayed by Houssem 31/12).

| Where | What |
|---|---|
| `PUT /admin/settings/cart_reminders` | `{ enabled, sender }` — off ⇒ no shop sends any reminder, whatever its option (kept); `platform` ⇒ the shop's own text, else the platform text, free; `ai` ⇒ the shop's AI writes each reminder, at the price of an AI reply (`CreditCosts.text`, ledger action `cart_reminder`) |
| job `jobs / cart-reminders-fanout { version, change }` | `change` = `off` \| `on_platform` \| `on_ai` (`cartRemindersChange`; off before and after ⇒ no job): every active shop gets `platform_announcement { kind: 'cart_reminders', change }` — owner and admins (`workspace.settings`), bell + e-mail by their preferences, key `cart_reminders:<version>:<workspaceId>`, deep link `/settings/options` |
| `GET /workspace` | `cartReminders: { enabled, sender }`, `cartReminderText: { fr, ar, en }` |
| `PUT /workspace/cart-reminder-text` | the shop's text, one for the three reminders (see the shop option row above) |
| AI | purpose `cart_reminder` on the `text` route, no tools: system `AI_REMINDER_SYSTEM`, input `{ shop, language, reminder: first\|middle\|last, messages: last 12 }`; the answer is cleaned (`cleanAiReminder`: no quotes, no braces, no link, ≤ 600 characters) |

### PV-DJABER-04 point 8 (24/12, built 31/12) — the clients for the merchant's campaigns

Choices of Houssem 31/12. Read from the orders and the client's profiles each time (no stored figure, no schema change). The « Évaluation » of a client is the average of `Order.reviewRating` (1 to 5, D5) over its rated orders, rounded to one decimal, with their number.

| Where | What |
|---|---|
| `GET /clients` · `GET /clients/export` | `rating=4plus,3plus,under3,none` (several ⇒ any of them; ≥ 4 · ≥ 3 · < 3 · no rated order, on the rounded value); an unknown value ⇒ 422 `VALIDATION_ERROR`. The « Créé le » filter (`createdFrom` / `createdTo`, presets 7 j / 30 j / custom) is unchanged |
| `GET /clients` (31/12, Houssem) | each row (`ClientListItemView`) carries `rating: { average, count } \| null` — the list column « ÉVALUATION » (★ 4,3 (3), « — » without a rated order); `sort=rating` / `-rating` (lowest / best first, then the most rated orders; the clients without one always last; paged from the sorted ids, like `name`) |
| `GET /clients/:id` | `rating: { average, count } \| null`; `socialNames: { facebook: string \| null; instagram: string \| null }` — `ClientIdentity.displayName` of the client's profiles on the shop's Facebook / Instagram pages (distinct, joined « , ») |
| `GET /clients/export` | 7 columns after « Étiquettes »: « Wilaya », « Commune » (the address the client page shows: the default one, else the last order's, not a cancelled one first; the commune's display name), « Nom Facebook », « Nom Instagram », « Conversation Facebook », « Conversation Instagram » (`<PUBLIC_WEB_URL>/<locale>/inbox/<conversationId>` of the client's latest conversation on that network; empty without one), « Évaluation » (the number alone, empty without a rated order). Headers in the export language (« Facebook name » / « الاسم على فيسبوك » …) |

Merchant only (`clients.read`; the export `clients.delete` as before).

