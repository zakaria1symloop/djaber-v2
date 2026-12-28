# 16 — Online shops and ERP (CDC §8.4)

Added on 28/12/2026 (owner: « Connections with other software — 8. ERP connector: Sage, Odoo, 9. WooCommerce plugin, 10. PrestaShop module — lets work on this, test them well, i need them end 2 end »). Code: `apps/api/src/modules/integrations/stores/`, `apps/store-plugins/`, `packages/shared/src/schemas/stores.ts`, screen `apps/web/src/features/integrations/stores-tab.tsx`.

## 1. What it does

| Software | How it is connected | Products | Quantities | Orders shop → Djaber | Orders Djaber → shop | Statuses |
|---|---|---|---|---|---|---|
| WooCommerce | Plugin installed in WordPress, one key | both ways | both ways | yes | yes | both ways |
| PrestaShop | Module installed in PrestaShop, one key | both ways | both ways | yes | yes | both ways |
| Odoo 16–19 | Address, database, login, API key; nothing to install | both ways | both ways | off by default | yes, once confirmed | cancelled, shipped, returned |
| Sage | Files, by hand | file → Djaber | file → Djaber | no | file, once confirmed | cancellations in the file |

- A workspace has at most `STORE_CONNECTIONS_MAX` = 5 connections. Plan feature: `store_connectors` (given to every plan that has `google_sheets`).
- Currency: Algerian dinar only (`STORE_CURRENCY_UNSUPPORTED`).
- Options per connection (`StoreOptions`): `productsIn`, `productsOut` (off by default), `stock`, `ordersIn`, `ordersOut`, `orderMoment` (`new` or `confirmed`). Odoo and Sage: `ordersIn` off, `orderMoment` = `confirmed`.

## 2. Plugins

- Sources: `apps/store-plugins/woocommerce/djaber`, `apps/store-plugins/prestashop/djaber`. The files a merchant downloads are `apps/web/public/plugins/djaber-<shop>.zip`, built by `node tools/store-plugins/build.mjs`; `--check` fails when a zip is older than its source. **Any change in a plugin is followed by a build.**
- Connection key: `DJ1.` + base64url of `{ u: API address, c: connection id, s: secret }`. Shown once; « Nouvelle clé » replaces it and the old one stops at once.
- The plugin calls Djaber on two addresses only: `POST /store-sync/hello` (key pasted) and `POST /store-sync/ring` (« something changed », no detail). Everything else is asked by Djaber.
- WooCommerce answers at `/?wc-api=djaber`, PrestaShop at `index.php?fc=module&module=djaber&controller=call`. Both check the signature over the raw body and refuse a call more than 15 minutes away from their clock.
- Changes made by Djaber send no e-mail from the shop and do not ring back.

## 3. Gateway

`StoreGateway` (`store.gateway.ts`) is the only thing the engine knows: `identify`, `changes(cursor)`, `products`, `orders`, `snapshot`, `pushStock`, `pushOrder`, `pushState`, `pushProduct`, `image`. Two drivers: `PluginStoreGateway` (one signed JSON protocol for both plugins) and `OdooStoreGateway` (JSON-RPC). In production only public `https` addresses are called; `STORES_ALLOW_LIVE` must be true in development to reach an address outside this machine.

A sync is `jobs/store-sync`. A sync asked for less than a minute ago counts as `syncing`, so the screen reads itself again every 3 s until the result is there. It is asked 3 s after a change in Djaber (outbox), 1.5 s after a ring, every 5 minutes (`sched-store-sync`), and by « Synchroniser maintenant ». One sync at a time per connection; a request arriving meanwhile makes it start again. No shop is called from an HTTP handler.

## 4. Quantities

- Never « last one wins ». For each unit Djaber keeps `qty` = what the shop showed last time. What the shop shows now, minus what its known orders explain, is a movement made there (reception, correction, sale at the counter): it is added to Djaber's stock as a `correction` movement carrying the connection's name.
- What Djaber may still sell (stock − units of the orders in progress) is then the quantity the shop must show; the difference is sent as a **delta** with a key, so the same change is never applied twice, even when the answer was lost.
- A sale made on both sides at the same moment is therefore kept on both.
- An order of the shop that cannot come in (wrong phone, unknown article) is still a sale: its units leave Djaber's count until the order is corrected or ignored.
- First meeting: the quantity of the shop is the right one, unless the article already shares its quantity with another connection: then Djaber's count stays and the new shop is brought to it. The same article may be in several shops; a sale in one is passed to the others (`tools/qa/stores-lab/both.mjs`). With `stock` off, a product created from the shop still starts with the shop's quantity, then each side counts alone.
- With `orderMoment = confirmed`, orders still to confirm do not lower the quantity shown in the shop.

