// Workflow test — area « roles » (Part B6 of the campaign of 20/12/2026): owner, admin and operator on each workflow.
//   · The OPERATOR is the human team member the client calls « agent ». It is never the AI agent (« Agents IA »).
//   · Known client points: row 97 (only the owner buys or pays) — ROL-022 … ROL-025;
//     rows 61 / 69 (« one page = one agent » and the link between an agent's categories and its pages) — ROL-027.
// The table role × action is written BEFORE running, from docs/specs/02-actors-roles.md §3 (the expected result) and
// compared with packages/shared/src/permissions.ts in ROL-001. Each case runs its actions as the three roles through
// the API (what the server answers), then opens the screen of the role that is refused (what the person sees).
// Every case creates its own products, orders, parcels and members: a case can be run alone (-g "ROL-0xx").
// NOT `mode: 'serial'`: a case that stays KO (a known bug) must not skip the cases after it. The file still runs in order
// (one worker); the shop is created once per run (support/roles.ts keeps it when Playwright restarts the worker).
import { randomUUID } from 'node:crypto';
import { test } from '@playwright/test';
import { MERCHANT_PERMISSIONS } from '../../../packages/shared/src/permissions';
import { conversationOf, inject } from '../e2e/support/m4-real';
import { chooseOnGateway, inviteMember } from '../e2e/support/m9';
import { expect, until, userPage, wfCase } from './support/kit';
import {
  ADMIN_UP,
  ALL,
  buildShop,
  buttonState,
  expectMatrix,
  hit,
  matrixLines,
  menuEntries,
  mkOrder,
  mkProduct,
  move,
  openScreen,
  orderBody,
  orderOf,
  OWNER_ONLY,
  page403,
  parcelReady,
  refusedScreen,
  ROLE_FR,
  ROLES,
  runMatrix,
  sendParcel,
  settingsMenu,
  sideMenu,
  stockOf,
  visibleText,
  who,
  word,
  type Answer,
  type Role,
  type RoleShop,
} from './support/roles';

const SPEC = 'docs/specs/02-actors-roles.md §3 (permission matrix)';
const THREE = 'owner · admin · operator (human team member, the client’s « agent »)';
const ADMINS_ONLY = 'Cette page est réservée au propriétaire et aux admins de l\'espace. Votre rôle : Opérateur.';
const OWNER_REASON = 'Réservé au propriétaire de l’espace.';
const ADMIN_REASON = 'Réservé au propriétaire et aux admins de l’espace.';
const byRole = <T,>(make: () => T): Record<Role, T> => ({ owner: make(), admin: make(), operator: make() });

// What docs/specs/02-actors-roles.md §3 gives to each right of the code (written from the spec table, row by row).
const SPEC_02: Record<string, { row: string; roles: Role[] }> = {
  'inbox.read': { row: 'inbox: read, reply, pause/resume AI, resolve, assign, notes', roles: ALL },
  'inbox.delete': { row: 'inbox: delete conversation', roles: ADMIN_UP },
  'channels.read': { row: 'channels: read', roles: ALL },
  'channels.manage': { row: 'channels: connect, reconnect, pause, disconnect', roles: ADMIN_UP },
  'agents.read': { row: 'agents: read', roles: ALL },
  'agents.manage': { row: 'agents: create, edit, pause, delete, generate', roles: ADMIN_UP },
  'agents.test': { row: 'agents: test playground', roles: ALL },
  'insights.manage': { row: 'insights: resolve, dismiss', roles: ALL },
  'catalog.read': { row: 'catalog: read', roles: ALL },
  'catalog.write': { row: 'catalog: create/edit/archive, import, export', roles: ADMIN_UP },
  'stock.adjust': { row: 'stock: adjust, reverse a movement', roles: ADMIN_UP },
  'stock.read': { row: 'stock: movements read, export', roles: ALL },
  'stock.count': { row: 'stock: inventory count', roles: ALL },
  'clients.read': { row: 'clients: read, create, edit', roles: ALL },
  'clients.write': { row: 'clients: read, create, edit', roles: ALL },
  'clients.delete': { row: 'clients: delete, export', roles: ADMIN_UP },
  'orders.read': { row: 'orders: read, create, edit contact/notes, status change, bulk status, print', roles: ALL },
  'orders.write': { row: 'orders: read, create, edit contact/notes, status change, bulk status, print', roles: ALL },
  'orders.money': { row: 'orders: edit delivery fee/discount, delete, export', roles: ADMIN_UP },
  'delivery.send': { row: 'delivery: send/bulk send, track, labels', roles: ALL },
  'delivery.manage': { row: 'delivery: couriers, fee grid, free-delivery rule', roles: ADMIN_UP },
  'gds.read': { row: 'gds: suppliers, purchases, sales, cash register', roles: ADMIN_UP },
  'gds.write': { row: 'gds: suppliers, purchases, sales, cash register', roles: ADMIN_UP },
  'reports.read': { row: 'reports: read, export', roles: ADMIN_UP },
  'analytics.read': { row: 'analytics: read', roles: ALL },
  'notifications.own': { row: 'notifications: own list, own preferences', roles: ALL },
  'workspace.settings': { row: 'workspace: profile, language, stock mode, system messages, quick replies', roles: ADMIN_UP },
  'members.write': { row: 'members: invite, remove, change role', roles: OWNER_ONLY },
  'workspace.transfer': { row: 'workspace: transfer ownership', roles: OWNER_ONLY },
  'workspace.delete': { row: 'workspace: delete', roles: OWNER_ONLY },
  'integrations.manage': { row: 'integrations: API keys, webhooks, Google Sheets', roles: ADMIN_UP },
  'billing.plan': { row: 'billing: plans (change, cancel, renewal)', roles: OWNER_ONLY },
  'billing.write': { row: 'billing: credit packs checkout, invoice payment, promo codes', roles: OWNER_ONLY },
  'billing.read': { row: 'billing: plan, invoices, purchases and credits ledger read', roles: ADMIN_UP },
};

