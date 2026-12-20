# Mehdi — ZR Express and Yalidine: finish the two integrations, then hand them to Houssem (29/11/2026)

## Where it stands (live server, 29/11)
**ZR Express** — new platform, `apps/api/src/modules/delivery/adapters/zrexpress-app.adapter.ts`
- Works: connection test, prices (fixed 25/11: a 400 on the origin falls back to the default list; « 0 DA » = not served),
  parcel creation, tracking, cancel (verified live 23/11 on CMD-1019).
- Open:
  1. The price request with `?fromTerritoryId=` answers **HTTP 400**; today we fall back on the default price list. Find
     the right call / parameter in ZR's docs so the prices of the sender's wilaya are used.
  2. ✅ **Done by Mehdi, 29/11 10:50 (5c7d072)**: parcels are moved to « Prêt à expédier » after creation and after the label. Before:
     we never moved a parcel to « **ReadyToDispatch** ». If ZR only collects parcels in that state, every parcel sent by
     Djaber waits at ZR (the test parcel of 09/11 was never collected). Check ZR's docs; if needed, add the step after
     creation (and its status mapping in `status-maps.ts`, where « OrderReceived » and « ReadyToDispatch » both show as « sent »).
  3. The shipping label (PDF) was never tested on a real parcel.

**Yalidine** — `apps/api/src/modules/delivery/adapters/yalidine.adapter.ts`, base `https://api.yalidine.app/v1`,
headers `X-API-ID` / `X-API-TOKEN`
- The adapter is written (create, label, tracking, cancel, prices, stop-desks / centers) from V1 and two open-source
  clients (05-integrations §2.4), but it has **never run against the real API**: no account, no sandbox.

## Your work
1. Read `docs/implementation/05-integrations.md` §2 (couriers) and the official API docs of each provider.
2. Compare our two adapters line by line with those docs: URLs, fields, statuses, errors, wilaya / commune codes,
   stop-desks, label, cancel, pagination, rate limits. Fix every gap.
3. ZR: the three open points above.
4. Yalidine: fill every unknown from their docs; a contract test with recorded answers (like ZR in
   `adapters/adapters.contract.spec.ts`, fixtures in `apps/api/test/fixtures/couriers/`); their statuses in `status-maps.ts`.
5. Tests: unit + contract green, integration `test/m6` green. Automated tests use only the fake adapters — never a real call.
6. Docs in the same commits: 05-integrations §2, one line per assumption in `docs/implementation/assumptions-log.md`.

## Rules
- You already push to `deploy/tester-fixes-2026-10-22`: keep doing so, small commits, tests green before each push.
  **Do not deploy** — the direction deploys, after reading the commits.
- No real parcel and no real Yalidine call without the owner's OK.
- Never read or copy the ZR key stored in Houssem's shop. Any Yalidine credentials come from the owner, into a
  git-ignored `.env` only — never in a file, a test, a commit or a message.
- Conventional commits, CLAUDE.md rules (tenancy, outbox, idempotent jobs, error catalogue, i18n fr / ar / en).

## Hand-over to Houssem
When it is done: write `docs/audit/recette-2026-11-23/COURIERS-TEST-GUIDE.md` — what changed, how to test each step in his
shop (H-07, ZR account already connected), what to expect, what must not be done (no real parcel without the owner) — then
tell the direction. After the deploy, Houssem tests it.