## 5. Products

- Shop → Djaber: same SKU ⇒ linked as it is; otherwise created (moderation rules of 04 §12 apply), then name, description, price, pictures, variants follow. A field changed in Djaber is kept until the shop changes that same field.
- Djaber → shop (`productsOut`): products created in Djaber after the connection; name, description and price follow. Sizes and colours become real variations.
- Orders and stock are read with the shop's own native functions: other plugins (invoices, stock alerts) see normal orders and normal movements.

## 6. Orders

- Shop → Djaber: only orders placed after the connection (tolerance 60 s). Source `api`; the history shows the connection's name. Phone, wilaya and commune are checked by the normal rules.
- Djaber → shop: client, address, lines, delivery price, discount, status. Lines changed in Djaber are brought up to date there until it is shipped.
- Statuses: `open`, `preparing`, `shipped`, `delivered`, `cancelled`, `returned`. A cancellation on either side cancels the other and gives the units back; « Restaurer » reopens it in the shop.
- `GET /orders/:id/stores` feeds the pill « Ma boutique · n° 128 » of the order page.

## 7. Errors

- Orders are in dinars both ways. An order of the shop in another currency is not taken: problem `STORE_ORDER_CURRENCY`, its units still leave the stock. In Odoo, Djaber writes its orders with a price list in DZD, or with none (company currency), whatever the customer's default list, and checks the currency before it confirms.
- One product or order refused ⇒ a `StoreIssue` with its reason; retried by itself; « Ignorer » for orders and statuses.
- The whole exchange stopped (key refused, site down, currency) ⇒ `lastError`; status `error` and notification `store_error` to owners and admins, once. A site that does not answer raises no alarm before 30 minutes (`UNREACHABLE_GRACE_MS`).
- Codes: `STORE_AUTH_FAILED`, `STORE_UNREACHABLE`, `STORE_REFUSED`, `STORE_CURRENCY_UNSUPPORTED`, `STORE_URL_INVALID`, `STORE_SYNC_KIND`, `STORE_LIMIT`, `STORE_NOT_CONNECTED`, `STORE_FILE_INVALID` (11-error-catalogue).

## 8. Sage

- Sage 50 / 100 has no public API reachable from outside the merchant's computer: the exchange is by files.
- Articles: CSV, TXT or XLSX exported from Sage; columns recognised by their title (référence, désignation, prix, stock, famille…), UTF-8 or Windows encoding. The quantity of the file is compared with the one Sage was expected to show (last file, minus the orders given since), so orders already given are not removed twice.
- Orders: CSV with one line per article (`BC` = order, `ANNULATION` = order given before and cancelled since). Each order is given once; « Télécharger aussi celles déjà données » gives them all.

## 9. Routes and screen

`integrations.manage`: `GET|POST /store-connections`, `GET|PATCH|DELETE /store-connections/:id`, `POST …/rotate-key`, `…/sync { full? }`, `…/issues/:issueId/ignore`, `…/import-file` (multipart), `…/export-orders { all? }`. `orders.read`: `GET /orders/:id/stores`. Public and signed: `POST /store-sync/hello`, `POST /store-sync/ring`.

Screen `/settings/integrations/stores` (« Boutiques & ERP »): list of connections, detail of the opened one (`?shop=`) with « Problèmes » or « Historique » (`?view=runs`), dialogs create / edit / key shown once / new key / disconnect. Disconnecting keeps products, quantities and orders on both sides. No Figma frame: built with the components of the neighbouring tabs.

## 10. How it was tested

- `tools/qa/stores-lab/run.mjs woo|presta|odoo` drives the **real programs** installed on the development machine: WooCommerce on WordPress, PrestaShop 8.2.9, Odoo 18.0. `both.mjs` puts one article in WooCommerce and Odoo at once. Same story each time: products, orders and quantities both ways, line changes, statuses, cancel, restore, stock received, simultaneous sale, refused order, full sync that changes nothing, no doubled order.
- `apps/api/test/m12/stores.int.spec.ts` (AT-STORE-01…09) and `apps/web/e2e/m12-stores*.spec.ts` (AT-STORE-10…14).
- **Not tested**: a real Sage (paid software; its file was built from its documented export), Odoo 16, 17 and 19, PrestaShop 1.7 and 9, a shop on a public hosting.