test.describe('Roles', () => {
  let shop: RoleShop;
  test.beforeAll(async ({ request }) => {
    test.setTimeout(300_000);
    shop = await buildShop(request);
  });

  // =================================================================================================================
  // The table itself and the menus
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-001', area: 'roles', kind: 'workflow', title: 'The rights table of the code equals the table of the spec; the « Rôles » panel says the same',
      factors: { roles: THREE, source: 'spec 02 §3 vs packages/shared/src/permissions.ts', screen: 'Paramètres › Membres › Voir les rôles' },
      steps: ['Read the permission table of the spec (02 §3) and the table of the code (permissions.ts)', 'Compare them right by right', 'As the owner open Paramètres › Membres and « Voir les rôles »'],
      expected: 'Every right has the same roles in both documents (the spec is the reference). The screen lists one owner, one admin, one operator and describes the roles as the spec does: the admin runs the shop and only reads billing, the operator handles the inbox and the daily orders, only the owner buys, pays and manages members.',
      spec: SPEC,
    },
    async ({ browser, rec }) => {
      const code = MERCHANT_PERMISSIONS as Record<string, readonly string[]>;
      const differs = Object.entries(SPEC_02).filter(([key, s]) => [...(code[key] ?? [])].sort().join(',') !== [...s.roles].sort().join(','));
      const notInSpec = Object.keys(code).filter((k) => !(k in SPEC_02));
      rec.seen(`${Object.keys(SPEC_02).length} rights compared; different roles in the code: ${differs.length ? differs.map(([k, s]) => `${k} (spec ${s.roles.join('+')} · code ${(code[k] ?? ['missing']).join('+')})`).join('; ') : 'none'}`);
      rec.seen(`rights of the code with no row in 02 §3: ${notInSpec.map((k) => `${k} = ${code[k]!.join('+')}`).join('; ')}`);
      rec.note(`Finding (documents): ${notInSpec.length} rights of the code have no row in 02 §3 — ${notInSpec.join(', ')}. They are described in 06-api.md §9 only. The spec 02 §3 was used as the expected result everywhere; for orders.import the expected result comes from 04 §21 / 06 §9 (Admin+).`);
      rec.note('Finding (documents): 02 §3 puts « credits ledger read » under billing.read (operator: none) while 06 §9 writes « Credits: GET /credits, ledger (billing.read_credits) » for the three roles. The code follows 02 for the ledger (operator refused) and lets the operator read the balance only (see ROL-025).');

      const page = await userPage(browser, shop.owner);
      await openScreen(page, '/fr/settings/members', async () => expect(page.getByRole('heading', { name: 'Membres & invitations' })).toBeVisible({ timeout: 30_000 }));
      await expect(page.locator('main').getByText('OPÉRATEUR').first()).toBeVisible({ timeout: 30_000 });
      const members = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      rec.seen(`members screen: ${members.slice(members.indexOf('MEMBRES'), members.indexOf('ACCÈS PAR SECTION')).slice(0, 420)}`);
      await page.getByRole('button', { name: 'Voir les rôles' }).click();
      const panel = page.getByRole('dialog');
      await expect(panel).toBeVisible();
      const roles = (await panel.innerText()).replace(/\s+/g, ' ').trim();
      rec.seen(`« Rôles » panel: ${roles.slice(0, 900)}`);
      await rec.shot(page, 'roles-panel');

      expect(differs.map(([k]) => k), 'rights whose roles differ between the spec and the code').toEqual([]);
      for (const word of ['PROPRIÉTAIRE', 'ADMIN', 'OPÉRATEUR']) expect(members).toContain(word);
      expect(roles).toContain('seul le propriétaire achète des packs, paie et change le plan');
      expect(roles).toContain('Traite la boîte de réception et les commandes au quotidien');
      expect(roles).toContain('Tous les droits : membres');
      await page.keyboard.press('Escape');
    },
  );

  wfCase(
    {
      id: 'ROL-002', area: 'roles', kind: 'workflow', title: 'Left menu and Paramètres menu of each role',
      factors: { roles: THREE, screen: 'left menu + Paramètres sub-menu', stockMode: 'advanced (Caisse, Achats, Ventes exist)' },
      steps: ['Log in as the owner, the admin and the operator', 'Read the left menu of each', 'Open Paramètres and read its sub-menu'],
      expected: 'Owner and admin see every entry (Caisse, Achats, Ventes, Fournisseurs, Rapports included). The operator has no Fournisseurs, Achats, Ventes, Caisse or Rapports, and keeps Boîte de réception, Commandes, Livraison & suivi, Clients, Produits, Mouvements, Agents IA, Pages connectées, Statistiques. In Paramètres the operator has no Espace de travail, Mode stock, Réponses rapides, Messages système, Intégrations, Plan & facturation or Zone de danger; the admin has all but Zone de danger; the owner has all.',
      spec: SPEC,
    },
    async ({ browser, rec, info }) => {
      info.setTimeout(300_000);
      const hiddenFromOperator = ['Fournisseurs', 'Achats', 'Ventes', 'Caisse', 'Rapports'];
      const forAll = ['Boîte de réception', 'Commandes', 'Livraison & suivi', 'Clients', 'Produits', 'Mouvements', 'Agents IA', 'Pages connectées', 'Statistiques'];
      const adminSettings = ['Espace de travail', 'Mode stock', 'Réponses rapides', 'Messages système', 'Intégrations', 'Plan & facturation'];
      const menus = {} as Record<Role, string[]>;
      const settings = {} as Record<Role, string[]>;
      for (const role of ROLES) {
        const page = await userPage(browser, who(shop, role));
        await openScreen(page, '/fr/settings/profile', async () => expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible({ timeout: 30_000 }));
        menus[role] = await sideMenu(page);
        settings[role] = await settingsMenu(page);
        rec.seen(`${role} — menu: ${menus[role].join(' | ')}`);
        rec.seen(`${role} — Paramètres: ${settings[role].join(' | ')}`);
        await rec.shot(page, `menu-${role}`);
      }
      for (const role of ROLES) for (const entry of forAll) expect(menus[role], `${role} sees « ${entry} »`).toContain(entry);
      for (const entry of hiddenFromOperator) {
        expect(menus.owner, `owner sees « ${entry} »`).toContain(entry);
        expect(menus.admin, `admin sees « ${entry} »`).toContain(entry);
        expect(menus.operator, `operator must not see « ${entry} »`).not.toContain(entry);
      }
      for (const entry of adminSettings) {
        expect(settings.owner).toContain(entry);
        expect(settings.admin).toContain(entry);
        expect(settings.operator, `operator must not see Paramètres › ${entry}`).not.toContain(entry);
      }
      expect(settings.owner).toContain('Zone de danger');
      expect(settings.admin).not.toContain('Zone de danger');
      expect(settings.operator).not.toContain('Zone de danger');
      for (const role of ROLES) for (const entry of ['Profil', 'Notifications', 'Sécurité']) expect(settings[role]).toContain(entry);
    },
  );

  // =================================================================================================================
  // Orders
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-003', area: 'roles', kind: 'workflow', title: 'Orders, daily work: create, edit, confirm, deliver, cancel — the three roles',
      factors: { roles: THREE, workflow: 'orders', actions: 'create · edit note and name · confirm · mark delivered · cancel', product: 'simple, 100 in stock' },
      steps: ['Each role creates an order of 2 units (home delivery)', 'Each role edits the note and the customer name', 'Each role confirms it, then marks it delivered', 'Each role creates a second order and cancels it', 'Open the operator’s delivered order as the operator'],
      expected: 'The three roles do everything (the operator included). Each delivered order takes 2 units out of the stock (100 → 94 after the three), the cancelled orders hold nothing. The operator sees its order « Livrée » with the edited name.',
      spec: `${SPEC}; 04-business-rules.md §1.2, §3`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const p = await mkProduct(request, shop.owner, `Savon Rôles ${randomUUID().slice(0, 4)}`, 100);
      const st = byRole(() => ({ id: '', id2: '' }));
      const rows = await runMatrix(shop, [
        { action: 'create an order (2 units, home delivery)', allow: ALL, run: async (a, role) => { const r = await hit(request, a, 'POST', '/orders', await orderBody(request, p.id, { quantity: 2 }), { idem: true }); st[role].id = r.data?.id ?? ''; return r; } },
        { action: 'edit the note and the customer name', allow: ALL, run: async (a, role) => hit(request, a, 'PATCH', `/orders/${st[role].id}`, { version: (await orderOf(request, shop.owner, st[role].id)).version, notes: `Appeler après 17 h (${role})`, clientName: `Client ${ROLE_FR[role]}` }) },
        { action: 'confirm the order', allow: ALL, run: (a, role) => move(request, shop.owner, a, st[role].id, 'confirmed') },
        { action: 'mark the order delivered by hand', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/orders/${st[role].id}/deliver`, {}) },
        { action: 'create a second order', allow: ALL, run: async (a, role) => { const r = await hit(request, a, 'POST', '/orders', await orderBody(request, p.id, { quantity: 3 }), { idem: true }); st[role].id2 = r.data?.id ?? ''; return r; } },
        { action: 'cancel the second order', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/orders/${st[role].id2}/cancel`, { reason: 'changed_mind' }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const final = {} as Record<Role, string>;
      for (const role of ROLES) final[role] = `${st[role].id ? (await orderOf(request, shop.owner, st[role].id)).status : 'not created'} / ${st[role].id2 ? (await orderOf(request, shop.owner, st[role].id2)).status : 'not created'}`;
      const stock = await until(() => stockOf(request, shop.owner, p.id), (s) => s.stock === 94 && s.reserved === 0, { timeoutMs: 20_000 });
      rec.seen(`orders (first / second): ${ROLES.map((r) => `${r} ${final[r]}`).join(' · ')}; stock 100 → ${stock.stock}, reserved ${stock.reserved}`);

      const page = await userPage(browser, shop.operator);
      await openScreen(page, `/fr/orders/${st.operator.id}`, async () => expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 }));
      rec.seen(`operator’s screen of its order: ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
      await rec.shot(page, 'operator-order-page');

      expectMatrix(rows);
      for (const role of ROLES) expect(final[role], `orders of ${role}`).toBe('delivered / cancelled');
      expect(stock).toEqual({ stock: 94, reserved: 0 });
      await expect(page.getByText('Livrée').first()).toBeVisible();
      await expect(page.getByTestId('client-block')).toContainText('Client Opérateur');
    },
  );

  wfCase(
    {
      id: 'ROL-004', area: 'roles', kind: 'workflow', title: 'Orders, money actions: delivery fee, discount, export, delete — owner and admin only',
      factors: { roles: THREE, workflow: 'orders', actions: 'override the delivery fee · give a discount · create with a discount · export · delete' },
      steps: ['The owner creates one order per role (fee 400 DA from the grid)', 'Each role sets the delivery fee to 150 DA, then a discount of 200 DA', 'Each role creates an order with a discount', 'Each role asks for the export and deletes its order', 'As the operator open Commandes, the row menu and the article editor of the order'],
      expected: 'Owner and admin: accepted (fee 150 DA, discount 200 DA, export started, order deleted). Operator: each of the five is refused (403), its order keeps the fee 400 DA and no discount and is still there. On the operator’s screen there is no « Exporter », « Supprimer » is absent or greyed, and the article editor says that price, discount and delivery fee belong to an admin or the owner.',
      spec: `${SPEC}; 04-business-rules.md §4`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const fx = {} as Record<Role, { id: string; number: string }>;
      for (const role of ROLES) fx[role] = await mkOrder(request, shop.owner, shop.product.id, { name: `Frais ${ROLE_FR[role]}` });
      const money = {} as Record<Role, string>;
      const rows = await runMatrix(shop, [
        { action: 'set the delivery fee of an order to 150 DA', allow: ADMIN_UP, run: async (a, role) => hit(request, a, 'PATCH', `/orders/${fx[role].id}`, { version: (await orderOf(request, shop.owner, fx[role].id)).version, deliveryFee: 150 }) },
        { action: 'give a discount of 200 DA on an order', allow: ADMIN_UP, run: async (a, role) => { const r = await hit(request, a, 'PATCH', `/orders/${fx[role].id}`, { version: (await orderOf(request, shop.owner, fx[role].id)).version, discount: 200 }); const o = await orderOf(request, shop.owner, fx[role].id); money[role] = `fee ${o.deliveryFee} · discount ${o.discount} · total ${o.total}`; return r; } },
        { action: 'create an order with a discount of 100 DA', allow: ADMIN_UP, run: async (a) => hit(request, a, 'POST', '/orders', await orderBody(request, shop.product.id, { extra: { discount: 100 } }), { idem: true }) },
        { action: 'export the orders (CSV)', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/orders/export?scope=all&format=csv') },
        { action: 'delete an order', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'DELETE', `/orders/${fx[role].id}?confirmNumber=${encodeURIComponent(fx[role].number)}`) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const still = {} as Record<Role, number>;
      for (const role of ROLES) still[role] = (await hit(request, shop.owner, 'GET', `/orders/${fx[role].id}`)).status;
      rec.seen(`money of each order after the two edits: ${ROLES.map((r) => `${r} ${money[r]}`).join(' | ')}`);
      rec.seen(`the order after « delete » (200 = still there, 404 = deleted): ${ROLES.map((r) => `${r} ${still[r]}`).join(' · ')}`);

      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/orders', async () => expect(admin.getByRole('link', { name: '+ Nouvelle commande' }).first()).toBeVisible({ timeout: 30_000 }));
      const adminExport = await buttonState(admin.getByRole('button', { name: 'Exporter' }));
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/orders', async () => expect(page.locator(`tr[data-row="${fx.operator.id}"]`)).toBeVisible({ timeout: 30_000 }));
      const opExport = await buttonState(page.getByRole('button', { name: 'Exporter' }));
      await page.locator(`tr[data-row="${fx.operator.id}"]`).getByRole('button', { name: /Actions/ }).click();
      const menu = await menuEntries(page);
      await rec.shot(page, 'operator-row-menu');
      await page.keyboard.press('Escape');
      rec.seen(`« Exporter » on Commandes: admin ${adminExport} · operator ${opExport}`);
      rec.seen(`operator, menu of the row: ${menu.join(' | ')}`);
      await openScreen(page, `/fr/orders/${fx.operator.id}`, async () => expect(page.getByTestId('items-block')).toBeVisible({ timeout: 30_000 }));
      await page.getByTestId('edit-items').click();
      const editor = (await page.getByTestId('items-block').innerText()).replace(/\s+/g, ' ');
      rec.seen(`operator, article editor: ${editor.slice(-330)}`);
      await rec.shot(page, 'operator-items-editor');

      expectMatrix(rows);
      expect(money.owner).toBe('fee 150 · discount 200 · total 2950');
      expect(money.admin).toBe('fee 150 · discount 200 · total 2950');
      expect(money.operator, 'the operator’s refused edits changed nothing').toBe('fee 400 · discount 0 · total 3400');
      expect(still).toEqual({ owner: 404, admin: 404, operator: 200 });
      expect(adminExport).toBe('usable');
      expect(opExport).toBe('absent');
      const del = menu.find((m) => /^Supprimer/.test(m));
      expect(!del || del.includes('[greyed'), `« Supprimer » for the operator: ${del ?? 'absent'}`).toBe(true);
      expect(editor).toContain('Prix, remise et frais de livraison : modifiables par un Admin ou le propriétaire.');
      await expect(page.getByTestId('items-block').getByLabel(/Frais de livraison/i)).toHaveCount(0);
    },
  );

  wfCase(
    {
      id: 'ROL-005', area: 'roles', kind: 'workflow', title: 'Orders: « delivered → returned » is for owner and admin; a shipped order can be returned by the three roles',
      factors: { roles: THREE, workflow: 'orders', actions: 'return a delivered order · return a shipped order', product: 'simple, 60 in stock', restock: 'yes' },
      steps: ['The owner prepares for each role one delivered order and one shipped order (1 unit each)', 'Each role marks the delivered order « Retournée » (stock put back)', 'Each role marks the shipped order « Retournée »', 'As the operator open the delivered order and its Actions menu'],
      expected: 'Delivered → returned: accepted for owner and admin (the unit comes back to the stock), refused for the operator (403, the order stays « Livrée »). Shipped → returned: accepted for the three roles. Stock: 60 − 6 sold + 5 returned = 59. On the operator’s screen « Marquer retournée » is greyed with the reason « Réservé au propriétaire et aux admins de l’espace. ».',
      spec: `${SPEC} (footnote); 04-business-rules.md §1.2`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const p = await mkProduct(request, shop.owner, `Huile Rôles ${randomUUID().slice(0, 4)}`, 60);
      const fx = byRole(() => ({ delivered: '', shipped: '' }));
      for (const role of ROLES) {
        const d = await mkOrder(request, shop.owner, p.id, { status: 'confirmed', name: `Livrée ${ROLE_FR[role]}` });
        expect((await hit(request, shop.owner, 'POST', `/orders/${d.id}/deliver`, {})).status, 'fixture: deliver').toBeLessThan(300);
        const s = await mkOrder(request, shop.owner, p.id, { status: 'confirmed', name: `Expédiée ${ROLE_FR[role]}` });
        expect((await hit(request, shop.owner, 'POST', `/orders/${s.id}/ship-manual`, {})).status, 'fixture: ship').toBeLessThan(300);
        fx[role] = { delivered: d.id, shipped: s.id };
      }
      const before = await stockOf(request, shop.owner, p.id);
      const rows = await runMatrix(shop, [
        { action: 'mark a DELIVERED order returned (stock put back)', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'POST', `/orders/${fx[role].delivered}/return`, { reason: 'refused', restoreStock: true }) },
        { action: 'mark a SHIPPED order returned (stock put back)', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/orders/${fx[role].shipped}/return`, { reason: 'unreachable', restoreStock: true }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const status = {} as Record<Role, string>;
      for (const role of ROLES) status[role] = `${(await orderOf(request, shop.owner, fx[role].delivered)).status} / ${(await orderOf(request, shop.owner, fx[role].shipped)).status}`;
      const after = await until(() => stockOf(request, shop.owner, p.id), (s) => s.stock === 59, { timeoutMs: 20_000 });
      rec.seen(`orders (was delivered / was shipped): ${ROLES.map((r) => `${r} ${status[r]}`).join(' · ')}; stock before the returns ${before.stock}, after ${after.stock}`);

      const page = await userPage(browser, shop.operator);
      await openScreen(page, `/fr/orders/${fx.operator.delivered}`, async () => expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 }));
      await page.getByRole('button', { name: 'Actions', exact: true }).click();
      const menu = await menuEntries(page);
      await rec.shot(page, 'operator-delivered-order-menu');
      const banner = (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Commande livrée[^.]*\.[^.]*\./)?.[0] ?? '';
      rec.seen(`operator, Actions of its delivered order: ${menu.join(' | ')}`);
      rec.seen(`operator, sentence on the delivered order: ${banner}`);
      await page.keyboard.press('Escape');

      expectMatrix(rows);
      expect(status).toEqual({ owner: 'returned / returned', admin: 'returned / returned', operator: 'delivered / returned' });
      expect(before.stock).toBe(54);
      expect(after.stock).toBe(59);
      const entry = menu.find((m) => /Marquer retournée/.test(m));
      expect(entry, '« Marquer retournée » is listed for the operator').toBeTruthy();
      expect(entry).toBe(`Marquer retournée [greyed: ${ADMIN_REASON}]`);
    },
  );

  wfCase(
    {
      id: 'ROL-006', area: 'roles', kind: 'workflow', title: 'Orders: import a file — owner and admin only',
      factors: { roles: THREE, workflow: 'orders', actions: 'import a CSV file of orders', file: '1 row, home delivery' },
      steps: ['Each role uploads a CSV file of one order on the import', 'Open Commandes as the admin and as the operator', 'As the operator open the import page by its address'],
      expected: 'Owner and admin: the file is accepted and the preview starts. Operator: refused (403), no « Importer » button on Commandes and the import page shows « Accès refusé ». Nothing is created.',
      spec: 'docs/specs/04-business-rules.md §21 (« Import orders … permission orders.import, Admin+ »); 06-api.md §9 — the table of 02 §3 has no row for the import',
    },
    async ({ browser, request, rec }) => {
      const sku = (await hit(request, shop.owner, 'GET', `/products/${shop.product.id}`)).data.sku as string;
      const csv = `clientName,phone,wilaya,commune,address,items,note\nImport Rôles,0550${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')},Alger,Alger Centre,"12 rue Didouche Mourad, Alger",${sku}×1,test rôles\n`;
      const count = async () => (await hit(request, shop.owner, 'GET', '/orders?source=import&pageSize=1')).data?.length ?? 0;
      const before = await count();
      const rows = await runMatrix(shop, [
        { action: 'upload a file of orders on the import', allow: ADMIN_UP, run: (a) => hit(request, a, 'POST', '/orders/import', undefined, { multipart: { file: { name: 'commandes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') } } }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/orders', async () => expect(admin.getByRole('link', { name: '+ Nouvelle commande' }).first()).toBeVisible({ timeout: 30_000 }));
      const adminImport = (await admin.getByRole('link', { name: 'Importer' }).count()) + (await admin.getByRole('button', { name: 'Importer' }).count());
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/orders', async () => expect(page.getByRole('link', { name: '+ Nouvelle commande' }).first()).toBeVisible({ timeout: 30_000 }));
      const opImport = (await page.getByRole('link', { name: 'Importer' }).count()) + (await page.getByRole('button', { name: 'Importer' }).count());
      await page.goto('/fr/orders/import');
      await expect(page.locator('main')).not.toBeEmpty();
      await page.waitForTimeout(1500);
      const importPage = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 260);
      await rec.shot(page, 'operator-import-page');
      rec.seen(`« Importer » on Commandes: admin ${adminImport ? 'present' : 'absent'} · operator ${opImport ? 'present' : 'absent'}`);
      rec.seen(`operator on /orders/import: ${importPage}`);
      rec.seen(`imported orders in the shop: ${before} before, ${await count()} after (no file was committed)`);

      expectMatrix(rows);
      expect(adminImport).toBeGreaterThan(0);
      expect(opImport).toBe(0);
      await expect(page403(page)).toBeVisible();
      expect(importPage).toContain(ADMINS_ONLY);
      expect(await count()).toBe(before);
    },
  );

  wfCase(
    {
      id: 'ROL-007', area: 'roles', kind: 'workflow', title: 'Orders, grouped actions: confirm, print and send for the three roles; export of the selection for owner and admin',
      factors: { roles: THREE, workflow: 'orders', actions: 'bulk confirm · bulk print · bulk send to the courier · export of the selection', courier: 'fake ZR Express (default)' },
      steps: ['The owner creates 2 new orders per role', 'Each role confirms its 2 orders at once', 'Each role prints the 2 slips at once', 'Each role sends the 2 orders to the courier at once', 'Each role exports the selection', 'As the operator select 2 orders on Commandes and read the grouped-action bar'],
      expected: 'Confirm, print and send at once: accepted for the three roles; the 6 orders end « Expédiée » with a parcel. Export of the selection: owner and admin only (operator 403). The operator’s grouped-action bar has no « Exporter ».',
      spec: `${SPEC}; 06-api.md §9 (bulk status / bulk send / bulk print)`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(420_000);
      const p = await mkProduct(request, shop.owner, `Crème Rôles ${randomUUID().slice(0, 4)}`, 100);
      const fx = {} as Record<Role, string[]>;
      for (const role of ROLES) fx[role] = [(await mkOrder(request, shop.owner, p.id, { name: `Lot ${ROLE_FR[role]} A` })).id, (await mkOrder(request, shop.owner, p.id, { name: `Lot ${ROLE_FR[role]} B` })).id];
      const rows = await runMatrix(shop, [
        { action: 'confirm 2 orders at once', allow: ALL, run: (a, role) => hit(request, a, 'POST', '/orders/bulk/status', { ids: fx[role], to: 'confirmed' }, { idem: true }) },
        { action: 'print 2 order slips at once', allow: ALL, run: (a, role) => hit(request, a, 'POST', '/orders/bulk/print', { ids: fx[role] }, { idem: true }) },
        { action: 'send 2 orders to the courier at once', allow: ALL, run: (a, role) => hit(request, a, 'POST', '/shipments/bulk', { orderIds: fx[role] }, { idem: true }) },
        { action: 'export the 2 selected orders', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'GET', `/orders/export?scope=selection&ids=${fx[role].join(',')}&format=csv`) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const all = ROLES.flatMap((r) => fx[r]);
      const statuses = await until(async () => Promise.all(all.map(async (id) => (await orderOf(request, shop.owner, id)).status)), (s) => s.every((x) => x === 'shipped'), { timeoutMs: 120_000, everyMs: 2000 });
      rec.seen(`the 6 orders after the grouped send (owner ×2, admin ×2, operator ×2): ${statuses.join(', ')}`);

      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/orders', async () => expect(page.locator(`tr[data-row="${fx.operator[0]}"]`)).toBeVisible({ timeout: 30_000 }));
      for (const id of fx.operator) await page.locator(`tr[data-row="${id}"]`).getByRole('checkbox').check();
      const bar = page.getByRole('region', { name: 'Actions groupées' });
      await expect(bar).toBeVisible();
      const barText = (await bar.innerText()).replace(/\s+/g, ' ');
      const more = bar.getByRole('button', { name: /Plus|Autres|Actions/ });
      let moreItems: string[] = [];
      if (await more.count()) {
        await more.first().click();
        moreItems = await menuEntries(page).catch(() => []);
        await rec.shot(page, 'operator-bulk-menu');
        await page.keyboard.press('Escape');
      }
      rec.seen(`operator, grouped-action bar with 2 orders selected: ${barText}${moreItems.length ? ` — menu: ${moreItems.join(' | ')}` : ''}`);
      await rec.shot(page, 'operator-bulk-bar');

      expectMatrix(rows);
      expect(statuses).toEqual(['shipped', 'shipped', 'shipped', 'shipped', 'shipped', 'shipped']);
      expect(barText).toContain('2 sélectionnées');
      expect(`${barText} ${moreItems.join(' ')}`).not.toContain('Exporter');
    },
  );

  // =================================================================================================================
  // Stock & catalogue
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-008', area: 'roles', kind: 'workflow', title: 'Catalogue: create, edit and archive a product — owner and admin; the operator only reads',
      factors: { roles: THREE, workflow: 'catalogue', actions: 'create a product · change its price · archive it · read the list' },
      steps: ['Each role creates a product', 'Each role changes the price of a product to 3 500 DA', 'Each role archives that product', 'Each role reads the product list', 'As the operator open Produits, then the pages « new product » and « edit product » by their address'],
      expected: 'Owner and admin: created, price changed, archived. Operator: the three writes are refused (403) and the product keeps its price 3 000 DA; the list is readable. On the operator’s screen there is no « + Ajouter un produit », and the new / edit pages show « Accès refusé — réservée au propriétaire et aux admins ».',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const tag = randomUUID().slice(0, 4);
      const fx = {} as Record<Role, { id: string; name: string }>;
      for (const role of ROLES) fx[role] = await mkProduct(request, shop.owner, `Produit ${ROLE_FR[role]} ${tag}`, 10);
      const price = {} as Record<Role, number>;
      const rows = await runMatrix(shop, [
        { action: 'create a product', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'POST', '/products', { name: `Créé par ${ROLE_FR[role]} ${tag}`, sku: `ROLC-${randomUUID().slice(0, 8).toUpperCase()}`, price: 1200, stock: 5 }) },
        { action: 'change the price of a product to 3 500 DA', allow: ADMIN_UP, run: async (a, role) => { const cur = (await hit(request, shop.owner, 'GET', `/products/${fx[role].id}`)).data; const r = await hit(request, a, 'PATCH', `/products/${fx[role].id}`, { price: 3500, version: cur.version }); price[role] = (await hit(request, shop.owner, 'GET', `/products/${fx[role].id}`)).data.price; return r; } },
        { action: 'archive a product', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'DELETE', `/products/${fx[role].id}?mode=archive`) },
        { action: 'read the product list', allow: ALL, run: (a) => hit(request, a, 'GET', '/products?pageSize=25') },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      rec.seen(`price of each product after the change: ${ROLES.map((r) => `${r} ${price[r]} DA`).join(' · ')}`);

      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/products', async () => expect(admin.getByRole('heading', { name: 'Produits' })).toBeVisible({ timeout: 30_000 }));
      const adminAdd = (await admin.getByRole('link', { name: '+ Ajouter un produit' }).count()) + (await admin.getByRole('button', { name: '+ Ajouter un produit' }).count());
      const page = await userPage(browser, shop.operator);
      await openScreen(page, `/fr/products?q=${encodeURIComponent(tag)}`, async () => expect(page.getByText(fx.operator.name).first()).toBeVisible({ timeout: 30_000 }));
      const opAdd = (await page.getByRole('link', { name: '+ Ajouter un produit' }).count()) + (await page.getByRole('button', { name: '+ Ajouter un produit' }).count());
      const header = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200);
      await rec.shot(page, 'operator-products');
      const newPage = await refusedScreen(page, '/fr/products/new');
      const editPage = await refusedScreen(page, `/fr/products/${fx.operator.id}/edit`);
      await rec.shot(page, 'operator-product-edit-403');
      rec.seen(`« + Ajouter un produit »: admin ${adminAdd ? 'present' : 'absent'} · operator ${opAdd ? 'present' : 'absent'}; operator’s Produits header: ${header}`);
      rec.seen(`operator on /products/new: ${newPage}`);
      rec.seen(`operator on /products/<id>/edit: ${editPage}`);

      expectMatrix(rows);
      expect(price).toEqual({ owner: 3500, admin: 3500, operator: 3000 });
      expect(adminAdd).toBeGreaterThan(0);
      expect(opAdd).toBe(0);
      expect(newPage).toContain(ADMINS_ONLY);
      expect(editPage).toContain(ADMINS_ONLY);
    },
  );

  wfCase(
    {
      id: 'ROL-009', area: 'roles', kind: 'workflow', title: 'Stock: manual movement and its cancellation — owner and admin; the three roles see and export the movements',
      factors: { roles: THREE, workflow: 'stock', actions: 'manual entry of 5 · cancel a movement · read the movements · export the movements', product: 'simple, 50 in stock', stockMode: 'advanced' },
      steps: ['Each role adds 5 units by hand (reason « réassort »)', 'Each role reads the movements of the product', 'Each role exports the movements', 'Each role cancels (reverses) a manual movement', 'As the operator open Mouvements filtered on the product'],
      expected: 'Manual entry: owner and admin accepted (50 → 60), operator refused (403, stock unchanged). Reading and exporting the movements: the three roles. Cancelling a movement: owner and admin (60 → 50), operator refused. The operator’s screen lists the movements and « + Ajuster le stock » is greyed with « Réservé au propriétaire et aux admins de l’espace. ».',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const p = await mkProduct(request, shop.owner, `Stock Rôles ${randomUUID().slice(0, 4)}`, 50);
      const mine = byRole(() => '');
      const movementsOf = async () => ((await hit(request, shop.owner, 'GET', `/stock/movements?productId=${p.id}&pageSize=50`)).data ?? []) as { id: string; type: string; quantity: number; reason: string | null; createdBy?: { firstName?: string } | null }[];
      const first = (await movementsOf())[0]?.id ?? '';
      const rowsA = await runMatrix(shop, [
        { action: 'add 5 units by hand (stock adjustment)', allow: ADMIN_UP, run: async (a, role) => { const had = new Set((await movementsOf()).map((m) => m.id)); const r = await hit(request, a, 'POST', '/stock/adjustments', { productId: p.id, type: 'in', quantity: 5, reason: 'restock', note: `Réassort ${ROLE_FR[role]}` }, { idem: true }); mine[role] = (await movementsOf()).find((m) => !had.has(m.id))?.id ?? ''; return r; } },
        { action: 'read the movements of a product', allow: ALL, run: (a) => hit(request, a, 'GET', `/stock/movements?productId=${p.id}`) },
        { action: 'export the movements (CSV)', allow: ALL, run: (a) => hit(request, a, 'GET', `/stock/movements/export?productId=${p.id}&format=csv`) },
      ]);
      const mid = await stockOf(request, shop.owner, p.id);
      const rowsB = await runMatrix(shop, [
        { action: 'cancel (reverse) a manual movement', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'POST', `/stock/movements/${mine[role] || mine.owner || first}/reverse`, {}) },
      ]);
      const rows = [...rowsA, ...rowsB];
      for (const line of matrixLines(rows)) rec.seen(line);
      const end = await stockOf(request, shop.owner, p.id);
      rec.seen(`stock: 50 at the start → ${mid.stock} after the manual entries → ${end.stock} after the cancellations; movements of the product: ${(await movementsOf()).length}`);

      const page = await userPage(browser, shop.operator);
      await openScreen(page, `/fr/movements?q=${encodeURIComponent(p.name)}`, async () => expect(page.getByRole('heading', { name: 'Mouvements de stock' })).toBeVisible({ timeout: 30_000 }));
      await expect(page.getByText(p.name).first()).toBeVisible({ timeout: 30_000 });
      const adjust = await buttonState(page.getByRole('button', { name: '+ Ajuster le stock' }));
      const lines = (await page.locator('main tbody tr').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).slice(0, 6);
      rec.seen(`operator, Mouvements: « + Ajuster le stock » ${adjust}; ${lines.length} lines shown, e.g. ${lines.slice(0, 2).join(' ‖ ')}`);
      await rec.shot(page, 'operator-movements');

      expectMatrix(rows);
      expect(mid.stock, 'after owner +5 and admin +5 (operator refused)').toBe(60);
      expect(end.stock, 'after the two cancellations').toBe(50);
      expect(adjust).toBe(`greyed (« ${ADMIN_REASON} »)`);
      expect(lines.length).toBeGreaterThanOrEqual(3);
    },
  );

  // =================================================================================================================
  // Delivery
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-010', area: 'roles', kind: 'workflow', title: 'Delivery set-up: courier accounts and fee grid — owner and admin only',
      factors: { roles: THREE, workflow: 'delivery', actions: 'add a courier account · rename it · change a fee of the grid · delete the account', courier: 'fake EcoTrack', wilaya: '09 Blida' },
      steps: ['Each role adds an EcoTrack account', 'Each role renames a courier account', 'Each role changes the home fee of Blida (owner 600, admin 650, operator 999)', 'Each role deletes a courier account', 'As the operator open Livraison & suivi, the fee grid and the couriers page'],
      expected: 'Owner and admin: the four actions are accepted (the fee of Blida ends at 650 DA, the last accepted value). Operator: the four are refused (403), the fee is never 999 and the account it tried to rename / delete is unchanged. The operator’s delivery screen has no « Transporteurs » tab, the couriers page shows « Accès refusé », and the buttons of the fee grid are greyed with « Réservé au propriétaire et aux admins de l’espace. ».',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const eco = (name: string) => ({ provider: 'ecotrack', credentials: { baseUrl: `https://rol${randomUUID().slice(0, 8)}.ecotrack.dz`, token: `tok-${randomUUID().slice(0, 8)}` }, isDefault: false, displayName: name, sender: { name: 'Boutique Rôles', phone: '0550112233', wilayaId: 16, address: 'Cité 200 logements, Alger' } });
      // the account the operator will try to rename and delete: its own fixture, never the default courier of the shop
      const witness = await hit(request, shop.owner, 'POST', '/delivery/couriers', eco('Témoin opérateur'));
      expect(witness.status, `fixture courier: ${word(witness)} ${witness.message ?? ''}`).toBeLessThan(300);
      const made = byRole(() => '');
      const target = (role: Role) => made[role] || witness.data.id;
      const rows = await runMatrix(shop, [
        { action: 'add a courier account (EcoTrack)', allow: ADMIN_UP, run: async (a, role) => { const r = await hit(request, a, 'POST', '/delivery/couriers', eco(`Eco ${ROLE_FR[role]}`)); made[role] = r.data?.id ?? ''; return r; } },
        { action: 'rename a courier account', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'PATCH', `/delivery/couriers/${target(role)}`, { displayName: `Renommé ${ROLE_FR[role]}` }) },
        { action: 'change the home fee of Blida in the grid', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'PUT', '/delivery/fees/9', { homePrice: role === 'owner' ? 600 : role === 'admin' ? 650 : 999, stopdeskPrice: 450, returnPrice: 200, isActive: true }) },
        { action: 'delete a courier account', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'DELETE', `/delivery/couriers/${target(role)}`) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const reads = { grid: await hit(request, shop.operator, 'GET', '/delivery/fees'), couriers: await hit(request, shop.operator, 'GET', '/delivery/couriers'), quote: await hit(request, shop.owner, 'GET', '/delivery/fees/quote?wilayaId=9&stopdesk=false&subtotal=1000') };
      const witnessNow = await hit(request, shop.owner, 'GET', `/delivery/couriers/${witness.data.id}`);
      rec.seen(`fee quoted for Blida, home, after the three attempts: ${JSON.stringify(reads.quote.data).slice(0, 200)}`);
      rec.seen(`the account the operator tried to rename and delete: ${word(witnessNow)} « ${witnessNow.data?.displayName} »`);
      rec.seen(`operator READS the fee grid: ${word(reads.grid)} · READS the courier accounts: ${word(reads.couriers)}`);
      rec.note('02 §3 writes « — » for the operator on « delivery: couriers, fee grid ». The app lets the operator READ the grid and the list of courier accounts (needed to quote a fee and to choose a courier when sending); only the changes are refused. The spec does not say « read »: not counted as a failure.');
      await hit(request, shop.owner, 'DELETE', `/delivery/couriers/${witness.data.id}`); // leave the shop as it was

      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/delivery', async () => expect(admin.getByRole('heading', { name: 'Livraison & suivi' })).toBeVisible({ timeout: 30_000 }));
      const adminTab = await admin.locator('main').getByRole('link', { name: 'Transporteurs' }).count();
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/delivery/fees', async () => expect(page.getByTestId('fees-fill')).toBeVisible({ timeout: 30_000 }));
      const opTab = await page.locator('main').getByRole('link', { name: 'Transporteurs' }).count();
      const grid = { fill: await buttonState(page.getByTestId('fees-fill')), copy: await buttonState(page.getByTestId('fees-copy')), reset: await buttonState(page.getByTestId('fees-reset-all')) };
      await rec.shot(page, 'operator-fee-grid');
      const couriers = await refusedScreen(page, '/fr/delivery/couriers');
      await rec.shot(page, 'operator-couriers-403');
      rec.seen(`tab « Transporteurs »: admin ${adminTab ? 'present' : 'absent'} · operator ${opTab ? 'present' : 'absent'}`);
      rec.seen(`operator, fee grid buttons: Compléter ${grid.fill} · Copier ${grid.copy} · Tout réinitialiser ${grid.reset}`);
      rec.seen(`operator on /delivery/couriers: ${couriers}`);

      expectMatrix(rows);
      expect(JSON.stringify(reads.quote.data)).toContain('650');
      expect(JSON.stringify(reads.quote.data)).not.toContain('999');
      expect(witnessNow.data?.displayName).toBe('Témoin opérateur');
      expect(adminTab).toBeGreaterThan(0);
      expect(opTab).toBe(0);
      for (const b of Object.values(grid)) expect(b).toBe(`greyed (« ${ADMIN_REASON} »)`);
      expect(couriers).toContain(ADMINS_ONLY);
    },
  );

  wfCase(
    {
      id: 'ROL-011', area: 'roles', kind: 'workflow', title: 'Delivery, daily work: send a parcel, print its label, mark it delivered or failed — the three roles',
      factors: { roles: THREE, workflow: 'delivery', actions: 'send to the courier · print the label · mark delivered · mark failed', courier: 'fake ZR Express (default)', delivery: 'home' },
      steps: ['The owner prepares 2 confirmed orders per role', 'Each role sends both orders to the courier', 'Each role prints the label of the first parcel', 'Each role marks the first parcel delivered', 'Each role marks the second parcel failed', 'As the operator open Livraison & suivi (tab « Échecs ») and its delivered order'],
      expected: 'The three roles do everything. For each role the first order ends « Livrée » and the second parcel is in failure. The operator sees its failed parcel in the tab « Échecs » and its first order « Livrée ».',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(480_000);
      const p = await mkProduct(request, shop.owner, `Colis Rôles ${randomUUID().slice(0, 4)}`, 100);
      const fx = byRole(() => ({ a: '', b: '', pa: '', pb: '' }));
      for (const role of ROLES) {
        fx[role].a = (await mkOrder(request, shop.owner, p.id, { status: 'confirmed', name: `Colis ${ROLE_FR[role]} A` })).id;
        fx[role].b = (await mkOrder(request, shop.owner, p.id, { status: 'confirmed', name: `Colis ${ROLE_FR[role]} B` })).id;
      }
      const rows = await runMatrix(shop, [
        {
          action: 'send an order to the courier (2 orders)', allow: ALL,
          run: async (a, role) => {
            const first = await sendParcel(request, shop.owner, a, fx[role].a);
            const second = await sendParcel(request, shop.owner, a, fx[role].b);
            if (first.status < 300) fx[role].pa = (await parcelReady(request, shop.owner, first.data.id)).id;
            if (second.status < 300) fx[role].pb = (await parcelReady(request, shop.owner, second.data.id)).id;
            return first.status < 300 ? second : first;
          },
        },
        { action: 'print the label of a parcel', allow: ALL, run: (a, role) => hit(request, a, 'GET', `/shipments/${fx[role].pa}/label?format=a6`) },
        { action: 'mark a parcel delivered', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/shipments/${fx[role].pa}/mark-delivered`, {}) },
        { action: 'mark a parcel failed (customer unreachable)', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/shipments/${fx[role].pb}/mark-failed`, { reason: 'unreachable' }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const end = {} as Record<Role, string>;
      for (const role of ROLES) {
        const o = await until(() => orderOf(request, shop.owner, fx[role].a), (x) => x.status === 'delivered', { timeoutMs: 20_000 });
        const pb = fx[role].pb ? (await hit(request, shop.owner, 'GET', `/shipments/${fx[role].pb}`)).data?.status : 'no parcel';
        end[role] = `first order ${o.status} · second parcel ${pb}`;
      }
      rec.seen(ROLES.map((r) => `${r}: ${end[r]}`).join(' | '));

      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/delivery?tab=failed', async () => expect(page.getByRole('heading', { name: 'Livraison & suivi' })).toBeVisible({ timeout: 30_000 }));
      await expect(page.getByText('Colis Opérateur B').first()).toBeVisible({ timeout: 30_000 });
      const failedRow = (await page.locator('main tbody tr').filter({ hasText: 'Colis Opérateur B' }).first().innerText()).replace(/\s+/g, ' ');
      rec.seen(`operator, tab « Échecs »: ${failedRow.slice(0, 260)}`);
      await rec.shot(page, 'operator-delivery-failures');
      await openScreen(page, `/fr/orders/${fx.operator.a}`, async () => expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 }));
      await rec.shot(page, 'operator-delivered-order');

      expectMatrix(rows);
      for (const role of ROLES) {
        expect(end[role], `${role}: first order`).toContain('first order delivered');
        expect(end[role], `${role}: second parcel`).toMatch(/second parcel (failed|delivery_failed)/);
      }
      await expect(page.getByText('Livrée').first()).toBeVisible();
    },
  );

  // =================================================================================================================
  // Inbox and AI
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-012', area: 'roles', kind: 'workflow', title: 'Inbox: answer a customer by hand and pause the AI — the three roles; delete a conversation — owner and admin',
      factors: { roles: THREE, workflow: 'inbox', actions: 'answer by hand · pause the AI on the conversation · resume it · delete a conversation', page: 'fake Facebook page with an AI agent (draft) linked to it' },
      steps: ['Four customers write to the page (fake Messenger)', 'Each role answers the first customer by hand', 'Each role pauses the AI on that conversation, then resumes it', 'Each role deletes one of the three other conversations', 'The operator pauses the AI again; open the conversation as the operator, read the banner, click « Reprendre »'],
      expected: 'Answering, pausing and resuming: accepted for the three roles (the three answers are in the thread). Deleting a conversation: owner and admin; the operator is refused (403) and its conversation is still listed. On the operator’s screen the thread shows its answer, the banner of the paused AI (« IA en pause sur cette conversation », or « IA mise en pause par <name> » when a person paused it), no « Supprimer la conversation » in the Actions menu, and the AI resumes when the operator asks.',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(420_000);
      const page1 = shop.pages.find((c) => c.platform === 'facebook')!;
      // the page needs an AI agent: without one the screen greys « Mettre l'IA en pause / Reprendre l'IA » (« Aucun agent sur cette page. »)
      const agent = await hit(request, shop.owner, 'POST', '/agents', { presetKey: 'vendeur-pro', name: `Agent boîte ${randomUUID().slice(0, 4)}` });
      expect(agent.status, `fixture agent: ${word(agent)} ${agent.message ?? ''}`).toBeLessThan(300);
      const linked = await hit(request, shop.owner, 'PUT', `/channels/${page1.id}/agent`, { agentId: agent.data.id, move: true });
      expect(linked.status, `fixture: agent on the page: ${word(linked)} ${linked.message ?? ''}`).toBeLessThan(300);
      const n = () => String(Math.floor(1000 + Math.random() * 9000));
      const main = n();
      const own = { owner: n(), admin: n(), operator: n() } as Record<Role, string>;
      await inject(request, shop.owner, { channelId: page1.id, sender: main, text: 'Bonjour, vous livrez à Blida ?' });
      for (const role of ROLES) await inject(request, shop.owner, { channelId: page1.id, sender: own[role], text: `Bonjour, question pour ${role}` });
      const conv = await conversationOf(request, shop.owner, main, 60_000);
      const mine = {} as Record<Role, string>;
      for (const role of ROLES) mine[role] = (await conversationOf(request, shop.owner, own[role], 60_000)).id;
      const version = async () => (await hit(request, shop.owner, 'GET', `/conversations/${conv.id}`)).data.version as number;
      const rows = await runMatrix(shop, [
        { action: 'answer the customer by hand', allow: ALL, run: (a, role) => hit(request, a, 'POST', `/conversations/${conv.id}/messages`, { text: `Oui, livraison à Blida sous 48 h (${ROLE_FR[role]})` }, { idem: true }) },
        { action: 'pause the AI on the conversation', allow: ALL, run: async (a) => hit(request, a, 'PATCH', `/conversations/${conv.id}`, { aiPaused: true, version: await version() }) },
        { action: 'resume the AI on the conversation', allow: ALL, run: async (a) => hit(request, a, 'PATCH', `/conversations/${conv.id}`, { aiPaused: false, version: await version() }) },
        { action: 'delete a conversation', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'DELETE', `/conversations/${mine[role]}`) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const thread = ((await hit(request, shop.owner, 'GET', `/conversations/${conv.id}/messages?limit=50`)).data ?? []) as { author: string; text: string | null }[];
      const answers = thread.filter((m) => m.text?.startsWith('Oui, livraison à Blida')).map((m) => `${m.author}: ${m.text}`);
      const left = {} as Record<Role, number>;
      for (const role of ROLES) left[role] = (await hit(request, shop.owner, 'GET', `/conversations/${mine[role]}`)).status;
      rec.seen(`answers stored in the thread: ${answers.join(' | ')}`);
      rec.seen(`the conversation each role tried to delete (200 = still there): ${ROLES.map((r) => `${r} ${left[r]}`).join(' · ')}`);

      const pausedAgain = await hit(request, shop.operator, 'PATCH', `/conversations/${conv.id}`, { aiPaused: true, version: await version() });
      const page = await userPage(browser, shop.operator);
      await openScreen(page, `/fr/inbox/${conv.id}`, async () => expect(page.getByTestId('thread')).toHaveAttribute('data-conversation', conv.id, { timeout: 30_000 }));
      const t = page.getByTestId('thread');
      await expect(t.getByText('Oui, livraison à Blida sous 48 h (Opérateur)').first()).toBeVisible({ timeout: 30_000 });
      await expect(t.getByTestId('resume-ai').first()).toBeVisible({ timeout: 30_000 });
      const banner = (await t.innerText()).replace(/\s+/g, ' ').match(/IA (en pause sur cette conversation|mise en pause par)[^.]*\.[^.]*\./)?.[0] ?? '(no banner)';
      await rec.shot(page, 'operator-thread-ai-paused');
      await t.getByRole('button', { name: 'Actions', exact: true }).click();
      const menu = await menuEntries(page);
      await page.keyboard.press('Escape');
      const composer = await t.locator('[data-composer="ready"]').count();
      rec.seen(`operator pauses the AI again: ${word(pausedAgain)}; banner on its screen: « ${banner} »; composer ready: ${composer ? 'yes' : 'no'}`);
      rec.seen(`operator, Actions of the conversation: ${menu.join(' | ')}`);
      const resumeButton = await buttonState(t.getByTestId('resume-ai').first());
      if (resumeButton === 'usable') await t.getByTestId('resume-ai').first().click();
      const resumed = await until(async () => (await hit(request, shop.owner, 'GET', `/conversations/${conv.id}`)).data.aiPaused as boolean, (v) => v === false, { timeoutMs: 20_000 }).catch(() => true);
      rec.seen(`« Reprendre l'IA » on the operator’s banner: ${resumeButton}; after the click: AI paused = ${resumed}`);
      await rec.shot(page, 'operator-thread-ai-resumed');
      await hit(request, shop.owner, 'PUT', `/channels/${page1.id}/agent`, { agentId: null }); // leave the page as it was
      await hit(request, shop.owner, 'DELETE', `/agents/${agent.data.id}`);

      expectMatrix(rows);
      expect(answers.length, 'the three answers are in the thread').toBe(3);
      expect(left.operator, 'the operator’s conversation was not deleted').toBe(200);
      expect(left.owner).not.toBe(200);
      expect(left.admin).not.toBe(200);
      expect(pausedAgain.status).toBe(200);
      expect(banner).toMatch(/IA (en pause sur cette conversation|mise en pause par)/);
      expect(composer).toBeGreaterThan(0);
      expect(menu.some((m) => m.startsWith('Supprimer la conversation')), '« Supprimer la conversation » offered to the operator').toBe(false);
      expect(resumed).toBe(false);
    },
  );

  wfCase(
    {
      id: 'ROL-013', area: 'roles', kind: 'workflow', title: 'AI agents: create, modify, delete — owner and admin; the operator reads and tests',
      factors: { roles: THREE, workflow: 'AI agents (« Agents IA » — not the human operator)', actions: 'create a draft agent · rename it · read the list · test in the sandbox · delete' },
      steps: ['Each role creates an AI agent from the model « Vendeur Pro »', 'Each role renames an AI agent', 'Each role reads the list of agents', 'Each role sends a test message to an agent in the sandbox', 'Each role deletes an AI agent', 'As the operator open Agents IA and the creation page by its address'],
      expected: 'Create, rename, delete: owner and admin; the operator is refused (403) and the agent it aimed at keeps its name. Reading the list and testing in the sandbox: the three roles. The operator’s screen lists the agents without « + Nouvel agent », and the creation page shows « Accès refusé ».',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const tag = randomUUID().slice(0, 4);
      const witness = await hit(request, shop.owner, 'POST', '/agents', { presetKey: 'vendeur-pro', name: `Agent témoin ${tag}` });
      expect(witness.status, `fixture agent: ${word(witness)} ${witness.message ?? ''}`).toBeLessThan(300);
      const made = byRole(() => '');
      const target = (role: Role) => made[role] || witness.data.id;
      const rows = await runMatrix(shop, [
        { action: 'create an AI agent (draft, model « Vendeur Pro »)', allow: ADMIN_UP, run: async (a, role) => { const r = await hit(request, a, 'POST', '/agents', { presetKey: 'vendeur-pro', name: `Agent ${ROLE_FR[role]} ${tag}` }); made[role] = r.data?.id ?? ''; return r; } },
        { action: 'rename an AI agent', allow: ADMIN_UP, run: async (a, role) => hit(request, a, 'PATCH', `/agents/${target(role)}`, { name: `Agent renommé ${ROLE_FR[role]} ${tag}`, version: (await hit(request, shop.owner, 'GET', `/agents/${target(role)}`)).data.version }) },
        { action: 'read the list of AI agents', allow: ALL, run: (a) => hit(request, a, 'GET', '/agents') },
        { action: 'test an AI agent in the sandbox', allow: ALL, run: (a) => hit(request, a, 'POST', `/agents/${witness.data.id}/test`, { messages: [{ role: 'user', text: 'Bonjour, vous avez des parfums ?' }] }) },
        { action: 'delete an AI agent', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'DELETE', `/agents/${target(role)}`) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const witnessNow = await hit(request, shop.owner, 'GET', `/agents/${witness.data.id}`);
      rec.seen(`the agent the operator tried to rename and delete: ${word(witnessNow)} « ${witnessNow.data?.name} »`);

      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/agents', async () => expect(admin.getByText(`Agent témoin ${tag}`).first()).toBeVisible({ timeout: 30_000 }));
      const adminNew = (await admin.getByRole('link', { name: '+ Nouvel agent' }).count()) + (await admin.getByRole('button', { name: '+ Nouvel agent' }).count());
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/agents', async () => expect(page.getByText(`Agent témoin ${tag}`).first()).toBeVisible({ timeout: 30_000 }));
      const opNew = (await page.getByRole('link', { name: '+ Nouvel agent' }).count()) + (await page.getByRole('button', { name: '+ Nouvel agent' }).count());
      await rec.shot(page, 'operator-agents');
      const wizard = await refusedScreen(page, '/fr/agents/new');
      rec.seen(`« + Nouvel agent »: admin ${adminNew ? 'present' : 'absent'} · operator ${opNew ? 'present' : 'absent'}`);
      rec.seen(`operator on /agents/new: ${wizard}`);
      await hit(request, shop.owner, 'DELETE', `/agents/${witness.data.id}`); // leave the shop as it was

      expectMatrix(rows);
      expect(witnessNow.data?.name).toBe(`Agent témoin ${tag}`);
      expect(adminNew).toBeGreaterThan(0);
      expect(opNew).toBe(0);
      expect(wizard).toContain(ADMINS_ONLY);
    },
  );

  wfCase(
    {
      id: 'ROL-014', area: 'roles', kind: 'workflow', title: 'Pages: connect a page and give it to an AI agent — owner and admin; the operator only sees the pages',
      factors: { roles: THREE, workflow: 'connected pages', actions: 'start the Facebook connection · read the pages · give a page to an AI agent · take it back', page: 'fake Facebook page 2' },
      steps: ['Each role starts the connection of a Facebook page', 'Each role reads the connected pages', 'Each role gives the second page to an AI agent, then takes the agent off', 'As the admin and as the operator open Pages connectées'],
      expected: 'Starting a connection, linking and unlinking an agent: owner and admin; the operator is refused (403). The three roles read the pages. The operator’s screen lists the pages without « Connecter Facebook », « Connecter Instagram » or « Rattacher un agent »; the admin has them.',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const page2 = shop.pages.filter((c) => c.platform === 'facebook')[1]!;
      const agent = await hit(request, shop.owner, 'POST', '/agents', { presetKey: 'vendeur-pro', name: `Agent pages ${randomUUID().slice(0, 4)}` });
      expect(agent.status, `fixture agent: ${word(agent)}`).toBeLessThan(300);
      const rows = await runMatrix(shop, [
        { action: 'start connecting a Facebook page', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/channels/connect/facebook') },
        { action: 'read the connected pages', allow: ALL, run: (a) => hit(request, a, 'GET', '/channels') },
        { action: 'give a page to an AI agent', allow: ADMIN_UP, run: (a) => hit(request, a, 'PUT', `/channels/${page2.id}/agent`, { agentId: agent.data.id, move: true }) },
        { action: 'take the AI agent off the page', allow: ADMIN_UP, run: (a) => hit(request, a, 'PUT', `/channels/${page2.id}/agent`, { agentId: null }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const linked = (await hit(request, shop.owner, 'GET', `/channels/${page2.id}`)).data?.agent;
      rec.seen(`agent on « ${page2.name} » at the end: ${linked ? linked.name : 'none'}`);
      await hit(request, shop.owner, 'DELETE', `/agents/${agent.data.id}`);

      const read = async (p: import('@playwright/test').Page) => ({ facebook: await buttonState(p.getByTestId('connect-facebook')), instagram: await buttonState(p.getByTestId('connect-instagram')), link: await buttonState(p.getByTestId('card-link-agent')), pages: await p.locator('main').getByText(/Boutique Démo [12]/).count() });
      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/channels', async () => expect(admin.getByText('Boutique Démo 2').first()).toBeVisible({ timeout: 30_000 }));
      const a = await read(admin);
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/channels', async () => expect(page.getByText('Boutique Démo 2').first()).toBeVisible({ timeout: 30_000 }));
      const o = await read(page);
      await rec.shot(page, 'operator-channels');
      rec.seen(`admin, Pages connectées: Connecter Facebook ${a.facebook} · Connecter Instagram ${a.instagram} · Rattacher un agent ${a.link}`);
      rec.seen(`operator, Pages connectées: ${o.pages} page names shown · Connecter Facebook ${o.facebook} · Connecter Instagram ${o.instagram} · Rattacher un agent ${o.link}`);

      expectMatrix(rows);
      expect(linked ?? null).toBeNull();
      expect(a).toMatchObject({ facebook: 'usable', instagram: 'usable', link: 'usable' });
      expect(o).toMatchObject({ facebook: 'absent', instagram: 'absent', link: 'absent' });
      expect(o.pages).toBeGreaterThanOrEqual(2);
    },
  );

  // =================================================================================================================
  // Team and settings
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-015', area: 'roles', kind: 'workflow', title: 'Team: invite, change a role, remove a member — the owner only; nobody touches the owner',
      factors: { roles: THREE, workflow: 'team', actions: 'invite · change a role · remove a member · demote or remove the owner' },
      steps: ['Each role sends an invitation', 'The admin tries to promote the operator and to remove it; the operator tries to demote the admin and to remove it', 'The admin tries to demote and to remove the owner; the owner tries it on itself', 'As the admin and as the operator open Paramètres › Membres'],
      expected: 'Only the owner’s invitation is accepted; the admin and the operator are refused (403) on invite, role change and removal. The owner can be demoted or removed by nobody (refused, « Le propriétaire ne peut être retiré ni rétrogradé. » for the owner itself). The team is unchanged: 1 owner, 1 admin, 1 operator. Admin and operator see the list of members without « Inviter un membre » and without the « Actions » menu.',
      spec: `${SPEC}; 02 §1 (OWNER_IMMUTABLE)`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const members = async () => ((await hit(request, shop.owner, 'GET', '/workspace/members')).data ?? []) as { id: string; role: Role; user: { email: string } }[];
      const before = await members();
      const id = (role: Role) => before.find((m) => m.user.email === shop[role].email)!.id;
      const mail = byRole(() => `qa.wfrol.${randomUUID().slice(0, 8)}@example.com`);
      const rows = await runMatrix(shop, [{ action: 'invite a member', allow: OWNER_ONLY, run: (a, role) => hit(request, a, 'POST', '/workspace/invitations', { email: mail[role], role: 'operator' }) }]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const pending = ((await hit(request, shop.owner, 'GET', '/workspace/invitations')).data ?? []) as { id: string; email: string }[];
      const sent = pending.filter((i) => Object.values(mail).includes(i.email));
      for (const i of sent) await hit(request, shop.owner, 'DELETE', `/workspace/invitations/${i.id}`); // the owner takes its test invitation back
      const refusals: [string, Answer][] = [
        ['admin promotes the operator to admin', await hit(request, shop.admin, 'PATCH', `/workspace/members/${id('operator')}`, { role: 'admin' })],
        ['admin removes the operator', await hit(request, shop.admin, 'DELETE', `/workspace/members/${id('operator')}`)],
        ['operator demotes the admin', await hit(request, shop.operator, 'PATCH', `/workspace/members/${id('admin')}`, { role: 'operator' })],
        ['operator removes the admin', await hit(request, shop.operator, 'DELETE', `/workspace/members/${id('admin')}`)],
        ['admin demotes the owner', await hit(request, shop.admin, 'PATCH', `/workspace/members/${id('owner')}`, { role: 'operator' })],
        ['admin removes the owner', await hit(request, shop.admin, 'DELETE', `/workspace/members/${id('owner')}`)],
      ];
      const self: [string, Answer][] = [
        ['owner demotes itself', await hit(request, shop.owner, 'PATCH', `/workspace/members/${id('owner')}`, { role: 'admin' })],
        ['owner removes itself', await hit(request, shop.owner, 'DELETE', `/workspace/members/${id('owner')}`)],
      ];
      for (const [what, r] of [...refusals, ...self]) rec.seen(`${what}: ${word(r)}${r.message ? ` « ${r.message} »` : ''}`);
      const after = await members();
      const team = (list: { role: Role }[]) => ROLES.map((r) => `${list.filter((m) => m.role === r).length} ${r}`).join(', ');
      rec.seen(`invitations created by the three attempts: ${sent.map((i) => (i.email === mail.owner ? 'owner’s' : i.email === mail.admin ? 'ADMIN’S' : 'OPERATOR’S')).join(', ') || 'none'}; team before: ${team(before)}; after: ${team(after)}`);

      const seenBy = {} as Record<'owner' | 'admin' | 'operator', string>;
      for (const role of ROLES) {
        const page = await userPage(browser, who(shop, role));
        await openScreen(page, '/fr/settings/members', async () => expect(page.locator('main').getByText('OPÉRATEUR').first()).toBeVisible({ timeout: 30_000 }));
        seenBy[role] = `invite ${await buttonState(page.getByTestId('members-invite'))} · ${await page.locator('main').getByRole('button', { name: 'Actions' }).count()} « Actions » menus · ${await page.locator('main').getByText(/@example\.com/).count()} members listed`;
        rec.seen(`${role}, Paramètres › Membres: ${seenBy[role]}`);
        if (role !== 'owner') await rec.shot(page, `members-${role}`);
      }

      expectMatrix(rows);
      expect(sent.map((i) => i.email)).toEqual([mail.owner]);
      for (const [what, r] of refusals) expect(`${r.status} ${r.code}`, what).toBe('403 FORBIDDEN');
      for (const [what, r] of self) expect(r.code, what).toBe('OWNER_IMMUTABLE');
      expect(team(after)).toBe('1 owner, 1 admin, 1 operator');
      expect(seenBy.owner).toContain('invite usable · 3 « Actions » menus');
      expect(seenBy.admin).toContain('invite absent · 0 « Actions » menus · 3 members listed');
      expect(seenBy.operator).toContain('invite absent · 0 « Actions » menus · 3 members listed');
    },
  );

  wfCase(
    {
      id: 'ROL-016', area: 'roles', kind: 'workflow', title: 'Team: a role changed by the owner applies at once (operator → admin → operator)',
      factors: { roles: 'owner + a new member', workflow: 'team', actions: 'change a role', check: 'create a product before / after each change, same session' },
      steps: ['The owner invites a new operator (Karim) who joins', 'Karim tries to create a product', 'The owner changes Karim to admin; Karim tries again without logging in again', 'Open Paramètres › Membres as the owner', 'The owner changes Karim back to operator; Karim tries again', 'The owner removes Karim'],
      expected: 'As an operator Karim is refused (403). Right after the change to admin the same session creates the product, and the members screen shows Karim as ADMIN. Right after the change back to operator he is refused again.',
      spec: `${SPEC}; 10-user-flows.md FL-13`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const karim = await inviteMember(request, shop.owner, 'operator', 'Karim');
      const member = (((await hit(request, shop.owner, 'GET', '/workspace/members')).data ?? []) as { id: string; role: string; user: { email: string } }[]).find((m) => m.user.email === karim.email)!;
      const tryProduct = () => hit(request, karim, 'POST', '/products', { name: `Essai Karim ${randomUUID().slice(0, 4)}`, sku: `ROLK-${randomUUID().slice(0, 8).toUpperCase()}`, price: 900, stock: 1 }, { noRelogin: true });
      const role = async () => (((await hit(request, shop.owner, 'GET', '/workspace/members')).data ?? []) as { id: string; role: string }[]).find((m) => m.id === member.id)?.role;
      const asOperator = await tryProduct();
      const promote = await hit(request, shop.owner, 'PATCH', `/workspace/members/${member.id}`, { role: 'admin' });
      const asAdmin = await tryProduct();
      const roleMid = await role();
      rec.seen(`Karim joins as ${member.role}: create a product → ${word(asOperator)}`);
      rec.seen(`owner changes Karim to admin: ${word(promote)}; role read back: ${roleMid}; Karim creates a product at once (same session) → ${word(asAdmin)}`);
      const page = await userPage(browser, shop.owner);
      await openScreen(page, '/fr/settings/members', async () => expect(page.locator('main').getByText('Karim Ferhat').first()).toBeVisible({ timeout: 30_000 }));
      const row = (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Karim Ferhat.{0,140}/)?.[0] ?? '';
      rec.seen(`owner’s members screen: ${row}`);
      await rec.shot(page, 'karim-admin');
      const demote = await hit(request, shop.owner, 'PATCH', `/workspace/members/${member.id}`, { role: 'operator' });
      const asOperatorAgain = await tryProduct();
      rec.seen(`owner changes Karim back to operator: ${word(demote)}; Karim creates a product at once → ${word(asOperatorAgain)}`);
      if (asAdmin.data?.id) await hit(request, shop.owner, 'DELETE', `/products/${asAdmin.data.id}?mode=archive`);
      const removed = await hit(request, shop.owner, 'DELETE', `/workspace/members/${member.id}`);
      rec.seen(`owner removes Karim at the end (keeps the seats of the plan free): ${word(removed)}`);

      expect(`${asOperator.status} ${asOperator.code}`).toBe('403 FORBIDDEN');
      expect(promote.status).toBeLessThan(300);
      expect(roleMid).toBe('admin');
      expect(asAdmin.status, `as admin, at once: ${word(asAdmin)}`).toBe(201);
      expect(row).toMatch(/ADMIN/);
      expect(demote.status).toBeLessThan(300);
      expect(`${asOperatorAgain.status} ${asOperatorAgain.code}`).toBe('403 FORBIDDEN');
    },
  );

  wfCase(
    {
      id: 'ROL-017', area: 'roles', kind: 'workflow', title: 'Team: a removed member loses access at once',
      factors: { roles: 'owner + a new operator', workflow: 'team', actions: 'remove a member', check: 'same session before / after, new login, screen' },
      steps: ['The owner invites a new operator (Samir) who joins and opens Commandes in a browser', 'Samir reads the orders and the products (works)', 'The owner removes Samir', 'Samir reads the orders and the products again with the SAME session', 'Samir reloads Commandes in the browser, then logs in again'],
      expected: 'Before: Samir reads the orders and the products. Right after the removal the same session is refused on both (never 200) and the order of the shop is no longer shown after a reload. Samir’s account still exists (he can log in) but it has no access to the shop any more; the members list no longer shows him. (Screen text of the removal dialog: « Ce membre perd immédiatement l’accès à l’espace. »)',
      spec: `${SPEC}; 02 §1 (every request resolves the membership); dialog text settings.members.remove.description`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const samir = await inviteMember(request, shop.owner, 'operator', 'Samir');
      const witness = await mkOrder(request, shop.owner, shop.product.id, { name: `Retrait Témoin ${randomUUID().slice(0, 4)}` });
      const member = (((await hit(request, shop.owner, 'GET', '/workspace/members')).data ?? []) as { id: string; user: { email: string } }[]).find((m) => m.user.email === samir.email)!;
      const page = await userPage(browser, samir);
      await openScreen(page, '/fr/orders', async () => expect(page.locator(`tr[data-row="${witness.id}"]`)).toBeVisible({ timeout: 30_000 }));
      await rec.shot(page, 'samir-before');
      const read = async (o: { noRelogin?: boolean } = { noRelogin: true }) => ({ orders: await hit(request, samir, 'GET', '/orders?pageSize=25', undefined, o), order: await hit(request, samir, 'GET', `/orders/${witness.id}`, undefined, o), products: await hit(request, samir, 'GET', '/products?pageSize=25', undefined, o) });
      const before = await read();
      const removal = await hit(request, shop.owner, 'DELETE', `/workspace/members/${member.id}`);
      const after = await read();
      rec.seen(`before the removal — orders ${word(before.orders)} · the order ${word(before.order)} · products ${word(before.products)}`);
      rec.seen(`owner removes Samir: ${word(removal)}`);
      rec.seen(`right after, SAME session — orders ${word(after.orders)} · the order ${word(after.order)} · products ${word(after.products)}`);

      await page.goto('/fr/orders').catch(() => undefined);
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
      await page.waitForTimeout(2500);
      const rowsShown = await page.locator(`tr[data-row="${witness.id}"]`).count();
      const screen = await visibleText(page, 420);
      rec.seen(`Samir reloads Commandes: address ${new URL(page.url()).pathname}; the order of the shop is ${rowsShown ? 'STILL SHOWN' : 'not shown'}; screen: ${screen}`);
      await rec.shot(page, 'samir-after');
      const login = await request.post('http://localhost:4010/api/v1/auth/login', { data: { email: samir.email, password: samir.password } });
      const fresh = { ...samir, accessToken: login.ok() ? ((await login.json()) as { data: { accessToken: string } }).data.accessToken : '' };
      const again = { orders: await hit(request, fresh, 'GET', '/orders?pageSize=25', undefined, { noRelogin: true }), order: await hit(request, fresh, 'GET', `/orders/${witness.id}`, undefined, { noRelogin: true }) };
      const list = ((await hit(request, shop.owner, 'GET', '/workspace/members')).data ?? []) as { user: { email: string } }[];
      rec.seen(`Samir logs in again: ${login.status()}; with the new session — orders ${word(again.orders)} · the order ${word(again.order)}; still in the members list: ${list.some((m) => m.user.email === samir.email) ? 'YES' : 'no'}`);
      await page.context().close().catch(() => undefined);
      await hit(request, shop.owner, 'DELETE', `/orders/${witness.id}?confirmNumber=${encodeURIComponent(witness.number)}`);

      expect([before.orders.status, before.order.status, before.products.status]).toEqual([200, 200, 200]);
      expect(removal.status).toBeLessThan(300);
      for (const [what, r] of Object.entries(after)) expect([401, 403, 404], `same session, ${what}: ${word(r)}`).toContain(r.status);
      expect(rowsShown, 'the order of the shop on Samir’s screen after the removal').toBe(0);
      expect(login.status(), 'the account still exists').toBeLessThan(300);
      for (const [what, r] of Object.entries(again)) expect([401, 403, 404], `new session, ${what}: ${word(r)}`).toContain(r.status);
      expect(list.some((m) => m.user.email === samir.email)).toBe(false);
    },
  );

  wfCase(
    {
      id: 'ROL-018', area: 'roles', kind: 'workflow', title: 'Shop settings: owner and admin change them; deleting the shop and transferring it stay with the owner',
      factors: { roles: THREE, workflow: 'shop settings', actions: 'rename the shop · add a quick reply · read the settings · delete the shop · transfer the ownership' },
      steps: ['Each role renames the shop', 'Each role adds a quick reply', 'Each role reads the shop settings', 'The admin and the operator ask to delete the shop and to take its ownership (never done as the owner in this test)', 'As the operator open Paramètres › Espace de travail; as the admin open it, then Zone de danger'],
      expected: 'Rename and quick reply: owner and admin; the operator is refused (403). The three roles read the settings. Deleting the shop and transferring the ownership: refused (403) for the admin and the operator; the shop is still active. The operator gets « Accès refusé » on Espace de travail; the admin opens the form but gets « Accès refusé — réservée au propriétaire » on Zone de danger.',
      spec: SPEC,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const original = (await hit(request, shop.owner, 'GET', '/workspace')).data;
      const quick = byRole(() => '');
      const rows = await runMatrix(shop, [
        { action: 'rename the shop', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'PATCH', '/workspace', { name: `Boutique Rôles (${ROLE_FR[role]})` }) },
        { action: 'add a quick reply', allow: ADMIN_UP, run: async (a, role) => { const r = await hit(request, a, 'POST', '/workspace/quick-replies', { title: `Délai ${ROLE_FR[role]} ${randomUUID().slice(0, 4)}`, body: 'Livraison sous 48 h.' }); quick[role] = r.data?.id ?? ''; return r; } },
        { action: 'read the shop settings', allow: ALL, run: (a) => hit(request, a, 'GET', '/workspace') },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const name = (await hit(request, shop.owner, 'GET', '/workspace')).data.name;
      const ownerOnly: [string, Answer][] = [
        ['admin asks to delete the shop', await hit(request, shop.admin, 'DELETE', '/workspace', {})],
        ['operator asks to delete the shop', await hit(request, shop.operator, 'DELETE', '/workspace', {})],
        ['admin asks for the ownership of the shop', await hit(request, shop.admin, 'POST', `/workspaces/${shop.owner.workspaceId}/transfer-ownership`, {})],
        ['operator asks for the ownership of the shop', await hit(request, shop.operator, 'POST', `/workspaces/${shop.owner.workspaceId}/transfer-ownership`, {})],
      ];
      for (const [what, r] of ownerOnly) rec.seen(`${what}: ${word(r)}`);
      const now = (await hit(request, shop.owner, 'GET', '/workspace')).data;
      rec.seen(`shop name after the three renames: « ${name} » (the operator’s would be « Boutique Rôles (Opérateur) »); shop status: ${now.status}`);
      await hit(request, shop.owner, 'PATCH', '/workspace', { name: original.name });
      for (const role of ROLES) if (quick[role]) await hit(request, shop.owner, 'DELETE', `/workspace/quick-replies/${quick[role]}`);

      const page = await userPage(browser, shop.operator);
      const opSettings = await refusedScreen(page, '/fr/settings/workspace');
      await rec.shot(page, 'operator-settings-403');
      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/settings/workspace', async () => expect(admin.getByRole('heading', { name: 'Espace de travail' })).toBeVisible({ timeout: 30_000 }));
      const adminForm = await admin.locator('main input').count();
      const adminDanger = await refusedScreen(admin, '/fr/settings/danger');
      await rec.shot(admin, 'admin-danger-403');
      rec.seen(`operator on Paramètres › Espace de travail: ${opSettings}`);
      rec.seen(`admin on Paramètres › Espace de travail: form with ${adminForm} fields; on Zone de danger: ${adminDanger}`);

      expectMatrix(rows);
      expect(name).toBe('Boutique Rôles (Admin)');
      for (const [what, r] of ownerOnly) expect(`${r.status} ${r.code}`, what).toBe('403 FORBIDDEN');
      expect(now.status).toBe('active');
      expect(opSettings).toContain(ADMINS_ONLY);
      expect(adminForm).toBeGreaterThan(0);
      expect(adminDanger).toContain('Cette page est réservée au propriétaire de l\'espace. Votre rôle : Admin.');
    },
  );

  // =================================================================================================================
  // Numbers
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-019', area: 'roles', kind: 'workflow', title: 'Reports: owner and admin only',
      factors: { roles: THREE, workflow: 'numbers', actions: 'open the reports · read « Ventes par période » · export it (CSV)' },
      steps: ['Each role opens the list of reports', 'Each role reads the report « Ventes par période » (30 days)', 'Each role exports it in CSV', 'As the admin and as the operator open Rapports'],
      expected: 'Owner and admin read and export the reports. The operator is refused (403) on the three, has no « Rapports » in its menu and gets « Accès refusé » on the page.',
      spec: SPEC,
    },
    async ({ browser, request, rec }) => {
      const rows = await runMatrix(shop, [
        { action: 'open the list of reports', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/reports') },
        { action: 'read the report « Ventes par période » (30 days)', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/reports/sales_by_period?period=30d&format=json') },
        { action: 'export the report (CSV)', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/reports/sales_by_period?period=30d&format=csv') },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/reports', async () => expect(admin.getByText('Ventes par période').first()).toBeVisible({ timeout: 30_000 }));
      const adminHead = (await admin.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 120);
      const page = await userPage(browser, shop.operator);
      const refused = await refusedScreen(page, '/fr/reports');
      await rec.shot(page, 'operator-reports-403');
      rec.seen(`admin on Rapports: ${adminHead}`);
      rec.seen(`operator on Rapports: ${refused}`);

      expectMatrix(rows);
      expect(adminHead).toContain('Rapports');
      expect(refused).toContain(ADMINS_ONLY);
    },
  );

  wfCase(
    {
      id: 'ROL-020', area: 'roles', kind: 'workflow', title: 'Statistics and home figures: the three roles read the same numbers',
      factors: { roles: THREE, workflow: 'numbers', actions: 'read Statistiques (overview, 30 days) · read the home dashboard' },
      steps: ['Each role reads the statistics overview of the last 30 days', 'Each role reads the figures of the home page', 'As the operator open Statistiques'],
      expected: 'The three roles read the statistics and the home figures (the operator in read only), and the three get the same revenue and order figures. The operator’s Statistiques page shows the figures.',
      spec: SPEC,
    },
    async ({ browser, request, rec }) => {
      const kpis = {} as Record<Role, string>;
      const rows = await runMatrix(shop, [
        { action: 'read the statistics overview (30 days)', allow: ALL, run: async (a, role) => { const r = await hit(request, a, 'GET', '/analytics/overview?period=30d'); kpis[role] = JSON.stringify(r.data?.kpis ?? null); return r; } },
        { action: 'read the figures of the home page', allow: ALL, run: (a) => hit(request, a, 'GET', '/dashboard/home') },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      rec.seen(`figures of the overview — owner: ${kpis.owner?.slice(0, 260)}`);
      rec.seen(`same figures for the admin: ${kpis.admin === kpis.owner ? 'yes' : `NO ${kpis.admin?.slice(0, 200)}`} · for the operator: ${kpis.operator === kpis.owner ? 'yes' : `NO ${kpis.operator?.slice(0, 200)}`}`);
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/analytics?period=30d', async () => expect(page.getByRole('heading', { name: 'Statistiques' })).toBeVisible({ timeout: 30_000 }));
      await expect(page.getByText('DA REVENUS').first()).toBeVisible({ timeout: 30_000 });
      const shown = (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/\d[\d\s ]*DA REVENUS.{0,80}/)?.[0] ?? '';
      rec.seen(`operator on Statistiques: ${shown}`);
      await rec.shot(page, 'operator-analytics');

      expectMatrix(rows);
      expect(kpis.owner).not.toBe('null');
      expect(kpis.admin).toBe(kpis.owner);
      expect(kpis.operator).toBe(kpis.owner);
      expect(shown).toContain('DA REVENUS');
    },
  );

  wfCase(
    {
      id: 'ROL-021', area: 'roles', kind: 'workflow', title: 'Cash register (advanced stock mode): owner and admin only',
      factors: { roles: THREE, workflow: 'numbers', actions: 'read the cash register · add a manual entry of 1 000 DA', stockMode: 'advanced' },
      steps: ['Each role reads the cash register of the day', 'Each role adds a manual deposit of 1 000 DA', 'As the admin and as the operator open Caisse'],
      expected: 'Owner and admin read the register and add the entry (the two deposits appear, +2 000 DA in the day). The operator is refused (403) on both, has no « Caisse » in its menu and gets « Accès refusé » on the page.',
      spec: SPEC,
    },
    async ({ browser, request, rec }) => {
      const tag = randomUUID().slice(0, 4);
      const dayIn = async () => { const r = await hit(request, shop.owner, 'GET', '/cash?pageSize=100'); return ((r.data ?? []) as { description: string | null; amount: number }[]).filter((x) => x.description?.includes(tag)); };
      const rows = await runMatrix(shop, [
        { action: 'read the cash register', allow: ADMIN_UP, run: (a) => hit(request, a, 'GET', '/cash/stats') },
        { action: 'add a manual deposit of 1 000 DA', allow: ADMIN_UP, run: (a, role) => hit(request, a, 'POST', '/cash', { type: 'income', amount: 1000, category: 'deposit', method: 'cash', description: `Dépôt ${ROLE_FR[role]} ${tag}` }, { idem: true }) },
      ]);
      for (const line of matrixLines(rows)) rec.seen(line);
      const lines = await dayIn();
      rec.seen(`cash lines of this test: ${lines.map((l) => `${l.description} ${l.amount} DA`).join(' | ') || 'none'}`);
      const admin = await userPage(browser, shop.admin);
      await openScreen(admin, '/fr/cash', async () => expect(admin.getByRole('heading', { name: 'Caisse' })).toBeVisible({ timeout: 30_000 }));
      await expect(admin.getByText(`Dépôt Admin ${tag}`).first()).toBeVisible({ timeout: 30_000 });
      await rec.shot(admin, 'admin-cash');
      const page = await userPage(browser, shop.operator);
      const refused = await refusedScreen(page, '/fr/cash');
      await rec.shot(page, 'operator-cash-403');
      rec.seen(`admin on Caisse: sees « Dépôt Admin ${tag} » and « Dépôt Propriétaire ${tag} »: ${(await admin.getByText(`Dépôt Propriétaire ${tag}`).count()) ? 'yes' : 'no'}`);
      rec.seen(`operator on Caisse: ${refused}`);

      expectMatrix(rows);
      expect(lines.map((l) => l.description).sort()).toEqual([`Dépôt Admin ${tag}`, `Dépôt Propriétaire ${tag}`]);
      expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(2000);
      expect(refused).toContain(ADMINS_ONLY);
    },
  );

  // =================================================================================================================
  // Billing — client row 97: only the OWNER buys or pays
  // =================================================================================================================
  const subscription = async (request: import('@playwright/test').APIRequestContext) => (await hit(request, shop.owner, 'GET', '/billing/subscription')).data as { status: string; billingCycle: string; plan: { slug: string; name: string }; unpaidInvoice: { id: string; number: string; amount: number } | null };
  const packCredits = async (request: import('@playwright/test').APIRequestContext) => ((await hit(request, shop.owner, 'GET', '/credits')).data?.packs?.remaining ?? 0) as number;
  /** An unpaid invoice (renewal not paid): the fake billing clock puts the shop at the due date of its plan. */
  const unpaidInvoice = async (request: import('@playwright/test').APIRequestContext) => {
    if (!(await subscription(request)).unpaidInvoice) {
      const r = await hit(request, shop.owner, 'POST', '/dev/billing/subscription', { action: 'dunning', stage: 'd0' });
      expect(r.status, `fake billing clock: ${word(r)} ${r.message ?? ''}`).toBeLessThan(300);
    }
    return (await until(() => subscription(request), (s) => !!s.unpaidInvoice, { timeoutMs: 30_000 })).unpaidInvoice;
  };

  wfCase(
    {
      id: 'ROL-022', area: 'roles', kind: 'works', point: 'row 97 (00-known-points §2)', title: 'Billing: the OWNER buys a plan and a credit pack (fake payment gateway)',
      factors: { role: 'owner', workflow: 'billing', actions: 'buy the plan Pro · buy the pack of 500 credits', gateway: 'fake Chargily page, outcome « Payé »' },
      steps: ['As the owner ask for the plan Pro and pay on the (fake) gateway page', 'Read the plan and the invoices', 'Open Paramètres › Crédits, « Acheter un pack », choose 500 credits and pay on the gateway page', 'Read the credits'],
      expected: 'Both payments are accepted for the owner: the plan becomes Pro « active » with a paid invoice of 4 900 DA (monthly), and 500 pack credits are added with their own paid invoice.',
      spec: `${SPEC}; 00-known-points.md §2 row 97`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(420_000);
      const sub0 = await subscription(request);
      const packs0 = await packCredits(request);
      const paidPro = sub0.plan.slug === 'pro' && sub0.status === 'active';
      if (paidPro && sub0.billingCycle === 'yearly') {
        rec.blocked('The shop of this run already holds Pro yearly (the case was already run on it): there is no higher plan to buy. Run the file on a fresh shop.');
        return;
      }
      const cycle = paidPro ? 'yearly' : 'monthly';
      const pro = ((await hit(request, shop.owner, 'GET', '/plans')).data as { id: string; slug: string }[]).find((p) => p.slug === 'pro')!;
      const checkout = await hit(request, shop.owner, 'POST', '/billing/checkout', { planId: pro.id, cycle }, { idem: true });
      rec.seen(`before: plan ${sub0.plan.name} « ${sub0.status} » ${sub0.billingCycle}, pack credits ${packs0}; owner asks for Pro ${cycle}: ${word(checkout)}`);
      expect(checkout.status, `owner checkout: ${word(checkout)} ${checkout.message ?? ''}`).toBeLessThan(300);
      const page = await userPage(browser, shop.owner);
      await page.goto(checkout.data.checkoutUrl);
      await rec.shot(page, 'gateway-plan');
      await chooseOnGateway(page, 'paid');
      await expect(page.getByTestId('checkout-status')).toHaveAttribute('data-state', 'success', { timeout: 90_000 });
      await rec.shot(page, 'plan-paid');
      const sub1 = await until(() => subscription(request), (s) => s.status === 'active' && s.billingCycle === cycle, { timeoutMs: 30_000 });
      const invoices = ((await hit(request, shop.owner, 'GET', '/billing/invoices')).data ?? []) as { number: string; status: string; amount: number; kind: string }[];
      rec.seen(`after the plan payment: plan ${sub1.plan.name} « ${sub1.status} » ${sub1.billingCycle}; invoices: ${invoices.slice(0, 4).map((i) => `${i.number} ${i.kind} ${i.amount} DA ${i.status}`).join(' | ')}`);

      await openScreen(page, '/fr/settings/credits?buy=1', async () => expect(page.getByTestId('buy-pack-dialog')).toBeVisible({ timeout: 30_000 }));
      const d = page.getByTestId('buy-pack-dialog');
      await d.locator('[data-testid="pack-option"][data-pack="pack-500"]').click();
      const pay = (await page.getByTestId('pack-pay').innerText()).trim();
      await rec.shot(page, 'pack-dialog');
      await page.getByTestId('pack-pay').click();
      await chooseOnGateway(page, 'paid');
      await expect(page.getByTestId('checkout-status')).toHaveAttribute('data-state', 'success', { timeout: 90_000 });
      const said = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200);
      await rec.shot(page, 'pack-paid');
      const packs1 = await until(() => packCredits(request), (v) => v === packs0 + 500, { timeoutMs: 30_000 });
      rec.seen(`pack: button « ${pay} », return page: ${said}; pack credits ${packs0} → ${packs1}`);

      expect(`${sub1.plan.slug} ${sub1.status} ${sub1.billingCycle}`).toBe(`pro active ${cycle}`);
      expect(invoices.some((i) => i.status === 'paid' && i.amount === (cycle === 'monthly' ? 4900 : 49000)), 'a paid invoice of the plan').toBe(true);
      expect(packs1).toBe(packs0 + 500);
    },
  );

  wfCase(
    {
      id: 'ROL-023', area: 'roles', kind: 'works', point: 'row 97 (00-known-points §2)', title: 'Billing: an ADMIN reads the plan and the invoices but cannot buy a plan, buy a pack or pay an invoice',
      factors: { role: 'admin', workflow: 'billing', actions: 'read the plan, invoices, credit history · buy a plan · buy a credit pack · pay an invoice · cancel the plan', invoice: 'one unpaid invoice (renewal due)' },
      steps: ['The shop has an unpaid invoice (renewal due, fake billing clock)', 'As the admin read the plan, the invoices and the credit history', 'As the admin ask to buy the plan Starter, to buy the pack of 500 credits, to pay the unpaid invoice and to cancel the plan', 'As the admin open Paramètres › Plan & facturation, then Paramètres › Crédits'],
      expected: 'The admin reads everything (200). The four purchases / payments are refused (403) and nothing changes: same plan, same pack credits, the invoice still unpaid. On the screen no buying button is usable: the plan buttons and « Acheter un pack » are greyed with the reason « Réservé au propriétaire de l’espace. », and the unpaid invoice offers no « Payer » to the admin.',
      spec: `${SPEC} (billing.write — Owner only since 13/12, client row 97)`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const invoice = await unpaidInvoice(request);
      const sub0 = await subscription(request);
      const packs0 = await packCredits(request);
      const starter = ((await hit(request, shop.owner, 'GET', '/plans')).data as { id: string; slug: string }[]).find((p) => p.slug === 'starter')!;
      const pack = ((await hit(request, shop.owner, 'GET', '/credit-packs')).data as { id: string; slug: string }[])[0]!;
      const reads: [string, Answer][] = [
        ['read the plan', await hit(request, shop.admin, 'GET', '/billing/subscription')],
        ['read the invoices', await hit(request, shop.admin, 'GET', '/billing/invoices')],
        ['read the credit history', await hit(request, shop.admin, 'GET', '/credits/ledger')],
        ['read the pack purchases', await hit(request, shop.admin, 'GET', '/credits/packs/purchases')],
      ];
      const buys: [string, Answer][] = [
        ['buy the plan Starter', await hit(request, shop.admin, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly' }, { idem: true })],
        ['buy a credit pack', await hit(request, shop.admin, 'POST', '/credits/packs/checkout', { packId: pack.id }, { idem: true })],
        [`pay the unpaid invoice ${invoice?.number}`, await hit(request, shop.admin, 'POST', `/billing/invoices/${invoice?.id}/pay`, {}, { idem: true })],
        ['cancel the plan', await hit(request, shop.admin, 'POST', '/billing/cancel', {})],
      ];
      rec.seen(`admin — ${reads.map(([w, r]) => `${w}: ${word(r)}`).join(' · ')}`);
      rec.seen(`admin — ${buys.map(([w, r]) => `${w}: ${word(r)}`).join(' · ')}`);
      const sub1 = await subscription(request);
      rec.seen(`plan before / after: ${sub0.plan.name} « ${sub0.status} » / ${sub1.plan.name} « ${sub1.status} »; pack credits ${packs0} / ${await packCredits(request)}; unpaid invoice still there: ${sub1.unpaidInvoice?.number ?? 'NO'}`);

      const page = await userPage(browser, shop.admin);
      await openScreen(page, '/fr/settings/billing', async () => expect(page.getByTestId('plan-cards')).toBeVisible({ timeout: 30_000 }));
      const cta = {} as Record<string, string>;
      for (const slug of ['free', 'starter', 'pro']) cta[slug] = `${((await page.getByTestId(`plan-cta-${slug}`).innerText().catch(() => '')) || '—').trim()}: ${await buttonState(page.getByTestId(`plan-cta-${slug}`))}`;
      const row = page.locator(`[data-testid="invoice-row"][data-number="${invoice?.number}"]`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      const rowText = (await row.innerText()).replace(/\s+/g, ' ');
      const payButton = await buttonState(row.getByTestId('invoice-pay'));
      const dunning = (await page.locator('[data-banner="dunning"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
      await rec.shot(page, 'admin-billing', { fullPage: true });
      rec.seen(`admin, plan buttons — ${Object.entries(cta).map(([k, v]) => `${k} « ${v} »`).join(' | ')}`);
      rec.seen(`admin, unpaid invoice row: ${rowText} — « Payer »: ${payButton}; banner: ${dunning || '(none)'}`);
      await openScreen(page, '/fr/settings/credits', async () => expect(page.getByTestId('open-buy-pack')).toBeVisible({ timeout: 30_000 }));
      const buyPack = await buttonState(page.getByTestId('open-buy-pack'));
      await rec.shot(page, 'admin-credits');
      await page.goto('/fr/settings/credits?buy=1');
      await page.waitForTimeout(2500);
      const dialog = await page.getByTestId('buy-pack-dialog').count();
      const payInDialog = dialog ? await buttonState(page.getByTestId('pack-pay')) : 'no dialog';
      rec.seen(`admin, Crédits: « Acheter un pack » ${buyPack}; with the address ?buy=1: dialog ${dialog ? 'opens' : 'does not open'}, pay button ${payInDialog}`);
      if (dialog) await rec.shot(page, 'admin-credits-buy-link');

      for (const [what, r] of reads) expect(r.status, `admin may ${what}`).toBe(200);
      for (const [what, r] of buys) expect(`${r.status} ${r.code}`, `admin must not ${what}`).toBe('403 FORBIDDEN');
      expect(`${sub1.plan.slug} ${sub1.status}`).toBe(`${sub0.plan.slug} ${sub0.status}`);
      expect(sub1.unpaidInvoice?.number).toBe(invoice?.number);
      expect(await packCredits(request)).toBe(packs0);
      for (const [slug, v] of Object.entries(cta)) expect(v, `plan button ${slug}`).not.toMatch(/: usable$/);
      expect(Object.values(cta).some((v) => v.includes(OWNER_REASON)), 'a plan button says why it is greyed').toBe(true);
      expect(payButton === 'absent' || payButton.includes(OWNER_REASON), `« Payer » for the admin: ${payButton}`).toBe(true);
      expect(buyPack).toBe(`greyed (« ${OWNER_REASON} »)`);
      expect(payInDialog, 'no usable pay button behind the direct address').not.toBe('usable');
    },
  );

  wfCase(
    {
      id: 'ROL-024', area: 'roles', kind: 'works', point: 'row 97 (00-known-points §2)', title: 'Billing: the OWNER pays the unpaid invoice from the screen',
      factors: { role: 'owner', workflow: 'billing', actions: 'pay an invoice', invoice: 'renewal due, unpaid', gateway: 'fake Chargily page, outcome « Payé »' },
      steps: ['The shop has an unpaid invoice (renewal due, fake billing clock)', 'As the owner open Paramètres › Plan & facturation', 'Click « Payer » on the unpaid invoice and pay on the gateway page', 'Read the plan and the invoice'],
      expected: 'The owner sees the invoice « IMPAYÉE » with a usable « Payer » button; after the payment the invoice is paid, the plan is « active » again and the unpaid banner is gone.',
      spec: `${SPEC}; 04-business-rules.md §14 (dunning)`,
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const invoice = await unpaidInvoice(request);
      const sub0 = await subscription(request);
      const page = await userPage(browser, shop.owner);
      await openScreen(page, '/fr/settings/billing', async () => expect(page.getByTestId('plan-cards')).toBeVisible({ timeout: 30_000 }));
      const row = page.locator(`[data-testid="invoice-row"][data-number="${invoice?.number}"]`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      const before = (await row.innerText()).replace(/\s+/g, ' ');
      const payButton = await buttonState(row.getByTestId('invoice-pay'));
      await rec.shot(page, 'owner-unpaid-invoice', { fullPage: true });
      rec.seen(`plan « ${sub0.status} »; owner’s row of the invoice: ${before} — « Payer »: ${payButton}`);
      expect(payButton).toBe('usable');
      await row.getByTestId('invoice-pay').click();
      await chooseOnGateway(page, 'paid');
      await expect(page.getByTestId('checkout-status')).toHaveAttribute('data-state', 'success', { timeout: 90_000 });
      await rec.shot(page, 'invoice-paid');
      const sub1 = await until(() => subscription(request), (s) => s.status === 'active' && !s.unpaidInvoice, { timeoutMs: 30_000 });
      const paid = (((await hit(request, shop.owner, 'GET', '/billing/invoices')).data ?? []) as { number: string; status: string }[]).find((i) => i.number === invoice?.number);
      rec.seen(`after the payment: plan « ${sub1.status} », unpaid invoice: ${sub1.unpaidInvoice?.number ?? 'none'}, invoice ${paid?.number} is « ${paid?.status} »`);
      await openScreen(page, '/fr/settings/billing', async () => expect(page.getByTestId('plan-cards')).toBeVisible({ timeout: 30_000 }));
      const banner = await page.locator('[data-banner="dunning"]').count();
      rec.seen(`unpaid banner on the billing page after the payment: ${banner ? 'STILL THERE' : 'gone'}`);

      expect(before).toContain('IMPAYÉE');
      expect(sub1.status).toBe('active');
      expect(sub1.unpaidInvoice).toBeNull();
      expect(paid?.status).toBe('paid');
      expect(banner).toBe(0);
    },
  );

  wfCase(
    {
      id: 'ROL-025', area: 'roles', kind: 'works', point: 'row 97 (00-known-points §2)', title: 'Billing: an OPERATOR has no billing at all',
      factors: { role: 'operator (human team member)', workflow: 'billing', actions: 'read the plan, invoices, credit history, pack purchases · buy a plan · buy a pack · pay an invoice' },
      steps: ['As the operator read the plan, the invoices, the credit history and the pack purchases', 'As the operator ask to buy a plan, to buy a pack and to pay an invoice', 'As the operator open Paramètres, then « Plan & facturation » by its address, then Paramètres › Crédits'],
      expected: 'Everything is refused (403): the operator neither reads nor buys. Paramètres has no « Plan & facturation » entry and its address shows « Accès refusé ». No buying button is usable for the operator.',
      spec: `${SPEC} (billing rows: operator « — »)`,
    },
    async ({ browser, request, rec }) => {
      const starter = ((await hit(request, shop.owner, 'GET', '/plans')).data as { id: string; slug: string }[]).find((p) => p.slug === 'starter')!;
      const pack = ((await hit(request, shop.owner, 'GET', '/credit-packs')).data as { id: string }[])[0]!;
      const anyInvoice = (((await hit(request, shop.owner, 'GET', '/billing/invoices')).data ?? []) as { id: string }[])[0]?.id ?? randomUUID();
      const packs0 = await packCredits(request);
      const refused: [string, Answer][] = [
        ['read the plan', await hit(request, shop.operator, 'GET', '/billing/subscription')],
        ['read the invoices', await hit(request, shop.operator, 'GET', '/billing/invoices')],
        ['read the credit history', await hit(request, shop.operator, 'GET', '/credits/ledger')],
        ['read the pack purchases', await hit(request, shop.operator, 'GET', '/credits/packs/purchases')],
        ['buy the plan Starter', await hit(request, shop.operator, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly' }, { idem: true })],
        ['buy a credit pack', await hit(request, shop.operator, 'POST', '/credits/packs/checkout', { packId: pack.id }, { idem: true })],
        ['pay an invoice', await hit(request, shop.operator, 'POST', `/billing/invoices/${anyInvoice}/pay`, {}, { idem: true })],
      ];
      const balance = await hit(request, shop.operator, 'GET', '/credits');
      rec.seen(`operator — ${refused.map(([w, r]) => `${w}: ${word(r)}`).join(' · ')}`);
      rec.seen(`operator reads the credit BALANCE (GET /credits): ${word(balance)}`);
      const page = await userPage(browser, shop.operator);
      await openScreen(page, '/fr/settings/profile', async () => expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible({ timeout: 30_000 }));
      const menu = await settingsMenu(page);
      const billing = await refusedScreen(page, '/fr/settings/billing');
      await rec.shot(page, 'operator-billing-403');
      await page.goto('/fr/settings/credits');
      await page.waitForTimeout(2500);
      const credits = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      const buyPack = await buttonState(page.getByTestId('open-buy-pack'));
      await rec.shot(page, 'operator-credits');
      rec.seen(`operator, Paramètres menu: ${menu.join(' | ')}`);
      rec.seen(`operator on Plan & facturation: ${billing}`);
      rec.seen(`operator on Paramètres › Crédits: « Acheter un pack » ${buyPack}; page: ${credits.slice(credits.indexOf('Crédits Ce que'), credits.indexOf('Crédits Ce que') + 330)} … ${credits.slice(-90)}`);
      rec.note('Finding (documents / to decide): the operator has an entry Paramètres › Crédits and reads the credit balance, the plan name and the price per credit (right billing.read_credits = the three roles, GET /credits 200). 02 §3 has no row for it and gives the operator « — » on every billing row; 06 §9 lists it for the three roles. The purchase and the detailed history stay refused. Not counted as a failure of this case.');

      for (const [what, r] of refused) expect(`${r.status} ${r.code}`, `operator must not ${what}`).toBe('403 FORBIDDEN');
      expect(await packCredits(request)).toBe(packs0);
      expect(menu).not.toContain('Plan & facturation');
      expect(billing).toContain(ADMINS_ONLY);
      expect(buyPack).not.toBe('usable');
    },
  );

  // =================================================================================================================
  // Isolation between shops
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-026', area: 'roles', kind: 'workflow', title: 'A member of shop A never reads or changes an order or a product of shop B',
      factors: { roles: THREE, workflow: 'isolation between two shops', actions: 'read an order · read a product · cancel the order · change the product · read B with its shop id', other: 'a second, unrelated shop' },
      steps: ['The owner of shop B creates a product and an order', 'Each member of shop A (owner, admin, operator) reads that order and that product by their identifiers', 'Each tries to cancel the order and to change the price of the product', 'Each asks for the orders of shop B by naming shop B in the request', 'As the operator of A open the order and the product of B by their address'],
      expected: 'Every attempt answers « 404 Introuvable ou accès refusé » (never the data, never 200), for the three roles — except the operator’s price change, refused with the same 403 as on a product of its own shop (it has no right to change any product); naming shop B in the request is refused too. The order of B is unchanged. The operator’s screen shows « Introuvable — Cet élément n’existe pas ou appartient à un autre espace. ».',
      spec: 'docs/specs/02-actors-roles.md §1 (cross-workspace access returns 404 NOT_FOUND)',
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const tag = randomUUID().slice(0, 4);
      const productB = await mkProduct(request, shop.other, `Produit Voisin ${tag}`, 20, 7777);
      const orderB = await mkOrder(request, shop.other, productB.id, { name: `Client Voisin ${tag}` });
      const got = {} as Record<Role, Record<string, Answer>>;
      for (const role of ROLES) {
        const a = who(shop, role);
        got[role] = {
          'read the order': await hit(request, a, 'GET', `/orders/${orderB.id}`),
          'read the product': await hit(request, a, 'GET', `/products/${productB.id}`),
          'cancel the order': await hit(request, a, 'POST', `/orders/${orderB.id}/cancel`, { reason: 'other' }),
          'change the price': await hit(request, a, 'PATCH', `/products/${productB.id}`, { price: 1, version: 1 }),
          'find the order by its customer': await hit(request, a, 'GET', `/orders?q=${encodeURIComponent(`Client Voisin ${tag}`)}`),
          'ask for the orders of shop B (shop named in the request)': await hit(request, a, 'GET', '/orders?pageSize=25', undefined, { workspaceId: shop.other.workspaceId! }),
        };
        rec.seen(`${role} of shop A — ${Object.entries(got[role]).map(([w, r]) => `${w}: ${word(r)}${w.startsWith('find') ? ` (${r.data?.length ?? '?'} result)` : ''}`).join(' · ')}`);
      }
      const orderNow = await orderOf(request, shop.other, orderB.id);
      const productNow = (await hit(request, shop.other, 'GET', `/products/${productB.id}`)).data;
      rec.seen(`read by the owner of shop B afterwards: order ${orderNow.number} « ${orderNow.status} », product price ${productNow.price} DA`);

      const page = await userPage(browser, shop.operator);
      await page.goto(`/fr/orders/${orderB.id}`);
      await expect(page.getByText('Introuvable').first()).toBeVisible({ timeout: 45_000 });
      const orderScreen = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 220);
      await rec.shot(page, 'operator-foreign-order');
      await page.goto(`/fr/products/${productB.id}`);
      await expect(page.getByText('Introuvable').first()).toBeVisible({ timeout: 45_000 });
      const productScreen = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 220);
      await rec.shot(page, 'operator-foreign-product');
      rec.seen(`operator of A on the order of B: ${orderScreen}`);
      rec.seen(`operator of A on the product of B: ${productScreen}`);

      for (const role of ROLES) {
        for (const what of ['read the order', 'read the product', 'cancel the order']) expect(`${got[role][what]!.status} ${got[role][what]!.code}`, `${role}: ${what}`).toBe('404 NOT_FOUND');
        // changing a product is not a right of the operator in its own shop either (ROL-008: 403): that refusal comes first and says nothing about shop B
        expect(`${got[role]['change the price']!.status} ${got[role]['change the price']!.code}`, `${role}: change the price`).toBe(role === 'operator' ? '403 FORBIDDEN' : '404 NOT_FOUND');
        expect(got[role]['find the order by its customer']!.data?.length ?? 0, `${role}: search`).toBe(0);
        const named = got[role]['ask for the orders of shop B (shop named in the request)']!;
        expect([403, 404], `${role}: shop B named in the request → ${word(named)}`).toContain(named.status);
      }
      expect(orderNow.status).toBe('new');
      expect(productNow.price).toBe(7777);
      expect(orderScreen).toContain('Introuvable');
      expect(orderScreen).not.toContain(`Client Voisin ${tag}`);
      expect(productScreen).not.toContain(`Produit Voisin ${tag}`);
    },
  );

  // =================================================================================================================
  // Known client point — rows 61 / 69: « one page = one agent » and what an agent sells on its pages
  // =================================================================================================================
  wfCase(
    {
      id: 'ROL-027', area: 'roles', kind: 'bug', point: 'rows 61 / 69 · PV-02 §6 (00-known-points §1.10)', title: 'AI agent screen: « one page = one agent » AND « the agent’s categories are what it sells on its pages »',
      factors: { role: 'owner', workflow: 'AI agents and pages', agents: '2 active AI agents: « Parfums » (category Parfums, on page 1) and « Vêtements » (category Vêtements, on page 2); 1 draft agent for the creation steps', page: 'the fake Facebook page 1 asked for both agents' },
      steps: ['Create two categories and two AI agents, one per category', 'Give Facebook page 1 to the agent « Parfums », page 2 to the agent « Vêtements », activate both', 'Try to give page 1 to the agent « Vêtements » too (API)', 'Open the configuration of the agent « Vêtements », read the tab « Pages » and click « Déplacer ici »', 'Read every sentence of the agent screens (the four tabs of the configuration, the creation steps « Connaissances » and « Pages ») about pages and categories'],
      expected: 'The API refuses the second agent (AGENT_PAGE_ALREADY_ASSIGNED) and the screen says that a page has only one agent. The agent screens ALSO explain the link between pages and categories: the categories and products of the agent are what it sells on its pages; to sell several categories on one page, give them all to the agent of that page.',
      spec: '00-known-points.md §1.10 (rows 61 / 69, PV-02 §6); 03-functional-modules.md AGT-05',
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(420_000);
      const tag = randomUUID().slice(0, 4);
      const [page1, page2] = shop.pages.filter((c) => c.platform === 'facebook') as [(typeof shop.pages)[number], (typeof shop.pages)[number]];
      const mk = async (path: string, body: Record<string, unknown>) => { const r = await hit(request, shop.owner, 'POST', path, body); expect(r.status, `${path}: ${word(r)} ${r.message ?? ''}`).toBeLessThan(300); return r.data as { id: string; name: string; version: number }; };
      const catA = await mk('/categories', { name: `Parfums ${tag}` });
      const catB = await mk('/categories', { name: `Vêtements ${tag}` });
      const agentA = await mk('/agents', { presetKey: 'vendeur-pro', name: `Agent Parfums ${tag}` });
      const agentB = await mk('/agents', { presetKey: 'vendeur-pro', name: `Agent Vêtements ${tag}` });
      const scope = async (agentId: string, categoryId: string) => hit(request, shop.owner, 'PATCH', `/agents/${agentId}`, { wizard: { catalogScope: 'categories', scopeCategoryIds: [categoryId] }, version: (await hit(request, shop.owner, 'GET', `/agents/${agentId}`)).data.version });
      const scoped = [await scope(agentA.id, catA.id), await scope(agentB.id, catB.id)];
      const draft = await mk('/agents', { presetKey: 'vendeur-pro', name: `Agent brouillon ${tag}` }); // a draft, to read the creation steps
      for (const c of [page1, page2]) await hit(request, shop.owner, 'PUT', `/channels/${c.id}/agent`, { agentId: null }); // both pages start with no agent
      const first = await hit(request, shop.owner, 'PUT', `/channels/${page1.id}/agent`, { agentId: agentA.id, move: false });
      const other = await hit(request, shop.owner, 'PUT', `/channels/${page2.id}/agent`, { agentId: agentB.id, move: false });
      // an agent has its own screen (« Configuration ») once it is active; a draft only has the creation steps
      const active = [await hit(request, shop.owner, 'POST', `/agents/${agentA.id}/activate`, {}), await hit(request, shop.owner, 'POST', `/agents/${agentB.id}/activate`, {})];
      const second = await hit(request, shop.owner, 'PUT', `/channels/${page1.id}/agent`, { agentId: agentB.id, move: false });
      const byForm = await hit(request, shop.owner, 'PATCH', `/agents/${agentB.id}`, { channelIds: [page1.id], version: (await hit(request, shop.owner, 'GET', `/agents/${agentB.id}`)).data.version });
      rec.seen(`categories given to the agents: ${scoped.map(word).join(' · ')}; page « ${page1.name} » → agent Parfums: ${word(first)}; page « ${page2.name} » → agent Vêtements: ${word(other)}; both agents activated: ${active.map((r) => `${word(r)}${r.message ? ` « ${r.message} »` : ''}`).join(' · ')}`);
      rec.seen(`same page → agent Vêtements (from the page): ${word(second)} « ${second.message} »; (from the agent form): ${word(byForm)} « ${byForm.message} »`);

      const page = await userPage(browser, shop.owner);
      const texts: Record<string, string> = {};
      let catalog = '';
      let optionText = '';
      let onePage: { where: string; s: string }[] = [];
      let link: { where: string; s: string }[] = [];
      try {
      for (const r of active) expect(r.status, `fixture, activation of the agents: ${word(r)} ${r.message ?? ''}`).toBeLessThan(300);
      // the configuration has four tabs (Identité, Connaissances, Comportement, Pages): every one is read
      for (const tab of ['identity', 'knowledge', 'behaviour']) {
        await openScreen(page, `/fr/agents/${agentB.id}/configuration?section=${tab}`, async () => expect(page.locator(`[data-section-tab="${tab}"][aria-current="true"]`)).toBeVisible({ timeout: 30_000 }));
        await page.waitForTimeout(1200);
        texts[`configuration, tab ${tab}`] = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
        if (tab === 'knowledge') {
          catalog = (await page.locator('[data-section="catalog"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
          await rec.shot(page, 'agent-knowledge-tab', { fullPage: true });
        }
      }
      await openScreen(page, `/fr/agents/${agentB.id}/configuration?section=channels`, async () => expect(page.locator('[data-section="channels"]')).toBeVisible({ timeout: 30_000 }));
      const option = page.locator(`[data-testid="channel-option"][data-channel="${page1.id}"]`);
      await expect(option).toBeVisible({ timeout: 30_000 });
      const pagesSection = (await page.locator('[data-section="channels"]').innerText()).replace(/\s+/g, ' ');
      optionText = (await option.innerText()).replace(/\s+/g, ' ');
      texts['configuration, tab channels'] = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      await option.scrollIntoViewIfNeeded();
      await rec.shot(page, 'agent-pages-section', { fullPage: true });
      let moveDialog = '(no « Déplacer ici » button)';
      if (await option.getByTestId('channel-move').count()) {
        await option.getByTestId('channel-move').click();
        const d = page.getByRole('dialog');
        await expect(d).toBeVisible({ timeout: 15_000 });
        moveDialog = (await d.innerText()).replace(/\s+/g, ' ').trim();
        await rec.shot(page, 'agent-move-dialog');
        await page.keyboard.press('Escape');
      }
      rec.seen(`screen, agent « Vêtements » › Pages: ${pagesSection.slice(0, 420)}`);
      rec.seen(`screen, the row of the page: ${optionText}; dialog after « Déplacer ici »: ${moveDialog.slice(0, 420)}`);
      rec.seen(`screen, agent « Vêtements » › Connaissances › Catalogue: ${catalog.slice(0, 520) || '(section not found)'}`);
      for (const step of ['knowledge', 'channels']) {
        await page.goto(`/fr/agents/new/${step}?draft=${draft.id}`);
        await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
        await page.waitForTimeout(2000);
        texts[`creation step ${step}`] = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ');
        await rec.shot(page, `wizard-${step}`, { fullPage: true });
      }
      const sentences = Object.entries(texts).flatMap(([where, t]) => t.split(/(?<=[.!?:])\s+/).map((s) => ({ where, s: s.trim() })));
      onePage = sentences.filter((x) => /une page ne peut avoir qu[’']un seul agent/i.test(x.s));
      link = sentences.filter((x) => /\bpages?\b/i.test(x.s) && /catégor/i.test(x.s));
      rec.seen(`sentences « one page = one agent » found: ${onePage.length ? [...new Set(onePage.map((x) => `[${x.where}] ${x.s}`))].join(' ‖ ').slice(0, 500) : 'NONE'}`);
      rec.seen(`sentences that speak of pages AND categories on the agent screens: ${link.length ? [...new Set(link.map((x) => `[${x.where}] ${x.s}`))].join(' ‖ ').slice(0, 600) : 'NONE'}`);

      } finally {
        // leave the shop as it was, whatever the verdict
        await hit(request, shop.owner, 'PUT', `/channels/${page1.id}/agent`, { agentId: null });
        for (const c of [page1, page2]) await hit(request, shop.owner, 'PUT', `/channels/${c.id}/agent`, { agentId: null });
        for (const a of [agentA, agentB, draft]) {
          const gone = await hit(request, shop.owner, 'DELETE', `/agents/${a.id}`);
          if (gone.status >= 300) rec.note(`clean-up: the agent « ${a.name} » could not be deleted (${word(gone)} ${gone.message ?? ''}); it stays in the shop of the test.`);
        }
        for (const c of [catA, catB]) await hit(request, shop.owner, 'DELETE', `/categories/${c.id}`);
      }

      expect(first.status).toBeLessThan(300);
      expect(second.code).toBe('AGENT_PAGE_ALREADY_ASSIGNED');
      expect(byForm.code).toBe('AGENT_PAGE_ALREADY_ASSIGNED');
      expect(onePage.length, 'the screen says « Une page ne peut avoir qu\'un seul agent »').toBeGreaterThan(0);
      expect(optionText.toLowerCase(), 'the row of the page names the agent that holds it').toContain(`agent parfums ${tag}`);
      expect(link.length, 'a sentence of the agent screens explains that the agent’s categories / products are what it sells on its pages').toBeGreaterThan(0);
    },
  );
});
