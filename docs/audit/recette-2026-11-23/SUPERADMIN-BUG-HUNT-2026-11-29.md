# Super admin bug hunt — Sunday 29/11/2026 (Houssem) — to finish TODAY

Goal: find bugs, not confirm that things work. Every step mixes a real scenario with attacks on the places where Djaber
already broke (number fields, raw codes, wrong time zone, language leaks, two actions at once, wrong state changes,
limits, figures that disagree between screens).

## Rules (production)
- Super admin on https://djaber.vercel.app/fr/admin, merchant in another browser. **Only objects you create**, named
  « QA 29/11 … ». Never a real shop (not Lella Seba's two shops, not any merchant),
  never a real user.
- **Look, never change** (they act on every live shop): Fournisseurs IA (no switch / deactivate — « Tester » only),
  Tâches & santé (no pause / drain / replay, no incident), real plans and existing credit packs (no edit / archive),
  Paramètres plateforme and Versions de l'app (fill the form to see the validation, then **Annuler**), Préréglages
  d'agents and CMS (drafts only, never publish).
- Money: Chargily TEST mode only (test card). No real parcel. E-mails only to test addresses you own.
- « Two at once » tests: two tabs, or super admin in Edge + a second admin tab in a private window, at the same second.

## Report every bug the minute you see it
Anything wrong, even outside the current step (a wrong figure, a raw code, an English word on a French screen, a time one
hour off, a slow page, a missing audit line, a layout broken in Arabic): stop and tell your Claude at once —
`BUG — <page> — I did <…> — I saw <…> — expected <…> — <time> + screenshot`. It drafts the number (UX-109
onwards), you approve, it goes to the direction, you continue. Never keep a bug for the evening.
Your Claude may suggest edge values; you run each test yourself in the browser.

## The 12 attacks — use at least 5 on every screen you touch
1. **Two at once** — the same object in two tabs / two admins; save in both; double-click every button that saves or pays.
2. **Edge values** — 0, −1, 1.5, « 1,5 », 999999999, empty, only spaces.
3. **Nasty text** — Arabic + Latin mixed, emoji, 300 characters, spaces before / after, `<b>gras</b>`, a value starting with `=`.
4. **Time edges** — expiry today 23:59 / tomorrow 00:01 (Algiers = UTC+1), a date in the past, a period ending today.
5. **Wrong state** — act on something cancelled, expired, blocked or deleted.
6. **Interrupt** — refresh, back button or close the tab in the middle of a dialog or of a payment, then come back.
7. **Language** — switch fr → ar → en in the middle of a flow: no English / raw code in French, right-to-left correct in
   Arabic, e-mails and notifications in the reader's language.
8. **Rights** — paste an admin link into the merchant browser, a shop-A link into shop B: a clear 403 / 404, never data.
9. **Consistency** — the same figure in 3 places (admin page, merchant page, CSV / audit): identical, same date and time.
10. **Phone width 390 px** and browser zoom 200 %.
11. **Slow / offline** — DevTools › Network › « Slow 3G », then « Offline »: does the page warn, is anything saved twice?
12. **Exports** — open every CSV in Excel: Arabic readable, dates as dates, amounts as numbers, no formula run.

---

## Timetable
| Time | Block |
|---|---|
| 10:30–10:40 | **0. UX-104 retest** — « QA Test 2 »: voice « livraison l Oran ch7al ? », then « wach kayen Satin dress rouge ? » ×3 — Oran never written next to Bab Ezzouar |
| 10:40–11:05 | **S8 Paramètres plateforme (no saving)** |
| 11:05–12:00 | **S2 Moderation** |
| 12:00–12:50 | **S1 Client onboarding** |
| 12:50–13:30 | lunch |
| 13:30–14:15 | **S4 Billing** |
| 14:15–14:50 | **S5 Promo code and packs** |
| 14:50–15:20 | **S6 Impersonation and privacy** |
| 15:20–15:45 | **S3 Support** |
| 15:45–16:05 | **S7 Accounts** |
| 16:05–16:30 | free bug hunt: the 12 attacks on the 3 pages where you found the most bugs today |
| 16:30–16:45 | **S9 end** |
| 16:45–17:00 | report in « Djaber AI »: log, proofs, list of UX numbers |

If a block runs late: cut its free exploration, never the next block nor the report.
Later this week Mehdi hands you the ZR Express / Yalidine work to test — a separate guide will come with it.

---

## The scenarios
**S8 — Paramètres plateforme without saving** · every setting: open its history; invalid values (impersonation
under 5 min, text in a number, 300 characters, only spaces) — the error must say what is wrong — **Annuler**; the same
setting open in two tabs (what does the second save say?) · Versions de l'app: « 1.2 », « 1.2.3.4 », « abc » → clear
errors → **Annuler** · Fournisseurs IA: « Tester » on each provider, read routing and cost calculator · Tâches & santé:
read only · super admin home: count yourself the shops, the trials ending this week, the AI cost of the period in the lists —
the home totals must match.

**S2 — Moderation that tries to get past the filter**
1. In your QA merchant shop, a forbidden word hidden: in a variant name · in Arabic · « DrOgUé » · « d r o g u e » ·
   inside another word · in the keywords · in the description only. Note which ones pass.
2. An approved product: a new price NEVER goes back to review (PV 08/11 — corrected 29/11, there is no « +60 % » rule); a price of 0 and a negative price must be refused.
3. Import an Excel of 20 products with 1 forbidden: only that one is held?
4. **Two admin tabs, same second**: « Approuver » in one, « Rejeter » in the other on the same item — who wins, is there a clear
   conflict message, what does the merchant receive?
5. The merchant edits the product while you review it. A service product (no stock) in the queue.
6. The agent (test chat + Messenger in H-07) never offers a held or refused product.

**S1 — Client onboarding under pressure**
1. « Créer un espace pour un client »: with an address that already owns a shop (clear refusal?); with `  QA.Test@…  `
   (capitals + spaces); accept the invitation twice; accept it after you cancelled it.
2. « Prolonger l'essai »: on a running trial, an expired one, a paid plan; 0, −3, 400 days.
3. « Ajouter des crédits »: −50, 1.5, 999999999; **two admin tabs, same second, same shop**: add 100 in each — is the balance +200
   exactly, two ledger lines, two audit lines?
4. « Suspendre » while the merchant saves a product in the other browser — what happens to the save? « Réactiver ».
5. « Programmer la suppression » → the merchant logs in → cancel the deletion.
Each step: the audit line with its reason, the merchant's notification and e-mail in their language, the same dates both sides.

**S4 — Billing that does not add up**
1. Manual payment: more than the invoice · 0 · −100 · double click · dated last month → the invoice status in 3 places
   (Abonnements, merchant Facturation, CSV).
2. A second subscription on a shop that already has an active one → clear refusal?
3. Change of plan in the middle of the month: what is charged, is it shown?
4. Downgrade to Free while over the limits (2 members, 2 agents, many products): what becomes read only, does each screen say why?
5. The invoice PDF: language, « 12 500 DA », dates, a shop name in Arabic.

**S5 — Promo code and credit packs**
1. Create « QA2911 » (−10 %, ONE use). **Two merchant shops (H-07 + « QA 29/11 Client »), same second**: both buy a pack
   with it — is it accepted twice? Then « qa2911 », with spaces.
2. Expiry today 23:59: what do the admin and the merchant show? (If you can, check again after 00:00 — otherwise note it.)
3. The code on a pack it does not cover; a −100 % code (0 DA at Chargily?).
4. Chargily test page: « Annuler » → no credits; pay, back button, pay again → charged / credited twice?

**S6 — Impersonation and privacy**
1. « Agir en tant que » your QA shop (with a reason) while the real merchant session is open in the other browser — who sees what?
2. Let the impersonation time run out in the middle of an action.
3. Impersonate a user you just blocked.
4. Read-only viewer: personal data masked everywhere (phone, address, messages, CSV)? « Démasquer » with a reason → audit.
5. A viewer link pasted into the merchant browser → 403 / 404.

**S3 — Support that goes wrong** · ticket with a 15 MB file, a .exe renamed .png, a PDF · Arabic + emoji · the
merchant answers while you type · a canned reply with its variables left raw? · does the internal note leak into the
merchant's e-mail or notification? · close → merchant answers → close again · the SLA counter across Friday–Saturday.

**S7 — Accounts in strange states** · block a user who is being impersonated · revoke the sessions while the merchant
is on the Chargily test page · password reset link used twice, an old link after a new request · delete a user who owns a
shop → clear refusal.

**S9 — End** · Journal d'audit › export today's CSV: every action you did today is in it, with its reason · archive
or delete every « QA 29/11 » object that allows it · report.
