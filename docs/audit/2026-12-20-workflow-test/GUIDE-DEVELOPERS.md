# Workflow tests — guide for the developers (one page)

A **workflow case** is not « open a screen and look ». It is a chain of actions with several **factors** combined
(who orders, what product, which stock, which delivery, which path) and a check of **everything that must follow**
(stock, money, statuses, messages). Each case is one row of the matrix: factors · steps · expected · seen · verdict · screenshot.

## 1. Run the suite

**Start the local app** (once; nothing real is touched: couriers, payments, Messenger and the AI model are fake drivers):

```bash
pnpm i                      # the repo needs pnpm 12.4.2: if yours is older, use `npx -y pnpm@12.4.2 <command>`
pnpm infra:up               # Postgres + Redis, no Docker — keep this terminal open
pnpm --filter db exec prisma migrate deploy && pnpm --filter db seed
pnpm turbo run build --filter=@djaber/api...
node apps/api/dist/main.js  # terminal 2 — API on :4010
node apps/worker/main.js    # terminal 3 — worker on :4011
cd apps/web && NEXT_PUBLIC_DEV_GALLERY=1 NEXT_PUBLIC_API_URL=http://localhost:4010 pnpm build && pnpm start   # terminal 4 — web on :3010
```

`.env` must use the fake drivers (`AI_DRIVER`, `META_DRIVER`, `COURIER_DRIVER`, `PAYMENT_DRIVER` = `fake`, `MAIL_DRIVER=file`,
`STORAGE_DRIVER=local`) and `PUBLIC_API_URL=http://localhost:4010`, `PUBLIC_WEB_URL=http://localhost:3010`.

**Run everything** (about 2 hours, Chrome opens and you can watch):

```bash
pnpm test:workflow
```

| Need | Command |
|---|---|
| One area | `pnpm test:workflow --only stock` |
| One case | `pnpm test:workflow --grep ORD-012` |
| Without the browser window | `pnpm test:workflow --headless` |
| Only rebuild the report | `node tools/qa/workflow-report.mjs` |

Results land in this folder: `MATRICE-CAS.xlsx` (the matrix), `RESULTATS.md`, `screenshots/`, `transcripts/`.
Every failure is run a second time automatically: failed twice = **KO**, failed then passed = **UNSTABLE**.

## 2. Where things are

| What | Where |
|---|---|
| Browser cases (Playwright), one file per area | `apps/web/e2e-workflow/*.spec.ts` |
| The case wrapper (`wfCase`, `rec`, `userPage`, `until`) | `apps/web/e2e-workflow/support/kit.ts` |
| Ready-made helpers (create a shop, a product, an order, a parcel, pay…) | `apps/web/e2e/support/*.ts` |
| Server cases: AI conversations where the model's decisions are scripted | `apps/api/test/workflow/*.wf.spec.ts` |
| Report builder / runner | `tools/qa/workflow-report.mjs`, `tools/qa/workflow-run.mjs` |

Why two lanes: locally the AI model is a fake that cannot reach the order recap. The server lane scripts the model's
decision (« the model calls *create_order* with these lines ») and lets the **real server** write the recap, the
confirmation, the pack offer, the reminders. That is how the texts the customer receives are tested without paying a model.

## 3. Add a case

1. **Write the expected result first**, from `docs/specs` (business rules: `04-business-rules.md`) or from the client's
   point. If you cannot find the rule, that is already a finding: ask, do not guess, and never copy what the app does.
2. Copy an existing case of the same area and change the factors. Minimal shape:

```ts
wfCase(
  { id: 'STK-031', area: 'stock', kind: 'workflow',
    title: 'Cancel a confirmed order: the units come back',
    factors: { product: 'simple', stock: '10', order: '3 units, confirmed', event: 'cancel' },
    steps: ['Create the product with 10 in stock', 'Create and confirm an order of 3', 'Cancel the order', 'Open the stock movements'],
    expected: 'Stock back to 10; one movement « Retour » with the reason « Commande annulée » linked to the order.',
    spec: 'docs/specs/04-business-rules.md §3' },
  async ({ browser, request, rec }) => {
    // 1. act (API helpers for the set-up, the browser for what the user sees)
    // 2. rec.seen('stock 10 → 7 → 10; movement: return / order_cancelled')   ← BEFORE the checks
    // 3. const page = await userPage(browser, owner); await page.goto('/fr/…'); await rec.shot(page, 'movements');
    // 4. expect(...)                                                          ← the checks, last
  },
);
```

3. `kind`: `workflow` (a rule of the specs) · `bug` (a known client bug: write the RIGHT behaviour as expected; the case stays
   red until it is fixed, then it protects the fix) · `works` (a point said to work) · `question` / `baseline` (records
   what the app does today, checks nothing).
4. Run it alone (`--grep STK-031`), read the row, look at the screenshot.

**Rules that keep the suite honest**
- A red case is information. Never change `expected` or remove a check to make it green.
- First question on a red case: *is my test wrong (selector, timing) or is the app wrong?* Fix the test only in the first case.
- Check the side effects, not only the status: stock, reserved units, amount paid, cash, history, what the customer receives.
- One fresh shop per file (`shopOwner(request, 'prefix')`), unique phone numbers (`uniquePhone()`), no fixed waits: poll with `until(...)`.
- If a factor cannot be reached (needs a real courier, the real AI model…), write `rec.blocked('why')`: it shows as NOT TESTED, never as OK.
- No `mode: 'serial'`: one red case would skip every case after it. Each case stands alone.
- The runner starts Playwright once per spec file. Each start clears the local limiters (sign-up is 20 per hour per address), so keep one file under 20 sign-ups.
- A file that needs validated products has them approved by its own platform admin: a new product waits for « validation Djaber » and the AI does not see it before.

## 4. Write a bug

One bug = one ticket = one case id. Copy this and fill every line; if a line is empty the bug is not ready.

```
Title      : what is wrong, in one sentence, with the screen or the action (no « does not work »)
Case       : STK-014 (re-run: pnpm test:workflow --grep STK-014)
Version    : commit of the tested build
Factors    : product with variants · stock 1 · reserved 1 by an open order · role owner
Steps      : 1. … 2. … 3. …            (someone else must be able to follow them without asking)
Expected   : …                          + where the rule comes from (spec section, PV number, client row)
Seen       : …                          the exact text or number the app showed
Proof      : screenshots/STK-014--dialog.png
Frequency  : always / 1 time in N (an UNSTABLE case)
Severity   : blocker (money, stock or orders wrong; a workflow cannot be finished) · major (wrong result with a
             way around) · minor (text, display) — say why in one line
```

Before closing a bug: the case passes **and** the whole area still passes (`--only <area>`), then the fix goes into
`docs/specs` if a rule changed.

## 5. Let the client test

Give the client `FICHE-TEST-CLIENT.md`: each line is one action and the result she must see. Ask for the line number, a
screenshot and the order number when something differs — then reproduce it with a case here before touching the code.
