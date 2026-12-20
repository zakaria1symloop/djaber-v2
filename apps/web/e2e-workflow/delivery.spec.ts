// Workflow test — area « delivery » (Part B4 of the campaign of 20/12/2026) + the known client points of the area:
//   · row 110 (00-known-points §2): confirming with the automatic send OFF / ON, home and office — DLV-001 … DLV-004
//   · row 110, open question (§4.1): order status and delivery status at each moment — DLV-005 (+ DLV-006)
//   · « EcoTrack accounts » (§2): two EcoTrack accounts side by side — DLV-007
//   (the new requests PV-03 D6 … D10 are NOT tested here — owner's decision of 20/12: only what exists today; ids DLV-008 … DLV-011 stay unused)
// Factors combined: courier (ZR Express / EcoTrack / Yalidine, all FAKE) × delivery (home / office) × event × what follows
// on the order × documents × public tracking page × fee grid.
// What the fake courier cannot do is said in the cases: it never reports « picked up / in transit / out for delivery »
// (those three are written in the local database by `courierReports`), and it cannot fail at SEND time (DLV-020, DLV-021).
// Every case creates its own orders and can be run alone (-g "DLV-0xx"). NOT `mode: 'serial'`: a case that stays KO must
// not skip the cases after it; the file still runs in order (one worker) and the shops are created once per run
// (support/delivery.ts keeps them when Playwright restarts the worker).
import { test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { API, type Account } from '../e2e/support/m1';
import { apiCall, communeOf } from '../e2e/support/m5-orders';
import { expect, mainText, until, userPage, wfCase } from './support/kit';
import {
  block, cashOf, confirm, courierReports, customerConversation, deliveryListRow, flat, historyOf, historyText, label, listCouriers, mark, movementsOf, newOrder, openOrder,
  openTracking, orderOf, ordersListRow, parcelAction, parcelOf, pdfPages, pdfText, product, quote, row, send, sentToCustomer, setDefaultCourier, stockOf, tryOrder,
  trySend, waitJob, waitParcel, world, type Courier, type Order, type Parcel, type World,
} from './support/delivery';

const S15 = 'docs/specs/04-business-rules.md §1.5 (delivery status)';
const st = (o: Order) => `commande ${o.number}: statut=${o.status} · livraison=${o.deliveryStatus} · paiement=${o.paymentStatus} · payé=${o.amountPaid}/${o.total}`;
const pt = (p: Parcel) => `colis: ${p.status}${p.trackingNumber ? ` ${p.trackingNumber}` : ''} chez ${p.courierAccount?.displayName ?? p.provider}`;
const err = (r: { status: number; error?: unknown }) => {
  const e = r.error as { code?: string; message?: string; fields?: Record<string, string> } | undefined;
  return e ? `${r.status} ${e.code} « ${e.message ?? ''} »${e.fields ? ` ${JSON.stringify(e.fields)}` : ''}` : String(r.status);
};
/** The logged-in page of an account (kit), with a bounded wait: an element that is not there fails in 25 s, not at the end of the case. */
const ui = async (browser: Browser, account: Account): Promise<Page> => {
  const page = await userPage(browser, account);
  page.setDefaultTimeout(25_000);
  return page;
};
const autoSend = (request: APIRequestContext, a: Account, on: boolean) => apiCall<{ autoSendToCourier: boolean }>(request, a, 'PATCH', '/workspace', { autoSendToCourier: on });

test.describe('Delivery', () => {
  let w: World;
  let a: Account;
  test.beforeAll(async ({ request }) => {
    test.setTimeout(600_000);
    w = await world(request);
    a = w.a;
  });

  // =================================================================================================================
  // Known client points
  // =================================================================================================================
  for (const c of [
    { id: 'DLV-001', auto: false, office: false },
    { id: 'DLV-002', auto: false, office: true },
    { id: 'DLV-003', auto: true, office: false },
    { id: 'DLV-004', auto: true, office: true },
  ]) {
    wfCase(
      {
        id: c.id, area: 'delivery', kind: 'works', point: 'row 110',
        title: `Confirming an order, automatic send ${c.auto ? 'ON' : 'OFF'}, ${c.office ? 'office' : 'home'} delivery`,
        factors: { courier: 'ZR Express (default, fake)', delivery: c.office ? 'office' : 'home', autoSend: c.auto ? 'on' : 'off', event: 'order confirmed' },
        steps: [`Set « Envoi automatique au transporteur » ${c.auto ? 'ON' : 'OFF'}`, `Create a « Nouvelle » order, ${c.office ? 'office' : 'home'} delivery`, 'Confirm it', 'Open the order page'],
        expected: c.auto
          ? 'Confirming creates the parcel at the default courier (ZR Express) with a tracking number; the order becomes « Expédiée ».'
          : 'The order stays « Confirmée » and « Non envoyée »: no parcel is created.',
        spec: `00-known-points.md §2 (row 110); ${S15}`,
      },
      async ({ browser, request, rec }) => {
        const set = await autoSend(request, a, c.auto);
        rec.seen(`envoi automatique ${c.auto ? 'ON' : 'OFF'} → ${err(set)}`);
        let o: Order;
        try {
          const created = await newOrder(request, a, { productId: w.product.id, status: 'new', office: c.office, name: c.office ? 'Auto Bureau' : 'Auto Domicile' });
          await confirm(request, a, created.id);
          o = await until(() => orderOf(request, a, created.id), (x) => (c.auto ? x.status === 'shipped' && !!x.shipments[0]?.trackingNumber : x.status !== 'confirmed'), { timeoutMs: c.auto ? 30_000 : 5_000 });
        } finally {
          await autoSend(request, a, false);
        }
        const p = o.shipments[0];
        rec.seen(`${st(o)} · ${p ? pt(p) : 'aucun colis'}`);
        rec.seen(`historique: ${historyOf(o).join(' | ')}`);
        const page = await ui(browser, a);
        const view = await openOrder(page, o.id);
        rec.seen(`page commande: « ${view.head} » · bloc livraison « ${view.delivery.slice(0, 200)} »`);
        await rec.shot(page, 'order-page');
        if (c.auto) {
          expect(o.status).toBe('shipped');
          expect(p?.courierAccount?.id).toBe(w.zr.id);
          expect(p?.trackingNumber).toMatch(/^ZR-/);
          expect(view.head).toContain('EXPÉDIÉE');
          expect(view.delivery).toContain(p!.trackingNumber!);
        } else {
          expect(o.status).toBe('confirmed');
          expect(o.deliveryStatus).toBe('not_sent');
          expect(o.shipments).toHaveLength(0);
          expect(view.head).toContain('CONFIRMÉE');
          expect(view.delivery).toContain('Aucun colis créé');
        }
      },
    );
  }

  wfCase(
    {
      id: 'DLV-005', area: 'delivery', kind: 'question', point: 'row 110 · 4.1',
      title: 'Order status and delivery status at each moment, from confirmed to delivered',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home', event: 'confirmed → pending → sent → picked up → in transit → out for delivery → delivered' },
      steps: [
        'Create a confirmed order and note its statuses', 'Send it to the courier and note the answer (pending), then the created parcel (sent)',
        'Picked up, in transit, out for delivery: the fake courier never reports them — each is written directly in the local database (parcel status, event line, delivery status of the order)',
        'Mark the parcel delivered', 'At each moment open the order page, the orders list and « Livraison & suivi » and note the texts',
      ],
      expected: 'Record only: the order status, the delivery status and the texts of the order page and of the lists at each moment.',
      spec: `00-known-points.md §4.1; ${S15}`,
    },
    async ({ browser, request, rec }) => {
      const page = await ui(browser, a);
      const created = await newOrder(request, a, { productId: w.product.id, name: 'Moments Livraison' });
      const moment = async (name: string, shot: string) => {
        const o = await orderOf(request, a, created.id);
        const p = o.shipments[0];
        const view = await openOrder(page, o.id);
        await rec.shot(page, shot);
        const list = await ordersListRow(page, o.id);
        const dlv = await deliveryListRow(page, o.id);
        rec.seen(`[${name}] statut=${o.status} · livraison=${o.deliveryStatus} · colis=${p?.status ?? '—'} || page commande: « ${view.head} » / « ${view.delivery.slice(0, 60)} » || liste commandes: « ${list.slice(0, 160)} » || Livraison & suivi: « ${dlv.slice(0, 160)} »`);
      };
      await moment('confirmée', 'confirmed');
      const r = await trySend(request, a, created.id, w.noest.id);
      const now = await orderOf(request, a, created.id);
      rec.seen(`[à l'instant de l'envoi] réponse ${r.status} colis=${r.data?.status} · commande statut=${now.status} · livraison=${now.deliveryStatus} (état de moins d'une seconde: les écrans ne sont pas relevés)`);
      const p = await waitParcel(request, a, r.data.id);
      await moment('créée chez le transporteur', 'sent');
      for (const [status, name] of [['picked_up', 'ramassée'], ['in_transit', 'en transit'], ['out_for_delivery', 'en livraison']] as const) {
        await courierReports(p.id, status);
        await moment(`${name} (écrit en base)`, status.replace(/_/g, '-'));
      }
      await mark(request, a, p.id, 'mark-delivered');
      await moment('livrée', 'delivered');
      rec.seen(`historique: ${historyOf(await orderOf(request, a, created.id)).join(' | ')}`);
    },
  );

  wfCase(
    {
      id: 'DLV-006', area: 'delivery', kind: 'question', point: 'row 110',
      title: 'Automatic send ON: an order created directly as « Confirmée »',
      factors: { courier: 'ZR Express (default, fake)', delivery: 'home', autoSend: 'on', event: 'order created already confirmed (no « Nouvelle » step)' },
      steps: ['Set the automatic send ON', 'Create an order directly with the status « Confirmée »', 'Wait a few seconds and open the order page', 'Open Transporteurs and read the sentence under the switch'],
      expected: 'Record only: is the order sent to the default courier, as an order confirmed from « Nouvelle » is? The switch says « une commande confirmée est envoyée au transporteur par défaut ».',
      spec: `00-known-points.md §2 (row 110); ${S15} — no written rule for an order created confirmed`,
    },
    async ({ browser, request, rec }) => {
      await autoSend(request, a, true);
      const page = await ui(browser, a);
      let o: Order;
      try {
        const created = await newOrder(request, a, { productId: w.product.id, status: 'confirmed', name: 'Auto Directe' });
        o = await until(() => orderOf(request, a, created.id), (x) => x.status === 'shipped', { timeoutMs: 8_000 });
        await page.goto('/fr/delivery/couriers');
        await expect(page.getByTestId('auto-send')).toBeVisible({ timeout: 60_000 });
        const on = await page.getByTestId('auto-send').evaluate((el) => el.getAttribute('aria-checked') ?? el.querySelector('[aria-checked]')?.getAttribute('aria-checked') ?? String((el as HTMLInputElement).checked ?? (el.querySelector('input') as HTMLInputElement | null)?.checked ?? 'illisible'));
        rec.seen(`écran Transporteurs: interrupteur « Envoi automatique » ${on === 'true' ? 'ON' : on === 'false' ? 'OFF' : on} · « ${flat((await mainText(page, 3000)).match(/Envoi automatique[^.]*\.?/)?.[0] ?? '', 200)} »`);
        await rec.shot(page, 'auto-send-switch');
      } finally {
        await autoSend(request, a, false);
      }
      rec.seen(`8 s après la création: ${st(o)} · ${o.shipments[0] ? pt(o.shipments[0]) : 'aucun colis'}`);
      const view = await openOrder(page, o.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 120)} »`);
      await rec.shot(page, 'order-page');
    },
  );

  wfCase(
    {
      id: 'DLV-007', area: 'delivery', kind: 'works', point: 'EcoTrack accounts',
      title: 'Two EcoTrack accounts side by side: each is tested, can be the default and sends; the lists show the name typed by the merchant',
      factors: { courier: 'EcoTrack × 2 (« Noest Express » on noest.ecotrack.dz, « Anderson Delivery » on anderson.ecotrack.dz, fake)', delivery: 'home', event: 'connection test, set default, send one order with each' },
      steps: ['Open Transporteurs: both EcoTrack accounts are listed', 'Test the connection of each', 'Make each one the default in turn (then give the default back to ZR Express)', 'Send one confirmed order with each account', 'Open « Livraison & suivi »'],
      expected: 'Both accounts coexist with their own address and name; each connection test succeeds; each can be the default; each creates its parcel; the lists show « Noest Express » and « Anderson Delivery ».',
      spec: '00-known-points.md §2 (EcoTrack accounts); docs/specs/03-functional-modules.md DLV-03',
    },
    async ({ browser, request, rec }) => {
      const tests: boolean[] = [];
      const defaults: boolean[] = [];
      try {
        for (const c of [w.noest, w.anderson]) {
          const t = await apiCall<{ ok: boolean; error: string | null }>(request, a, 'POST', `/delivery/couriers/${c.id}/test`, {});
          const d = await setDefaultCourier(request, a, c.id);
          const list = await listCouriers(request, a);
          tests.push(t.data?.ok === true);
          defaults.push(list.filter((x) => x.isDefault).map((x) => x.id).join() === c.id);
          rec.seen(`${c.displayName}: test ${t.data?.ok ? 'OK' : `refusé (${t.data?.error})`} · défaut → ${err(d)} · par défaut maintenant: ${list.filter((x) => x.isDefault).map((x) => x.displayName).join(', ')}`);
        }
      } finally {
        await setDefaultCourier(request, a, w.zr.id);
      }
      const parcels: Parcel[] = [];
      const ids: string[] = [];
      for (const c of [w.noest, w.anderson]) {
        const o = await newOrder(request, a, { productId: w.product.id, name: `Eco ${c.displayName.split(' ')[0]}` });
        parcels.push(await send(request, a, o.id, c.id));
        ids.push(o.id);
      }
      rec.seen(parcels.map(pt).join(' | '));
      const page = await ui(browser, a);
      await page.goto('/fr/delivery/couriers');
      const cards = page.locator('[data-testid="courier-card"][data-courier="ecotrack"]');
      await expect(cards.first()).toBeVisible({ timeout: 60_000 });
      const cardTexts = (await cards.allInnerTexts()).map((t) => flat(t, 170));
      rec.seen(`écran Transporteurs: ${cardTexts.map((t) => `« ${t} »`).join(' | ')}`);
      await rec.shot(page, 'couriers', { fullPage: true });
      const rows = [await deliveryListRow(page, ids[0]!), await deliveryListRow(page, ids[1]!)];
      rec.seen(`Livraison & suivi: ${rows.map((t) => `« ${t.slice(0, 120)} »`).join(' | ')}`);
      await page.goto(`/fr/delivery?tab=all&ids=${ids.join(',')}`);
      await expect(row(page, ids[1]!)).toBeVisible();
      await rec.shot(page, 'delivery-list');
      expect(tests).toEqual([true, true]);
      expect(defaults).toEqual([true, true]);
      expect(parcels.map((p) => p.status)).toEqual(['sent', 'sent']);
      expect(cardTexts.join(' ')).toContain('https://noest.ecotrack.dz');
      expect(cardTexts.join(' ')).toContain('https://anderson.ecotrack.dz');
      expect(rows[0]).toContain('Noest Express');
      expect(rows[1]).toContain('Anderson Delivery');
    },
  );

  // =================================================================================================================
  // Sending
  // =================================================================================================================
  const SEND = [
    { id: 'DLV-012', courier: 'zr', office: false },
    { id: 'DLV-013', courier: 'zr', office: true },
    { id: 'DLV-014', courier: 'noest', office: false },
    { id: 'DLV-015', courier: 'noest', office: true },
    { id: 'DLV-016', courier: 'yal', office: false },
    { id: 'DLV-017', courier: 'yal', office: true },
  ] as const;
  const NAMES = { zr: 'ZR Express', noest: 'EcoTrack « Noest Express »', yal: 'Yalidine' } as const;
  for (const c of SEND) {
    wfCase(
      {
        id: c.id, area: 'delivery', kind: 'workflow', title: `Send one order: ${NAMES[c.courier]}, ${c.office ? 'office' : 'home'} delivery`,
        factors: { courier: `${NAMES[c.courier]} (fake)`, delivery: c.office ? (c.courier === 'zr' ? 'office (this ZR account has no office list)' : 'office (an office of the courier chosen on the order)') : 'home', event: 'send one', follows: 'order status, fee, history, lists, public tracking page' },
        steps: [`Create a confirmed order to Alger, ${c.office ? 'office' : 'home'} delivery`, `Send it with ${NAMES[c.courier]}`, 'Open the order page, « Livraison & suivi » and the public tracking page'],
        expected: `The parcel is created at the courier with a tracking number; the order becomes « Expédiée » and its delivery « Créée »; the customer fee stays the grid price (${c.office ? '250 DA office' : '400 DA home'}); the history keeps the send; the list shows ${c.office ? '« Bureau »' : '« Domicile »'} and the courier; the public page shows « Créée » and the courier name.`,
        spec: `${S15}; docs/specs/03-functional-modules.md DLV-03, DLV-08; 13-acceptance-tests.md AT-DLV-01`,
      },
      async ({ browser, request, rec }) => {
        const courier: Courier = w[c.courier];
        const officeId = c.office && c.courier !== 'zr' ? (c.courier === 'yal' ? w.yalOffice.id : w.ecoOffice.id) : undefined;
        const created = await newOrder(request, a, { productId: w.product.id, office: c.office, officeId, name: `Envoi ${c.courier} ${c.office ? 'Bureau' : 'Domicile'}`.replace(/\b\w/, (x) => x.toUpperCase()) });
        const r = await trySend(request, a, created.id, courier.id);
        rec.seen(`envoi → ${err(r)}`);
        expect(r.status, err(r)).toBeLessThan(300);
        const p = await waitParcel(request, a, r.data.id);
        const o = await orderOf(request, a, created.id);
        rec.seen(`${st(o)} · ${pt(p)} · frais client ${o.deliveryFee} (${o.feeExplanation}) · coût transporteur ${o.courierCost}${c.office ? ` · bureau: ${o.address.stopdeskName ?? 'aucun choisi'}` : ''}`);
        rec.seen(`historique: ${historyOf(o).join(' | ')}`);
        const page = await ui(browser, a);
        const view = await openOrder(page, o.id);
        rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 150)} »`);
        await rec.shot(page, 'order-page');
        const dlv = await deliveryListRow(page, o.id);
        rec.seen(`Livraison & suivi: « ${dlv.slice(0, 150)} »`);
        const pub = await openTracking(page, p);
        rec.seen(`page de suivi publique: « ${pub.slice(0, 200)} »`);
        await rec.shot(page, 'tracking-page');
        expect(p.status).toBe('sent');
        expect(p.trackingNumber).toMatch(c.courier === 'zr' ? /^ZR-/ : c.courier === 'yal' ? /^YAL-/ : /^ECO-/);
        expect(`${o.status}/${o.deliveryStatus}`).toBe('shipped/sent');
        expect(o.deliveryFee).toBe(c.office ? 250 : 400);
        expect(historyOf(o).join(' | ')).toContain('status: confirmed → shipped');
        expect(view.head).toContain('EXPÉDIÉE');
        expect(view.delivery).toContain(`${courier.displayName} · ${p.trackingNumber}`);
        expect(dlv).toContain(c.office ? 'BUREAU' : 'DOMICILE');
        expect(dlv).toContain(courier.displayName);
        expect(pub.toLowerCase()).toContain(courier.displayName.toLowerCase());
        expect(pub).toContain('Votre colis est enregistré chez le transporteur.');
      },
    );
  }

  wfCase(
    {
      id: 'DLV-018', area: 'delivery', kind: 'workflow', title: 'Send refused by the state of the order: « Nouvelle », « Livrée », « Annulée », « Retournée »',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home', event: 'send one — refused', follows: 'order unchanged, no new parcel' },
      steps: ['Prepare four orders: one « Nouvelle », one delivered, one cancelled with its parcel, one returned', 'Try to send each to a courier', 'Open each order page and read the send button'],
      expected: 'Each send is refused with its own reason (not confirmed yet; already delivered; cancelled; returned); nothing is created at the courier and the order does not change. The page of the « Nouvelle » order says « Confirmez la commande avant l\'envoi. ».',
      spec: `${S15}; 13-acceptance-tests.md AT-DLV-01; 11-error-catalogue.md (DELIVERY_ORDER_*)`,
    },
    async ({ browser, request, rec }) => {
      const make = async (name: string) => newOrder(request, a, { productId: w.product.id, name });
      const fresh = await newOrder(request, a, { productId: w.product.id, status: 'new', name: 'Refus Nouvelle' });
      const delivered = await make('Refus Livree');
      await mark(request, a, (await send(request, a, delivered.id, w.noest.id)).id, 'mark-delivered');
      const cancelled = await make('Refus Annulee');
      const cp = await send(request, a, cancelled.id, w.noest.id);
      expect((await parcelAction(request, a, cp.id, 'cancel', { then: 'cancelled', reason: 'changed_mind' })).status).toBeLessThan(300);
      await until(() => orderOf(request, a, cancelled.id), (x) => x.status === 'cancelled');
      const returned = await make('Refus Retournee');
      await mark(request, a, (await send(request, a, returned.id, w.noest.id)).id, 'mark-returned', { restoreStock: true });
      const page = await ui(browser, a);
      const got: string[] = [];
      for (const [name, id, code] of [['Nouvelle', fresh.id, 'DELIVERY_ORDER_NOT_CONFIRMED'], ['Livrée', delivered.id, 'DELIVERY_ORDER_DELIVERED'], ['Annulée', cancelled.id, 'DELIVERY_ORDER_CANCELLED'], ['Retournée', returned.id, 'DELIVERY_ORDER_RETURNED']] as const) {
        const before = await orderOf(request, a, id);
        const r = await trySend(request, a, id, w.anderson.id);
        const after = await orderOf(request, a, id);
        await openOrder(page, id);
        const btn = page.getByTestId('send-to-courier');
        const button = (await btn.count()) === 0 ? 'bouton absent' : (await btn.isEnabled()) ? 'bouton ACTIF' : 'bouton grisé';
        const why = page.getByTestId('send-reason');
        const reason = (await why.count()) ? flat(await why.first().innerText(), 120) : '';
        rec.seen(`[${name}] envoi → ${err(r)} · commande ${before.status}→${after.status}, colis ${before.shipments.length}→${after.shipments.length} · page: « Envoyer au transporteur » ${button}${reason ? ` · « ${reason} »` : ''}`);
        await rec.shot(page, `order-${code.split('_').pop()!.toLowerCase()}`);
        got.push(`${(r.error as { code?: string } | undefined)?.code}|${after.status === before.status}|${after.shipments.length === before.shipments.length}|${button !== 'bouton ACTIF'}`);
        if (name === 'Nouvelle') expect(flat(await block(page).innerText(), 600)).toContain('Confirmez la commande avant l\'envoi.');
      }
      expect(got).toEqual(['DELIVERY_ORDER_NOT_CONFIRMED|true|true|true', 'DELIVERY_ORDER_DELIVERED|true|true|true', 'DELIVERY_ORDER_CANCELLED|true|true|true', 'DELIVERY_ORDER_RETURNED|true|true|true']);
    },
  );

  wfCase(
    {
      id: 'DLV-019', area: 'delivery', kind: 'workflow', title: 'Send refused by the courier: unknown commune — then corrected and sent again',
      factors: { courier: 'ZR Express (fake)', delivery: 'home, Sétif, commune typed by hand « Inconnue Ouest »', event: 'send one — refused: unknown commune; then fix and resend', follows: 'order status, history, order page' },
      steps: ['Create a confirmed order whose commune the courier does not know', 'Send it with ZR Express', 'Open the order page', 'Send again with a commune of the list'],
      expected: 'First send: no parcel is created, the order stays « Confirmée » and « Non envoyée », the page says « Colis non créé » with the reason (commune) and proposes to correct and resend. After the correction the parcel is created and the order becomes « Expédiée ».',
      spec: `${S15}; docs/specs/03-functional-modules.md UX-074; 13-acceptance-tests.md AT-DLV-02`,
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, wilayaId: 19, communeText: 'Inconnue Ouest', name: 'Commune Inconnue' });
      const p1 = await send(request, a, created.id, w.zr.id);
      const o1 = await orderOf(request, a, created.id);
      rec.seen(`1er envoi: colis ${p1.status}, n° de suivi ${p1.trackingNumber ?? 'aucun'}, erreur ${JSON.stringify(p1.error)} · ${st(o1)}`);
      const page = await ui(browser, a);
      const view1 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view1.head} » · « ${view1.delivery.slice(view1.delivery.indexOf('COD'), view1.delivery.indexOf('COD') + 330)} »`);
      await rec.shot(page, 'refused');
      const p2 = await send(request, a, created.id, w.zr.id, { communeId: await communeOf(request, 19), communeText: null });
      const o2 = await orderOf(request, a, created.id);
      rec.seen(`après correction: ${pt(p2)} · ${st(o2)} · historique: ${historyOf(o2).join(' | ')}`);
      const view2 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view2.head} » · « ${view2.delivery.slice(0, 90)} »`);
      await rec.shot(page, 'resent');
      expect(p1.status).toBe('failed');
      expect(p1.trackingNumber).toBeNull();
      expect(p1.error?.field).toBe('commune');
      expect(`${o1.status}/${o1.deliveryStatus}`).toBe('confirmed/not_sent');
      expect(view1.head).toContain('CONFIRMÉE');
      expect(view1.delivery).toContain('COLIS NON CRÉÉ');
      expect(view1.delivery).toContain('La commande reste confirmée, rien n\'a été créé chez le transporteur.');
      expect(view1.delivery).toContain('Corriger et renvoyer');
      expect(p2.status).toBe('sent');
      expect(`${o2.status}/${o2.deliveryStatus}`).toBe('shipped/sent');
      expect(view2.head).toContain('EXPÉDIÉE');
    },
  );

  for (const c of [
    { id: 'DLV-020', what: 'the courier is unavailable (HTTP 503)', expected: 'The order stays « Confirmée »; the send is kept and tried again later; the page says the courier does not answer (not that the keys are wrong).' },
    { id: 'DLV-021', what: 'the courier refuses the keys of the account', expected: 'No parcel is created, the order stays « Confirmée » and « Non envoyée »; the page says the keys are refused and sends to Transporteurs to correct them.' },
  ]) {
    wfCase(
      {
        id: c.id, area: 'delivery', kind: 'workflow', title: `Send refused: ${c.what}`,
        factors: { courier: 'any (fake)', delivery: 'home', event: `send one — refused: ${c.what}`, follows: 'order status, message on the order page' },
        steps: ['Create a confirmed order', `Send it while ${c.what}`, 'Open the order page'],
        expected: c.expected,
        spec: `${S15}; 13-acceptance-tests.md AT-DLV-02`,
      },
      async ({ rec }) => {
        rec.blocked(`The fake courier of this local installation cannot be put in this state at SEND time: its « unavailable » switch lives inside the worker process and no local address sets it, and keys containing « invalid » / « down » only change the answer of the CONNECTION TEST (covered by DLV-022). Needs a real sandbox account or a test hook in the worker.`);
      },
    );
  }

  wfCase(
    {
      id: 'DLV-022', area: 'delivery', kind: 'workflow', title: 'Connection test of a courier account: keys refused, courier unreachable',
      factors: { courier: 'EcoTrack (fake) — keys refused, then courier down', delivery: '—', event: 'connection test in « Ajouter un transporteur »', follows: 'message of the test; state of the account in the list' },
      steps: ['Open Transporteurs › Ajouter un transporteur › EcoTrack', 'Type an address and keys the courier refuses, press « Tester », close', 'Add a second EcoTrack account whose courier does not answer, press « Tester », close', 'Read the two accounts in the list (then delete them)'],
      expected: 'Refused keys: the test says the identifiers are refused, and the account (saved before the test) is marked as refused in the list. Courier down: the test says the courier does not answer — a different message, not « refused keys ».',
      spec: 'docs/specs/03-functional-modules.md DLV-03 (test connection); 13-acceptance-tests.md AT-DLV-01 (couriers: refused credentials, unreachable courier saved anyway); 11-error-catalogue.md (COURIER_CREDENTIALS_INVALID, COURIER_UNAVAILABLE)',
    },
    async ({ browser, request, rec }) => {
      const known = new Set((await listCouriers(request, a)).map((c) => c.id));
      const defaultNow = async () => (await listCouriers(request, a)).filter((c) => c.isDefault).map((c) => `${c.displayName}${known.has(c.id) ? '' : ' (le compte de test)'}`).join(', ') || 'aucun';
      rec.seen(`transporteur par défaut avant: ${await defaultNow()}`);
      const page = await ui(browser, a);
      const states: (string | null)[] = [];
      const texts: string[] = [];
      let cards: string[] = [];
      try {
        for (const [name, host, token] of [['clés refusées', 'https://refus-wf.ecotrack.dz', 'invalid-keys-wf'], ['transporteur injoignable', 'https://panne-wf.ecotrack.dz', 'down-courier-wf']] as const) {
          await page.goto('/fr/delivery/couriers');
          await page.getByTestId('add-courier').click();
          const dlg = page.getByTestId('courier-dialog');
          await expect(dlg).toBeVisible();
          await dlg.getByRole('radio', { name: 'EcoTrack' }).click();
          await dlg.locator('#cr-baseUrl').fill(host);
          await dlg.locator('#cr-token').fill(token);
          const asDefault = dlg.getByRole('switch', { name: /par défaut/i }).or(dlg.getByRole('checkbox', { name: /par défaut/i }));
          const ticked = (await asDefault.count()) ? await asDefault.first().isChecked() : null;
          await page.getByTestId('courier-dialog-test').click();
          const res = dlg.getByTestId('courier-test');
          await expect(res).toHaveAttribute('data-state', /rejected|unreachable|ok/, { timeout: 30_000 });
          states.push(await res.getAttribute('data-state'));
          texts.push(flat(await res.innerText(), 200));
          rec.seen(`[${name}] « Transporteur par défaut » dans le dialogue: ${ticked === null ? 'illisible' : ticked ? 'coché' : 'non coché'} · test → état « ${states.at(-1)} » · « ${texts.at(-1)} » · transporteur par défaut après: ${await defaultNow()}`);
          await rec.shot(page, name === 'clés refusées' ? 'test-rejected' : 'test-unreachable');
          await page.getByRole('button', { name: 'Annuler' }).click();
        }
        await page.goto('/fr/delivery/couriers');
        const all = page.locator('[data-testid="courier-card"][data-courier="ecotrack"]');
        await expect(all.nth(3)).toBeVisible({ timeout: 30_000 });
        cards = (await all.allInnerTexts()).map((t) => flat(t, 200)).filter((t) => /refus-wf|panne-wf/.test(t));
        rec.seen(`liste des transporteurs: ${cards.map((t) => `« ${t} »`).join(' | ')}`);
        await rec.shot(page, 'couriers-list', { fullPage: true });
      } finally {
        for (const c of await listCouriers(request, a)) if (!known.has(c.id)) rec.note(`compte d'essai supprimé: ${c.displayName} → ${(await apiCall(request, a, 'DELETE', `/delivery/couriers/${c.id}`)).status}`);
        await setDefaultCourier(request, a, w.zr.id);
      }
      expect(states).toEqual(['rejected', 'unreachable']);
      expect(texts[0]).toMatch(/refusés/i);
      expect(texts[1]).not.toBe(texts[0]);
      expect(cards.find((t) => t.includes('refus-wf')) ?? 'absent').toMatch(/identifiants refusés/i);
    },
  );

  wfCase(
    {
      id: 'DLV-023', area: 'delivery', kind: 'workflow', title: 'Send in bulk: two good orders, one « Nouvelle », one unknown commune, one already sent',
      factors: { courier: 'EcoTrack « Anderson Delivery » (fake)', delivery: 'home', event: 'send in bulk (5 orders)', follows: 'result per order, order statuses, « Livraison & suivi »' },
      steps: ['Prepare 5 orders: 2 confirmed, 1 « Nouvelle », 1 confirmed with an unknown commune, 1 already sent with ZR Express', 'Send the 5 in one go with « Anderson Delivery »', 'Read the result, then open « Livraison & suivi » on these orders'],
      expected: 'Two parcels are created (orders « Expédiée »). The three others are refused, each with its own reason (not confirmed; commune unknown at the courier; already sent) and do not change: the bulk never stops at the first refusal.',
      spec: `${S15}; docs/specs/03-functional-modules.md DLV-03 (bulk); 13-acceptance-tests.md AT-DLV-03`,
    },
    async ({ browser, request, rec }) => {
      const good = [await newOrder(request, a, { productId: w.product.id, name: 'Lot Un' }), await newOrder(request, a, { productId: w.product.id, name: 'Lot Deux' })];
      const fresh = await newOrder(request, a, { productId: w.product.id, status: 'new', name: 'Lot Nouvelle' });
      const unknown = await newOrder(request, a, { productId: w.product.id, wilayaId: 19, communeText: 'Inconnue Est', name: 'Lot Commune' });
      const sent = await newOrder(request, a, { productId: w.product.id, name: 'Lot Deja' });
      await send(request, a, sent.id, w.zr.id);
      const ids = [...good.map((o) => o.id), fresh.id, unknown.id, sent.id];
      const start = await apiCall<{ jobId: string }>(request, a, 'POST', '/shipments/bulk', { orderIds: ids, courierAccountId: w.anderson.id }, { 'Idempotency-Key': `wf-bulk-${good[0]!.id}` });
      rec.seen(`lancement → ${err(start)}`);
      const job = await waitJob(request, a, start.data.jobId, 90_000);
      const res = job.result as { ok: number; failed: number; queued: number; results: { id: string; ok: boolean; orderNumber: string; error?: { code: string; message: string } }[] };
      rec.seen(`résultat (${job.status}): ${res.ok} OK · ${res.failed} échecs — ${res.results.map((x) => `${x.orderNumber}: ${x.ok ? 'OK' : `${x.error?.code} « ${x.error?.message} »`}`).join(' | ')}`);
      const after = await Promise.all(ids.map((id) => orderOf(request, a, id)));
      rec.seen(`commandes après: ${after.map((o) => `${o.number} ${o.status}/${o.deliveryStatus}`).join(' | ')}`);
      const page = await ui(browser, a);
      await page.goto(`/fr/delivery?tab=all&ids=${ids.join(',')}`);
      await expect(row(page, ids[0]!)).toBeVisible({ timeout: 60_000 });
      for (const id of ids) rec.seen(`Livraison & suivi: ${(await row(page, id).count()) ? `« ${flat(await row(page, id).innerText(), 150)} »` : 'commande absente de la liste (pas encore confirmée)'}`);
      await rec.shot(page, 'delivery-list');
      const code = (id: string) => res.results.find((x) => x.id === id)?.error?.code ?? 'OK';
      expect([res.ok, res.failed]).toEqual([2, 3]);
      expect(ids.map(code)).toEqual(['OK', 'OK', 'DELIVERY_ORDER_NOT_CONFIRMED', 'COURIER_VALIDATION', 'DELIVERY_ORDER_ALREADY_SENT']);
      expect(after.map((o) => o.status)).toEqual(['shipped', 'shipped', 'new', 'confirmed', 'shipped']);
      expect(after[4]!.shipments.filter((s) => s.status !== 'cancelled')).toHaveLength(1);
    },
  );

  // =================================================================================================================
  // Courier statuses and what follows on the order
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-024', area: 'delivery', kind: 'workflow', title: 'Picked up, in transit, out for delivery: the order stays « Expédiée »; the parcel can no longer be cancelled',
      factors: { courier: 'Yalidine (fake)', delivery: 'home', event: 'courier statuses: picked up → in transit → out for delivery; cancel after pickup', follows: 'order status, order page, public tracking page' },
      steps: ['Send a confirmed order with Yalidine', 'Picked up, in transit, out for delivery: the fake courier never reports them — each is written directly in the local database (parcel status, event line, delivery status of the order)', 'After « picked up » try to cancel the parcel and to change the courier', 'At each step open the order page; at the end open the public tracking page'],
      expected: 'The order stays « Expédiée » at the three steps; the delivery reads « Ramassée », « En transit », « En livraison ». Once picked up, cancelling the parcel is refused (use « Retournée »). The public page shows the steps and « Votre colis est en cours de livraison aujourd\'hui. ».',
      spec: `${S15}; docs/specs/04-business-rules.md §22 (COURIER_CANCEL_NOT_ALLOWED); docs/specs/03-functional-modules.md DLV-08`,
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, name: 'En Route' });
      const p = await send(request, a, created.id, w.yal.id);
      const page = await ui(browser, a);
      const pills: string[] = [];
      const statuses: string[] = [];
      let cancel = '';
      for (const [status, labelFr] of [['picked_up', 'RAMASSÉE'], ['in_transit', 'EN TRANSIT'], ['out_for_delivery', 'EN LIVRAISON']] as const) {
        await courierReports(p.id, status);
        const o = await orderOf(request, a, created.id);
        const view = await openOrder(page, created.id);
        statuses.push(o.status);
        pills.push(view.delivery.startsWith(`LIVRAISON ${labelFr}`) ? labelFr : view.delivery.slice(0, 40));
        rec.seen(`[${status}, écrit en base] ${st(o)} · page commande: « ${view.head} » / « ${view.delivery.slice(0, 50)} »`);
        await rec.shot(page, status.replace(/_/g, '-'));
        if (status === 'picked_up') {
          const c1 = await parcelAction(request, a, p.id, 'cancel', { then: 'confirmed' });
          const c2 = await parcelAction(request, a, p.id, 'change-courier', { courierAccountId: w.noest.id });
          cancel = `${(c1.error as { code?: string } | undefined)?.code}`;
          rec.seen(`annuler le colis après ramassage → ${err(c1)} · changer de transporteur → ${err(c2)}`);
        }
      }
      const pub = await openTracking(page, p);
      rec.seen(`page de suivi publique: « ${pub.slice(0, 300)} »`);
      await rec.shot(page, 'tracking-page');
      expect(statuses).toEqual(['shipped', 'shipped', 'shipped']);
      expect(pills).toEqual(['RAMASSÉE', 'EN TRANSIT', 'EN LIVRAISON']);
      expect(cancel).toBe('COURIER_CANCEL_NOT_ALLOWED');
      expect((await parcelOf(request, a, p.id)).status).toBe('out_for_delivery');
      expect(pub).toContain('Votre colis est en cours de livraison aujourd\'hui.');
    },
  );

  for (const c of [
    { id: 'DLV-025', courier: 'zr', office: false },
    { id: 'DLV-026', courier: 'yal', office: true },
  ] as const) {
    wfCase(
      {
        id: c.id, area: 'delivery', kind: 'workflow', title: `Delivered: ${NAMES[c.courier]}, ${c.office ? 'office' : 'home'} — the cash on delivery is collected`,
        factors: { courier: `${NAMES[c.courier]} (fake)`, delivery: c.office ? 'office' : 'home', event: 'courier status: delivered', follows: 'order status, payment (COD), cash register, history, public tracking page' },
        steps: ['Send a confirmed, unpaid order', 'Mark the parcel delivered (the fake courier never does)', 'Open the order page and the public tracking page', 'Read the cash register'],
        expected: 'The order becomes « Livrée » and « Payée »: the amount paid equals the total, collected at delivery; the cash register gets one income line « Commande #… livrée (COD) » for the total; the history keeps both changes; the public page says « Votre colis a été livré. Merci ! »; a delivered order cannot be sent again.',
        spec: `${S15}; docs/specs/04-business-rules.md §1.4 (COD), §3; 13-acceptance-tests.md AT-DLV-05`,
      },
      async ({ browser, request, rec }) => {
        const created = await newOrder(request, a, { productId: w.product.id, office: c.office, officeId: c.office ? w.yalOffice.id : undefined, name: c.office ? 'Livree Bureau' : 'Livree Domicile' });
        const p = await send(request, a, created.id, w[c.courier].id);
        await mark(request, a, p.id, 'mark-delivered');
        const o = await orderOf(request, a, created.id);
        const cash = await until(() => cashOf(request, a, o.number), (x) => x.length > 0, { timeoutMs: 15_000 });
        rec.seen(`${st(o)} · paiements: ${JSON.stringify(o.payments.map((x) => ({ montant: x.amount, mode: x.method, àLaLivraison: x.collectedAtDelivery })))}`);
        rec.seen(`caisse: ${cash.join(' | ') || 'aucune ligne'} · historique: ${historyOf(o).join(' | ')}`);
        const page = await ui(browser, a);
        const view = await openOrder(page, o.id);
        rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 260)} »`);
        await rec.shot(page, 'order-page');
        const pub = await openTracking(page, p);
        rec.seen(`page de suivi publique: « ${pub.slice(0, 220)} »`);
        await rec.shot(page, 'tracking-page');
        const again = await trySend(request, a, o.id, w.noest.id);
        rec.seen(`renvoyer une commande livrée → ${err(again)}`);
        expect(`${o.status}/${o.deliveryStatus}/${o.paymentStatus}`).toBe('delivered/delivered/paid');
        expect(o.amountPaid).toBe(o.total);
        expect(o.payments.some((x) => x.collectedAtDelivery && x.amount === o.total)).toBe(true);
        expect(cash.filter((x) => x.startsWith('income/') && x.endsWith(`/${o.total}`))).toHaveLength(1);
        expect(historyOf(o).join(' | ')).toContain('status: shipped → delivered');
        expect(historyOf(o).join(' | ')).toContain('paymentStatus: unpaid → paid');
        expect(view.head).toContain('LIVRÉE');
        expect(view.delivery).toContain('Livrée ✓ · COD encaissé');
        expect(pub).toContain('Votre colis a été livré. Merci !');
        expect((again.error as { code?: string } | undefined)?.code).toBe('DELIVERY_ORDER_DELIVERED');
      },
    );
  }


  wfCase(
    {
      id: 'DLV-027', area: 'delivery', kind: 'workflow', title: 'Failed delivery, then « Relancer la livraison » with a courier that supports it (EcoTrack)',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home', event: 'courier status: failed (customer unreachable) → retry', follows: 'order status, attempts, history, « Livraison & suivi »' },
      steps: ['Send a confirmed order', 'Mark the delivery failed: customer unreachable', 'Open « Livraison & suivi », tab Échecs, then the order page', 'Ask the courier for a new attempt', 'Open the order page again'],
      expected: 'After the failure the order stays « Expédiée », the delivery reads « Échec » with the reason « Injoignable » and the order is listed in the tab Échecs. The retry is accepted by the courier: the parcel is out for delivery again, attempt 2 of 3; nothing is paid and no stock moves.',
      spec: 'docs/specs/04-business-rules.md §22 (failure handling); docs/specs/03-functional-modules.md DLV-05; 13-acceptance-tests.md AT-DLV-06',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, name: 'Echec Relance' });
      const stock0 = await stockOf(request, a, w.product.id);
      const p = await send(request, a, created.id, w.noest.id);
      await mark(request, a, p.id, 'mark-failed', { reason: 'unreachable' });
      const o1 = await orderOf(request, a, created.id);
      const p1 = await parcelOf(request, a, p.id);
      rec.seen(`après l'échec: ${st(o1)} · colis ${p1.status}, motif ${p1.failureReason}, tentatives ${p1.deliveryAttempts}`);
      const page = await ui(browser, a);
      await page.goto(`/fr/delivery?tab=failed&ids=${created.id}`);
      await expect(row(page, created.id)).toBeVisible({ timeout: 60_000 });
      const failedRow = flat(await row(page, created.id).innerText(), 200);
      rec.seen(`Livraison & suivi, onglet Échecs: « ${failedRow} »`);
      await rec.shot(page, 'failed-tab');
      const failedView = await openOrder(page, created.id);
      rec.seen(`page commande après l'échec: « ${failedView.head} » / « ${failedView.delivery.slice(0, 40)} »`);
      await rec.shot(page, 'order-failed');
      const r = await parcelAction(request, a, p.id, 'retry-delivery', { note: 'Le client est joignable après 17 h' });
      rec.seen(`relancer la livraison → ${err(r)}`);
      const p2 = await waitParcel(request, a, p.id, (x) => x.status !== 'failed', 30_000).catch(() => parcelOf(request, a, p.id));
      const o2 = await orderOf(request, a, created.id);
      const stock1 = await stockOf(request, a, w.product.id);
      rec.seen(`après la relance: ${st(o2)} · colis ${p2.status}, tentatives ${p2.deliveryAttempts} · stock ${stock0}→${stock1}`);
      const view = await openOrder(page, created.id);
      const dlv = await deliveryListRow(page, created.id);
      rec.seen(`page commande: « ${view.head} » / « ${view.delivery.slice(0, 50)} » · Livraison & suivi: « ${dlv.slice(0, 150)} »`);
      await rec.shot(page, 'after-retry');
      expect(`${o1.status}/${o1.deliveryStatus}`).toBe('shipped/failed');
      expect(p1.failureReason).toBe('unreachable');
      expect(failedView.delivery).toContain('LIVRAISON ÉCHEC');
      expect(failedRow).toContain('INJOIGNABLE');
      expect(r.status, err(r)).toBeLessThan(300);
      expect(p2.status).toBe('out_for_delivery');
      expect(p2.deliveryAttempts).toBe(2);
      expect(`${o2.status}/${o2.deliveryStatus}/${o2.paymentStatus}`).toBe('shipped/out_for_delivery/unpaid');
      expect(dlv).toContain('TENTATIVE 2/3');
      expect(stock1).toBe(stock0);
    },
  );

  wfCase(
    {
      id: 'DLV-028', area: 'delivery', kind: 'workflow', title: 'Failed delivery with a courier that has no retry by API (ZR Express, Yalidine)',
      factors: { courier: 'ZR Express and Yalidine (fake)', delivery: 'home', event: 'courier status: failed (customer refused) → retry asked', follows: 'refusal, parcel unchanged, actions left on the parcel' },
      steps: ['Send one order with ZR Express and one with Yalidine', 'Mark both deliveries failed: refused by the customer', 'Ask for a new attempt on each', 'Open the order pages'],
      expected: 'The retry is refused for both: these couriers have no retry by API (the way is a new parcel after cancelling, or « Marquer retournée »). The parcels stay « Échec » with the reason « Refusé »; the orders stay « Expédiée ».',
      spec: 'docs/specs/04-business-rules.md §22 (failure handling, COURIER_RETRY_UNSUPPORTED)',
    },
    async ({ browser, request, rec }) => {
      const page = await ui(browser, a);
      const got: string[] = [];
      for (const c of [w.zr, w.yal]) {
        const created = await newOrder(request, a, { productId: w.product.id, name: `Refus ${c.displayName.split(' ')[0]}` });
        const p = await send(request, a, created.id, c.id);
        await mark(request, a, p.id, 'mark-failed', { reason: 'refused' });
        const r = await parcelAction(request, a, p.id, 'retry-delivery', { note: 'Nouvelle tentative' });
        const p2 = await parcelOf(request, a, p.id);
        const o = await orderOf(request, a, created.id);
        const view = await openOrder(page, created.id);
        rec.seen(`[${c.displayName}] relancer → ${err(r)} · colis ${p2.status} (${p2.failureReason}) · ${st(o)} · actions du colis: ${p2.actions.map((x) => `${x.key}${x.enabled ? '' : `✗${x.reasonCode ? `(${x.reasonCode})` : ''}`}`).join(', ')}`);
        rec.seen(`[${c.displayName}] page commande: « ${view.head} » / « ${view.delivery.slice(0, 40)} » … « ${view.delivery.slice(view.delivery.indexOf('COD'), view.delivery.indexOf('COD') + 200)} »`);
        await rec.shot(page, `failed-${c.provider}`);
        got.push(`${(r.error as { code?: string } | undefined)?.code}|${p2.status}|${p2.failureReason}|${o.status}`);
      }
      expect(got).toEqual(['COURIER_RETRY_UNSUPPORTED|failed|refused|shipped', 'COURIER_RETRY_UNSUPPORTED|failed|refused|shipped']);
    },
  );

  wfCase(
    {
      id: 'DLV-029', area: 'delivery', kind: 'workflow', title: 'Three failed attempts: the screen proposes the return',
      factors: { courier: 'EcoTrack « Anderson Delivery » (fake)', delivery: 'home', event: 'failed → retry → failed → retry → failed (3 attempts)', follows: 'attempt counter, proposal of return in « Livraison & suivi »' },
      steps: ['Send a confirmed order', 'Fail the delivery, retry, fail, retry, fail', 'Open « Livraison & suivi », tab Échecs, and the panel of the parcel'],
      expected: 'The counter reads attempt 3 of 3 and the screen proposes to mark the parcel returned.',
      spec: 'docs/specs/04-business-rules.md §22 (« at 3 failed attempts the UI proposes return »)',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, name: 'Trois Echecs' });
      const p = await send(request, a, created.id, w.anderson.id);
      const trail: string[] = [];
      for (let i = 1; i <= 3; i++) {
        await mark(request, a, p.id, 'mark-failed', { reason: 'unreachable' });
        trail.push(`échec ${i}: tentatives ${(await parcelOf(request, a, p.id)).deliveryAttempts}`);
        if (i < 3) {
          const r = await parcelAction(request, a, p.id, 'retry-delivery', { note: `Relance ${i}` });
          await waitParcel(request, a, p.id, (x) => x.status !== 'failed', 30_000).catch(() => undefined);
          trail.push(`relance ${i} → ${err(r)}`);
        }
      }
      const last = await parcelOf(request, a, p.id);
      rec.seen(`${trail.join(' · ')} · colis ${last.status}, tentatives ${last.deliveryAttempts} · actions: ${last.actions.map((x) => `${x.key}${x.enabled ? '' : `✗${x.reasonCode ? `(${x.reasonCode})` : ''}`}`).join(', ')}`);
      const page = await ui(browser, a);
      await page.goto(`/fr/delivery?tab=failed&ids=${created.id}&sheet=${p.id}`);
      await expect(row(page, created.id)).toBeVisible({ timeout: 60_000 });
      const rowText = flat(await row(page, created.id).innerText(), 200);
      const panel = page.getByTestId('tracking-panel');
      await panel.waitFor({ timeout: 15_000 }).catch(() => undefined);
      const panelText = (await panel.isVisible().catch(() => false)) ? flat(await panel.innerText(), 700) : '(panneau non ouvert)';
      rec.seen(`ligne: « ${rowText} »`);
      rec.seen(`panneau du colis: « ${panelText.slice(0, 500)} »`);
      await rec.shot(page, 'three-failures');
      expect(last.deliveryAttempts).toBe(3);
      expect(rowText).toContain('3/3');
      expect(`${rowText} ${panelText}`).toMatch(/retour/i);
    },
  );

  wfCase(
    {
      id: 'DLV-030', area: 'delivery', kind: 'workflow', title: 'Returned parcel of a courier: stock given back, return fee as an expense, order « Retournée »',
      factors: { courier: 'Yalidine (fake)', delivery: 'home, Alger (return price of the grid 200 DA)', event: 'courier status: failed → returned, return received', follows: 'order status, payment, stock, cash register (return fee), history, public tracking page' },
      steps: ['Create a product with 10 in stock and a confirmed order of 2 units', 'Send it with Yalidine, mark the delivery failed (refused), then « Marquer retournée » with the goods put back in stock', 'Open the order page and the public tracking page', 'Read the stock and the cash register'],
      expected: 'The order becomes « Retournée », nothing is paid. The 2 units come back (10 → 8 at the order → 10) with a return movement. The return fee of the grid (200 DA) is written on the order and as one delivery expense « Commande #… retournée (frais de retour) » in the cash register. The page says « Retournée · stock réintégré »; the public page says « Le colis est retourné au vendeur. ».',
      spec: 'docs/specs/04-business-rules.md §1.5, §3 (returned), §4 (return price); 13-acceptance-tests.md AT-DLV-07',
    },
    async ({ browser, request, rec }) => {
      const pr = await product(request, a, 'Parfum Retour', 3000, 10);
      const created = await newOrder(request, a, { productId: pr.id, quantity: 2, name: 'Retour Colis' });
      const afterOrder = await stockOf(request, a, pr.id);
      const p = await send(request, a, created.id, w.yal.id);
      await mark(request, a, p.id, 'mark-failed', { reason: 'refused' });
      await mark(request, a, p.id, 'mark-returned', { restoreStock: true });
      const o = await orderOf(request, a, created.id);
      const stock = await stockOf(request, a, pr.id);
      const moves = await movementsOf(request, a, pr.id);
      const cash = await until(() => cashOf(request, a, o.number), (x) => x.length > 0, { timeoutMs: 15_000 });
      rec.seen(`${st(o)} · frais de retour ${o.returnFee} · stock 10 → ${afterOrder} → ${stock} · mouvements: ${moves.join(', ')}`);
      rec.seen(`caisse: ${cash.join(' | ') || 'aucune ligne'} · historique: ${historyOf(o).join(' | ')}`);
      const page = await ui(browser, a);
      const view = await openOrder(page, o.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 260)} »`);
      await rec.shot(page, 'order-page');
      const pub = await openTracking(page, p);
      rec.seen(`page de suivi publique: « ${pub.slice(0, 240)} »`);
      await rec.shot(page, 'tracking-page');
      expect(`${o.status}/${o.deliveryStatus}/${o.paymentStatus}`).toBe('returned/returned/unpaid');
      expect([afterOrder, stock]).toEqual([8, 10]);
      expect(moves.some((m) => m.startsWith('return/') && m.endsWith('/2'))).toBe(true);
      expect(o.returnFee).toBe(200);
      expect(cash).toEqual(['expense/shipping/200']);
      expect(view.head).toContain('RETOURNÉE');
      expect(view.delivery).toContain('FRAIS DE RETOUR 200 DA');
      expect(view.delivery).toContain('Retournée · stock réintégré');
      expect(pub).toContain('Le colis est retourné au vendeur.');
    },
  );

  wfCase(
    {
      id: 'DLV-031', area: 'delivery', kind: 'workflow', title: 'Manual shipping without any courier (« livraison propre »), then returned: no return fee',
      factors: { courier: 'none — the shop has no courier account', delivery: 'home', event: 'manual shipping; then returned', follows: 'order status, public tracking page, stock, cash register' },
      steps: ['In a shop without courier, create a product with 10 in stock and a confirmed order of 1 unit', 'On the order page, « Marquer expédiée (livraison propre) » with the reference LIV-0042', 'Open the order page and the public tracking page', '« Marquer retournée » with the goods put back in stock', 'Read the stock and the cash register'],
      expected: 'The order becomes « Expédiée » without any courier; the delivery reads « Envoyée » with the reference; the public page shows « Livraison propre ». After the return the order is « Retournée », the unit is back in stock (9 → 10) and NO return fee is charged: the shop delivered itself.',
      spec: 'docs/specs/04-business-rules.md §1.5 (shipped manually), §3 (returned: no fee for a self-delivered parcel); docs/specs/03-functional-modules.md DLV-06',
    },
    async ({ browser, request, rec }) => {
      const b = w.b;
      const pr = await product(request, b, 'Parfum Propre', 3000, 10);
      const created = await newOrder(request, b, { productId: pr.id, name: 'Livraison Propre' });
      const page = await ui(browser, b);
      await openOrder(page, created.id);
      await page.getByTestId('ship-manual').click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible();
      rec.seen(`dialogue « Marquer expédiée (livraison propre) »: « ${flat(await dlg.innerText(), 260)} »`);
      await dlg.locator('input').first().fill('LIV-0042');
      await rec.shot(page, 'ship-manual-dialog');
      await dlg.getByRole('button').last().click();
      const o1 = await until(() => orderOf(request, b, created.id), (x) => x.status === 'shipped', { timeoutMs: 20_000 });
      const p = o1.shipments[0];
      rec.seen(`${st(o1)} · ${p ? `colis ${p.status} · fournisseur ${p.provider} · compte transporteur ${p.courierAccount?.displayName ?? 'aucun'} · réf. ${p.trackingNumber}` : 'aucun colis'}`);
      const view1 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view1.head} » · « ${view1.delivery.slice(0, 200)} »`);
      await rec.shot(page, 'order-shipped');
      expect(o1.status).toBe('shipped');
      expect(p?.provider).toBe('manual');
      const pub = await openTracking(page, p!);
      rec.seen(`page de suivi publique: « ${pub.slice(0, 200)} »`);
      await rec.shot(page, 'tracking-page');
      await mark(request, b, p!.id, 'mark-returned', { restoreStock: true });
      const o2 = await orderOf(request, b, created.id);
      const stock = await stockOf(request, b, pr.id);
      const cash = await cashOf(request, b, o2.number);
      rec.seen(`après le retour: ${st(o2)} · frais de retour ${o2.returnFee} · stock ${stock} · caisse: ${cash.join(' | ') || 'aucune ligne'}`);
      const view2 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view2.head} » · « ${view2.delivery.slice(0, 200)} »`);
      await rec.shot(page, 'order-returned');
      expect(view1.head).toContain('EXPÉDIÉE');
      expect(view1.delivery).toContain('LIVRAISON ENVOYÉE');
      expect(view1.delivery).toContain('LIV-0042');
      expect(pub).toMatch(/Livraison propre/i);
      expect(`${o2.status}/${o2.deliveryStatus}`).toBe('returned/returned');
      expect(stock).toBe(10);
      expect(o2.returnFee ?? 0).toBe(0);
      expect(cash.filter((x) => x.startsWith('expense/'))).toHaveLength(0);
      expect(view2.delivery).not.toContain('FRAIS DE RETOUR');
    },
  );

  wfCase(
    {
      id: 'DLV-032', area: 'delivery', kind: 'workflow', title: 'A shop without courier: the automatic send cannot be switched on and nothing can be sent to a courier',
      factors: { courier: 'none — the shop has no courier account', delivery: 'home', event: 'switch the automatic send ON; send one', follows: 'refusal, order unchanged, what the screens propose' },
      steps: ['In a shop without courier open Transporteurs', 'Try to switch « Envoi automatique au transporteur » ON', 'Create a confirmed order and try to send it to a courier', 'Open the order page'],
      expected: 'The switch is refused: no active courier. The send is refused for the same reason and the order stays « Confirmée » / « Non envoyée »; « Marquer expédiée (livraison propre) » stays possible.',
      spec: `${S15} (auto-send needs an active courier: DELIVERY_NO_COURIER); 13-acceptance-tests.md AT-DLV-01`,
    },
    async ({ browser, request, rec }) => {
      const b = w.b;
      const sw = await autoSend(request, b, true);
      rec.seen(`activer l'envoi automatique → ${err(sw)}`);
      const ws = (await apiCall<{ autoSendToCourier: boolean }>(request, b, 'GET', '/workspace')).data;
      const created = await newOrder(request, b, { productId: w.bProduct.id, name: 'Sans Transporteur' });
      const r = await trySend(request, b, created.id);
      const o = await orderOf(request, b, created.id);
      rec.seen(`envoyer au transporteur → ${err(r)} · ${st(o)} · colis ${o.shipments.length} · envoi automatique enregistré: ${ws.autoSendToCourier}`);
      const page = await ui(browser, b);
      await page.goto('/fr/delivery/couriers');
      await expect(page.getByTestId('couriers-page')).toBeVisible({ timeout: 60_000 });
      rec.seen(`écran Transporteurs: « ${(await mainText(page, 700)).slice(0, 420)} »`);
      await rec.shot(page, 'couriers-empty');
      const view = await openOrder(page, created.id);
      const btn = page.getByTestId('send-to-courier');
      const button = (await btn.count()) === 0 ? 'absent' : (await btn.isEnabled()) ? 'actif' : 'grisé';
      const manualBtn = page.getByTestId('ship-manual');
      const manual = (await manualBtn.count()) > 0 && (await manualBtn.first().isEnabled());
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 240)} » · bouton « Envoyer au transporteur » ${button} · « Marquer expédiée (livraison propre) » ${manual ? 'actif' : 'absent ou grisé'}`);
      await rec.shot(page, 'order-page');
      expect((sw.error as { code?: string } | undefined)?.code).toBe('DELIVERY_NO_COURIER');
      expect(ws.autoSendToCourier).toBe(false);
      expect((r.error as { code?: string } | undefined)?.code).toBe('DELIVERY_NO_COURIER');
      expect(`${o.status}/${o.deliveryStatus}/${o.shipments.length}`).toBe('confirmed/not_sent/0');
      expect(manual).toBe(true);
    },
  );

  // =================================================================================================================
  // Cancel the parcel, change the courier
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-033', area: 'delivery', kind: 'workflow', title: 'Change the courier of a created parcel: refused, cancel first — cancel « back to confirmed », then send with the other courier',
      factors: { courier: 'EcoTrack « Noest Express » → EcoTrack « Anderson Delivery » (fake)', delivery: 'home', event: 'change courier (refused); cancel the parcel with « Remettre la commande en Confirmée »; send again', follows: 'order status, stock, history, customer fee' },
      steps: ['Create a product with 10 in stock and a confirmed order of 1 unit; send it with « Noest Express »', 'Try « Changer de transporteur »', '« Annuler l\'expédition » with « Remettre la commande en Confirmée (à renvoyer) »', 'Open the order page', 'Send it with « Anderson Delivery »'],
      expected: 'Changing the courier of a parcel created at a courier is refused: cancel it first. After the cancellation the order is « Confirmée » and « Non envoyée » again, the first parcel is « Annulée », the stock does not move (9) and the customer fee stays 400 DA. The second send creates a new parcel at the other courier and the order is « Expédiée » again.',
      spec: 'docs/specs/04-business-rules.md §22 (cancel parcel, SHIPMENT_CANCEL_FIRST, D15); 13-acceptance-tests.md AT-DLV-08',
    },
    async ({ browser, request, rec }) => {
      const pr = await product(request, a, 'Parfum Annulation', 3000, 10);
      const created = await newOrder(request, a, { productId: pr.id, name: 'Annule Confirme' });
      const p1 = await send(request, a, created.id, w.noest.id);
      const change = await parcelAction(request, a, p1.id, 'change-courier', { courierAccountId: w.anderson.id });
      rec.seen(`changer de transporteur sur un colis créé → ${err(change)}`);
      const cancel = await parcelAction(request, a, p1.id, 'cancel', { then: 'confirmed' });
      const o1 = await until(() => orderOf(request, a, created.id), (x) => x.status === 'confirmed', { timeoutMs: 30_000 });
      const stock1 = await stockOf(request, a, pr.id);
      const first = await parcelOf(request, a, p1.id);
      rec.seen(`annuler (remettre en Confirmée) → ${err(cancel)} · ${st(o1)} · 1er colis ${first.status} · stock ${stock1} · frais client ${o1.deliveryFee}`);
      const page = await ui(browser, a);
      const view1 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view1.head} » · « ${view1.delivery.slice(0, 160)} »`);
      await rec.shot(page, 'back-to-confirmed');
      const p2 = await send(request, a, created.id, w.anderson.id);
      const o2 = await orderOf(request, a, created.id);
      const stock2 = await stockOf(request, a, pr.id);
      rec.seen(`renvoi: ${pt(p2)} · ${st(o2)} · stock ${stock2} · historique: ${historyOf(o2).join(' | ')}`);
      const view2 = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view2.head} » · « ${view2.delivery.slice(0, 100)} »`);
      await rec.shot(page, 'resent');
      expect((change.error as { code?: string } | undefined)?.code).toBe('SHIPMENT_CANCEL_FIRST');
      expect(cancel.status, err(cancel)).toBeLessThan(300);
      expect(`${o1.status}/${o1.deliveryStatus}`).toBe('confirmed/not_sent');
      expect(first.status).toBe('cancelled');
      expect(stock1).toBe(9);
      expect(view1.head).toContain('CONFIRMÉE');
      expect(p2.courierAccount?.id).toBe(w.anderson.id);
      expect(p2.status).toBe('sent');
      expect(`${o2.status}/${o2.deliveryFee}`).toBe('shipped/400');
      expect(stock2).toBe(9);
      expect(view2.delivery).toContain('Anderson Delivery');
    },
  );

  wfCase(
    {
      id: 'DLV-034', area: 'delivery', kind: 'workflow', title: 'Cancel the parcel and the order together: order « Annulée », stock given back',
      factors: { courier: 'Yalidine (fake)', delivery: 'office', event: 'cancel the parcel with « Annuler aussi la commande »', follows: 'order status, stock, history' },
      steps: ['Create a product with 10 in stock and a confirmed order of 3 units, office delivery; send it with Yalidine', '« Annuler l\'expédition » with « Annuler aussi la commande » — first without a reason, then with « the customer changed his mind »', 'Open the order page', 'Read the stock'],
      expected: 'Without a reason the cancellation is refused (a reason is required). With a reason: the parcel is « Annulée », the order « Annulée » with the reason in the history, and the 3 units come back to the stock (7 → 10).',
      spec: 'docs/specs/04-business-rules.md §22 (cancel parcel), §1.2 (cancel reason), §3 (cancelled: stock restored)',
    },
    async ({ browser, request, rec }) => {
      const pr = await product(request, a, 'Parfum Annule Tout', 3000, 10);
      const created = await newOrder(request, a, { productId: pr.id, quantity: 3, office: true, officeId: w.yalOffice.id, name: 'Annule Tout' });
      const p = await send(request, a, created.id, w.yal.id);
      const noReason = await parcelAction(request, a, p.id, 'cancel', { then: 'cancelled' });
      const mid = await orderOf(request, a, created.id);
      rec.seen(`annuler aussi la commande, sans motif → ${err(noReason)} · ${st(mid)}`);
      const ok = await parcelAction(request, a, p.id, 'cancel', { then: 'cancelled', reason: 'changed_mind' });
      const o = await until(() => orderOf(request, a, created.id), (x) => x.status === 'cancelled', { timeoutMs: 30_000 });
      const stock = await stockOf(request, a, pr.id);
      const parcel = await parcelOf(request, a, p.id);
      rec.seen(`avec motif → ${err(ok)} · ${st(o)} · colis ${parcel.status} · stock ${stock} · mouvements: ${(await movementsOf(request, a, pr.id)).join(', ')}`);
      rec.seen(`historique: ${historyOf(o).join(' | ')}`);
      const page = await ui(browser, a);
      const view = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 140)} » · historique: « ${(await historyText(page)).slice(0, 220)} »`);
      await rec.shot(page, 'order-page');
      expect(noReason.status).toBe(422);
      expect(mid.status).toBe('shipped');
      expect(ok.status, err(ok)).toBeLessThan(300);
      expect(o.status).toBe('cancelled');
      expect(parcel.status).toBe('cancelled');
      expect(stock).toBe(10);
      expect(historyOf(o).join(' | ')).toContain('→ cancelled · changed_mind');
      expect(view.head).toContain('ANNULÉE');
    },
  );

  wfCase(
    {
      id: 'DLV-035', area: 'delivery', kind: 'workflow', title: 'A courier that cannot cancel by API (ZR Express, old platform): cancel and change of courier are refused and said on the page',
      factors: { courier: 'ZR Express, Procolis account (fake)', delivery: 'home', event: 'cancel the parcel; change courier', follows: 'refusal, order unchanged, greyed actions' },
      steps: ['Send a confirmed order with ZR Express', 'Try « Annuler l\'expédition » and « Changer de transporteur »', 'Open the order page and the menu Actions of the delivery block'],
      expected: 'Both are refused: this courier cannot cancel by API. The order stays « Expédiée », the parcel « Créée »; in the menu the two actions are greyed.',
      spec: 'docs/specs/04-business-rules.md §22 (COURIER_CANCEL_UNSUPPORTED); docs/specs/12-screen-states.md (one Actions menu, disabled reasons)',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, name: 'Zr Annulation' });
      const p = await send(request, a, created.id, w.zr.id);
      const cancel = await parcelAction(request, a, p.id, 'cancel', { then: 'confirmed' });
      const change = await parcelAction(request, a, p.id, 'change-courier', { courierAccountId: w.noest.id });
      const o = await orderOf(request, a, created.id);
      const p2 = await parcelOf(request, a, p.id);
      rec.seen(`annuler → ${err(cancel)} · changer de transporteur → ${err(change)} · ${st(o)} · colis ${p2.status}`);
      rec.seen(`actions du colis: ${p2.actions.map((x) => `${x.key}${x.enabled ? '' : `✗(${x.reasonCode})`}`).join(', ')}`);
      const page = await ui(browser, a);
      await openOrder(page, created.id);
      await block(page).getByRole('button', { name: 'Actions' }).click();
      const items = page.getByRole('menuitem');
      await expect(items.first()).toBeVisible();
      const menu: string[] = [];
      for (const it of await items.all()) menu.push(`${flat(await it.innerText(), 110)}${(await it.getAttribute('aria-disabled')) === 'true' || (await it.isDisabled().catch(() => false)) ? ' [grisé]' : ''}`);
      rec.seen(`menu Actions du bloc livraison: ${menu.join(' | ')}`);
      await rec.shot(page, 'actions-menu');
      await page.keyboard.press('Escape');
      expect((cancel.error as { code?: string } | undefined)?.code).toBe('COURIER_CANCEL_UNSUPPORTED');
      expect((change.error as { code?: string } | undefined)?.code).toBe('COURIER_CANCEL_UNSUPPORTED');
      expect(`${o.status}/${p2.status}`).toBe('shipped/sent');
      expect(menu.find((m) => m.startsWith('Annuler l\'expédition')) ?? 'absent').toContain('[grisé]');
      expect(menu.find((m) => m.startsWith('Changer de transporteur')) ?? 'absent').toContain('[grisé]');
    },
  );

  wfCase(
    {
      id: 'DLV-036', area: 'delivery', kind: 'workflow', title: 'Change courier where it is allowed: a self-delivered parcel and a refused send — the customer fee never changes',
      factors: { courier: '« Livraison propre » → EcoTrack « Noest Express »; ZR Express (refused send) → Yalidine (fake)', delivery: 'home', event: 'change courier', follows: 'new parcel, customer fee, courier cost, order status' },
      steps: ['Order 1: mark it shipped by the shop itself, then « Changer de transporteur » to « Noest Express »', 'Order 2 (unknown commune): send with ZR Express — refused — then « Changer de transporteur » to Yalidine', 'Open both order pages'],
      expected: 'Order 1: the change is accepted, the parcel is now at « Noest Express » with a tracking number; the customer fee stays 400 DA, only the courier cost is recomputed. Order 2: the change is accepted (nothing existed at the first courier); Yalidine refuses the same commune, so the order is still « Confirmée » with « Colis non créé »; the customer fee stays 600 DA.',
      spec: 'docs/specs/04-business-rules.md §22 (change courier, D15); 13-acceptance-tests.md AT-DLV-09',
    },
    async ({ browser, request, rec }) => {
      const one = await newOrder(request, a, { productId: w.product.id, name: 'Change Propre' });
      const m = await apiCall(request, a, 'POST', `/orders/${one.id}/ship-manual`, { trackingNumber: 'LIV-0077', version: one.version }, { 'Idempotency-Key': `wf-manual-${one.id}` });
      const o1a = await orderOf(request, a, one.id);
      const manual = o1a.shipments[0]!;
      const ch1 = await parcelAction(request, a, manual.id, 'change-courier', { courierAccountId: w.noest.id });
      const o1 = await until(() => orderOf(request, a, one.id), (x) => x.shipments.some((s) => s.courierAccount?.id === w.noest.id && s.status === 'sent'), { timeoutMs: 30_000 });
      rec.seen(`[1] livraison propre → ${err(m)} (coût ${o1a.courierCost}) · changer pour Noest Express → ${err(ch1)} · ${st(o1)} · colis: ${o1.shipments.map((s) => `${s.courierAccount?.displayName ?? s.provider} ${s.status} ${s.trackingNumber ?? ''}`).join(' ; ')} · frais client ${o1.deliveryFee} · coût transporteur ${o1.courierCost}`);
      const two = await newOrder(request, a, { productId: w.product.id, wilayaId: 19, communeText: 'Inconnue Sud', name: 'Change Refus' });
      const failed = await send(request, a, two.id, w.zr.id);
      const ch2 = await parcelAction(request, a, failed.id, 'change-courier', { courierAccountId: w.yal.id });
      const o2 = await until(() => orderOf(request, a, two.id), (x) => x.shipments.some((s) => s.courierAccount?.id === w.yal.id && s.status !== 'pending'), { timeoutMs: 30_000 });
      rec.seen(`[2] envoi ZR refusé (${failed.error?.field}) · changer pour Yalidine → ${err(ch2)} · ${st(o2)} · colis: ${o2.shipments.map((s) => `${s.courierAccount?.displayName ?? s.provider} ${s.status}`).join(' ; ')} · frais client ${o2.deliveryFee}`);
      const page = await ui(browser, a);
      const v1 = await openOrder(page, one.id);
      rec.seen(`[1] page commande: « ${v1.head} » · « ${v1.delivery.slice(0, 170)} »`);
      await rec.shot(page, 'manual-to-courier');
      const v2 = await openOrder(page, two.id);
      rec.seen(`[2] page commande: « ${v2.head} » · « ${v2.delivery.slice(0, 170)} »`);
      await rec.shot(page, 'refused-to-other-courier');
      expect(ch1.status, err(ch1)).toBeLessThan(300);
      expect(o1.shipments.some((s) => s.courierAccount?.id === w.noest.id && s.status === 'sent' && /^ECO-/.test(s.trackingNumber ?? ''))).toBe(true);
      expect(`${o1.status}/${o1.deliveryFee}`).toBe('shipped/400');
      expect(v1.delivery).toContain('Noest Express');
      expect(ch2.status, err(ch2)).toBeLessThan(300);
      expect(`${o2.status}/${o2.deliveryStatus}/${o2.deliveryFee}`).toBe('confirmed/not_sent/600');
      expect(v2.delivery).toContain('Yalidine');
      expect(v2.delivery).toContain('COLIS NON CRÉÉ');
    },
  );

  // =================================================================================================================
  // Documents
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-037', area: 'delivery', kind: 'workflow', title: 'Label of one parcel: formats, and the courier\'s label against Djaber\'s own',
      factors: { courier: 'ZR Express, Procolis account (gives no label) and EcoTrack « Noest Express » (gives one) — fake', delivery: 'home', documents: 'label A6, thermal 100 × 150, A5', event: 'print the label' },
      steps: ['Send one order with ZR Express and one with « Noest Express »', 'Ask the label of the ZR parcel in A6, thermal and A5 and measure the pages', 'Ask the label of the EcoTrack parcel', 'On each order page press « Imprimer le bordereau »'],
      expected: 'ZR Express: the courier gives no label, Djaber prints its own and the screen says so; A6 is one page of 105 × 148 mm, thermal one page of 100 × 150 mm. EcoTrack: the label is the courier\'s own.',
      spec: 'docs/specs/03-functional-modules.md DLV-07 (labels: thermal 100×150 and A6, LABEL_UNAVAILABLE ⇒ Djaber label); 13-acceptance-tests.md AT-DLV-10',
    },
    async ({ browser, request, rec }) => {
      const zo = await newOrder(request, a, { productId: w.product.id, name: 'Etiquette Zr' });
      const pz = await send(request, a, zo.id, w.zr.id);
      const eo = await newOrder(request, a, { productId: w.product.id, name: 'Etiquette Eco' });
      const pe = await send(request, a, eo.id, w.noest.id);
      const sizes: Record<string, string> = {};
      const sources: string[] = [];
      for (const f of ['a6', 'thermal', 'a5'] as const) {
        const l = await label(request, a, pz.id, f);
        const pdf = await pdfPages(request, l.url);
        sizes[f] = `${pdf.pages} page(s) ${pdf.mm.join(', ')} mm`;
        sources.push(l.source);
        rec.seen(`ZR Express, ${f}: étiquette « ${l.source} » ${l.fileName} — ${sizes[f]}`);
      }
      const texts = await pdfText(request, (await label(request, a, pz.id, 'a6')).url);
      rec.seen(`ZR Express, texte de l'étiquette: « ${texts.join(' / ').slice(0, 260)} »`);
      const eco: string[] = [];
      for (const f of ['a6', 'thermal'] as const) {
        const l = await label(request, a, pe.id, f);
        const pdf = await pdfPages(request, l.url);
        eco.push(l.source);
        rec.seen(`Noest Express, ${f}: étiquette « ${l.source} » ${l.fileName} — ${pdf.pages} page(s) ${pdf.mm.join(', ')} mm`);
      }
      const page = await ui(browser, a);
      const states: (string | null)[] = [];
      for (const [id, shot] of [[zo.id, 'label-zr'], [eo.id, 'label-ecotrack']] as const) {
        await openOrder(page, id);
        await page.getByTestId('order-label').click();
        const viewer = page.getByTestId('label-viewer');
        await expect(viewer).toHaveAttribute('data-state', /fallback|courier/, { timeout: 30_000 });
        states.push(await viewer.getAttribute('data-state'));
        const note = page.getByTestId('label-unavailable');
        rec.seen(`écran bordereau (${shot}): état « ${states.at(-1)} »${(await note.count()) ? ` · « ${flat(await note.innerText(), 200)} »` : ''}`);
        await rec.shot(page, shot);
        await page.keyboard.press('Escape');
      }
      expect(sources).toEqual(['djaber', 'djaber', 'djaber']);
      expect(sizes.a6).toBe('1 page(s) 105×148 mm');
      expect(sizes.thermal).toBe('1 page(s) 100×150 mm');
      expect(texts.join(' ')).toContain(pz.trackingNumber!);
      expect(eco).toEqual(['courier', 'courier']);
      expect(states).toEqual(['fallback', 'courier']);
    },
  );

  wfCase(
    {
      id: 'DLV-038', area: 'delivery', kind: 'workflow', title: 'Merged labels of several couriers; an order without parcel is skipped and named',
      factors: { courier: 'ZR Express + EcoTrack « Noest Express » + Yalidine (fake)', delivery: 'home', documents: 'merged labels (A6)', event: '4 orders selected: 3 with a parcel, 1 not sent' },
      steps: ['Send three orders, one per courier; keep a fourth confirmed order unsent', 'In « Livraison & suivi » select the four and press « Bordereaux »', 'Print in A6, marked as printed', 'Open the PDF'],
      expected: 'The dialog says that 1 order is ignored (no parcel). One PDF holds the three labels, one page each; the result names the skipped order with its reason; the three orders are marked as printed.',
      spec: 'docs/specs/03-functional-modules.md DLV-07 (merged PDF, SHIPMENT_NOT_CREATED skipped); 13-acceptance-tests.md AT-DLV-10',
    },
    async ({ browser, request, rec }) => {
      const ids: string[] = [];
      const numbers: string[] = [];
      for (const c of [w.zr, w.noest, w.yal]) {
        const o = await newOrder(request, a, { productId: w.product.id, name: `Lot Etiquette ${c.displayName.split(' ')[0]}` });
        await send(request, a, o.id, c.id);
        ids.push(o.id);
        numbers.push(o.number);
      }
      const unsent = await newOrder(request, a, { productId: w.product.id, name: 'Lot Sans Colis' });
      ids.push(unsent.id);
      numbers.push(unsent.number);
      const page = await ui(browser, a);
      await page.goto(`/fr/delivery?tab=all&ids=${ids.join(',')}`);
      await expect(row(page, ids[0]!)).toBeVisible({ timeout: 60_000 });
      for (const id of ids) await row(page, id).getByRole('checkbox').check();
      await page.getByRole('button', { name: 'Bordereaux' }).click();
      const dlg = page.getByTestId('labels-dialog');
      await expect(dlg).toBeVisible();
      const ignored = page.getByTestId('labels-ignored');
      const ignoredText = (await ignored.count()) ? flat(await ignored.first().innerText(), 200) : '(aucune mention)';
      const dialogText = flat(await dlg.innerText(), 600);
      rec.seen(`dialogue Bordereaux: mention « ${ignoredText} » · « ${dialogText.slice(0, 420)} »`);
      await rec.shot(page, 'labels-dialog');
      await page.keyboard.press('Escape');
      const start = await apiCall<{ jobId: string }>(request, a, 'POST', '/shipments/labels', { orderIds: ids, format: 'a6', markPrinted: true }, { 'Idempotency-Key': `wf-labels-${ids[0]}` });
      rec.seen(`impression → ${err(start)}`);
      const job = await waitJob(request, a, start.data.jobId, 90_000);
      const res = job.result as { count: number; pages: number; fileName: string; courierLabels: number; djaberLabels: number; skipped: { code: string; orderNumber: string }[] };
      const pdf = job.resultUrl ? await pdfPages(request, new URL(job.resultUrl, API).toString()) : null;
      rec.seen(`résultat (${job.status}): ${res.fileName} · ${res.count} étiquettes (${res.courierLabels} du transporteur, ${res.djaberLabels} de Djaber) · PDF ${pdf ? `${pdf.pages} pages ${pdf.mm.join(', ')} mm` : 'absent'} · ignorées: ${res.skipped.map((s) => `${s.orderNumber} ${s.code}`).join(', ')}`);
      const rows = (await apiCall<{ id: string; number: string; labelPrintedAt: string | null }[]>(request, a, 'GET', `/shipments?ids=${ids.join(',')}&pageSize=25`)).data ?? [];
      const printed = ids.map((id) => !!rows.find((x) => x.id === id)?.labelPrintedAt);
      rec.seen(`marquées imprimées: ${numbers.map((n, i) => `${n}: ${printed[i] ? 'oui' : 'non'}`).join(' · ')}`);
      await page.goto(`/fr/delivery?tab=all&ids=${ids.join(',')}`);
      await expect(row(page, ids[0]!)).toBeVisible({ timeout: 60_000 });
      await rec.shot(page, 'after-print');
      expect(ignoredText).toContain('1 commande ignorée');
      expect(dialogText).toContain(unsent.number);
      expect(res.count).toBe(3);
      expect(pdf?.pages).toBe(3);
      expect(res.skipped.map((s) => `${s.orderNumber} ${s.code}`)).toEqual([`${unsent.number} SHIPMENT_NOT_CREATED`]);
      expect(printed).toEqual([true, true, true, false]);
    },
  );

  wfCase(
    {
      id: 'DLV-039', area: 'delivery', kind: 'workflow', title: 'Order slip (« Imprimer ») of an order sent to a courier',
      factors: { courier: 'Yalidine (fake)', delivery: 'office', documents: 'order slip', event: 'print the order' },
      steps: ['Send a confirmed office order with Yalidine', 'On the order page press « Imprimer »', 'Open the PDF of the slip'],
      expected: 'The slip is a PDF named after the order number; it carries the order number, the customer and the amounts (delivery fee 250 DA, total 3 250 DA).',
      spec: 'docs/specs/03-functional-modules.md ORD (print the order); docs/implementation/api-contract.md GET /orders/:id/print',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, office: true, officeId: w.yalOffice.id, name: 'Bon Commande' });
      await send(request, a, created.id, w.yal.id);
      const r = await apiCall<{ url: string; fileName: string; size: number }>(request, a, 'GET', `/orders/${created.id}/print?withPrices=true&lang=fr`);
      rec.seen(`bon de commande → ${err(r)} · ${r.data?.fileName} · ${r.data?.size} octets`);
      const pdf = await pdfPages(request, r.data.url);
      const lines = await pdfText(request, r.data.url);
      const text = lines.join(' / ');
      rec.seen(`PDF: ${pdf.pages} page(s) ${pdf.mm.join(', ')} mm · texte: « ${text.slice(0, 420)} »`);
      const page = await ui(browser, a);
      await openOrder(page, created.id);
      await page.getByTestId('print-order').click();
      await page.waitForURL(/\/print/, { timeout: 30_000 });
      await expect(page.locator('main, body').first()).toContainText(created.number, { timeout: 60_000 });
      rec.seen(`écran d'impression: « ${(await mainText(page, 400)).slice(0, 320)} »`);
      await rec.shot(page, 'print-screen');
      const digits = text.replace(/[\s  ]/g, '');
      expect(r.data.fileName).toBe(`${created.number}.pdf`);
      expect(pdf.pages).toBeGreaterThanOrEqual(1);
      expect(text).toContain(created.number);
      expect(text).toContain('Bon Commande');
      expect(digits).toContain('3250DA');
      expect(digits).toContain('250DA');
    },
  );

  // =================================================================================================================
  // Public tracking page
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-040', area: 'delivery', kind: 'workflow', title: 'Public tracking page: created → failed → returned, courier name shown, no customer data, unknown link',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home', publicPage: 'statuses shown, courier name shown, customer data', event: 'created, then failed, then returned; an unknown link' },
      steps: ['Send a confirmed order; open its public link (no login)', 'Mark the delivery failed; reload the public page', 'Mark the parcel returned; reload', 'Open a link that does not exist'],
      expected: 'The page shows the shop, the order number, the courier under the name typed by the merchant, the tracking number and the status in words: « Créée », then « Échec », then « Retournée » (« Le colis est retourné au vendeur. »). It never shows the customer\'s name, phone or address. An unknown link shows « Colis introuvable ».',
      spec: 'docs/specs/03-functional-modules.md DLV-08 (public tracking page: mapped timeline only, no customer data); 13-acceptance-tests.md AT-DLV-11',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, name: 'Suivi Public' });
      const p = await send(request, a, created.id, w.noest.id);
      const page = await ui(browser, a);
      const seenTexts: string[] = [];
      const read = async (name: string, status: string, shot: string) => {
        const t = await openTracking(page, p, status);
        seenTexts.push(t);
        rec.seen(`[${name}] « ${t.slice(0, 330)} »`);
        await rec.shot(page, shot);
      };
      await read('créée', 'sent', 'created');
      await mark(request, a, p.id, 'mark-failed', { reason: 'address' });
      await read('échec', 'failed', 'failed');
      await mark(request, a, p.id, 'mark-returned', { restoreStock: true });
      await read('retournée', 'returned', 'returned');
      const phone = created.clientPhone;
      const spaced = phone.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4');
      const all = seenTexts.join(' ');
      const leaks = [['nom du client', 'Suivi Public'], ['téléphone', phone], ['téléphone', spaced], ['adresse', 'Cité 500 logements']].filter(([, v]) => all.toLowerCase().includes(v!.toLowerCase())).map(([k]) => k);
      rec.seen(`données du client sur la page: ${leaks.length ? leaks.join(', ') : 'aucune'} · montant de la commande affiché: ${/3\s?400/.test(all) ? 'oui' : 'non'}`);
      const unknown = await openTracking(page, { publicTrackingUrl: 'http://localhost:3010/s/lien-inconnu-wf-0000' }, 'not_found');
      rec.seen(`lien inconnu: « ${unknown.slice(0, 160)} »`);
      await rec.shot(page, 'unknown-link');
      for (const t of seenTexts) {
        expect(t.toLowerCase()).toContain('noest express');
        expect(t).toContain(p.trackingNumber!);
        expect(t).toContain(created.number);
      }
      expect(seenTexts[0]).toContain('Votre colis est enregistré chez le transporteur.');
      expect(seenTexts[1]).toContain('ÉCHEC');
      expect(seenTexts[2]).toContain('Le colis est retourné au vendeur.');
      expect(leaks).toEqual([]);
      expect(unknown).toContain('Colis introuvable');
    },
  );

  // =================================================================================================================
  // Fee grid
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-041', area: 'delivery', kind: 'workflow', title: 'Fee grid: home price against office price, on the quote, on the order and on the grid screen',
      factors: { courier: '—', delivery: 'home and office, Alger (grid: home 400, office 250, return 200)', feeGrid: 'home vs office price', event: 'quote, order created' },
      steps: ['Open « Grille des frais » and read the line of Alger', 'Ask the fee for a home delivery and for an office delivery to Alger', 'Create one order of each kind and open their pages'],
      expected: 'Home 400 DA, office 250 DA: the same amounts on the grid, in the quote and on the two orders, whose pages say « GRILLE ALGER · DOMICILE 400 » and « GRILLE ALGER · BUREAU 250 ».',
      spec: 'docs/specs/04-business-rules.md §4 (deliveryFee = grid[wilaya][home|stopdesk]); 13-acceptance-tests.md AT-ORD-09',
    },
    async ({ browser, request, rec }) => {
      const page = await ui(browser, a);
      await page.goto('/fr/delivery/fees');
      const line = page.locator('tr[data-wilaya="16"]');
      await expect(line).toBeVisible({ timeout: 60_000 });
      await line.scrollIntoViewIfNeeded();
      const inputs = await line.locator('input').evaluateAll((els) => (els as HTMLInputElement[]).filter((e) => e.type !== 'checkbox').map((e) => e.value));
      rec.seen(`grille, ligne Alger: « ${flat(await line.innerText(), 160)} » · champs: ${JSON.stringify(inputs)} · source ${await line.getAttribute('data-source')}`);
      await rec.shot(page, 'fee-grid');
      const qh = await quote(request, a, 16, false, 3000);
      const qo = await quote(request, a, 16, true, 3000);
      const oh = await newOrder(request, a, { productId: w.product.id, name: 'Frais Domicile' });
      const oo = await newOrder(request, a, { productId: w.product.id, office: true, name: 'Frais Bureau' });
      rec.seen(`devis: domicile ${qh.fee} (${qh.reason}) · bureau ${qo.fee} (${qo.reason}) || commandes: domicile ${oh.deliveryFee} « ${oh.feeExplanation} » total ${oh.total} · bureau ${oo.deliveryFee} « ${oo.feeExplanation} » total ${oo.total}`);
      const texts: string[] = [];
      for (const [o, shot] of [[oh, 'order-home'], [oo, 'order-office']] as const) {
        await openOrder(page, o.id);
        texts.push(flat(await page.locator('main').first().innerText(), 4000));
        rec.seen(`page commande ${o.number}: « ${texts.at(-1)!.match(/FRAIS DE LIVRAISON.{0,90}/)?.[0] ?? '?'} »`);
        await rec.shot(page, shot);
      }
      expect([qh.fee, qo.fee]).toEqual([400, 250]);
      expect([oh.deliveryFee, oo.deliveryFee, oh.total, oo.total]).toEqual([400, 250, 3400, 3250]);
      expect(inputs.slice(0, 3)).toEqual(['400', '250', '200']);
      expect(texts[0]).toContain('GRILLE ALGER · DOMICILE 400');
      expect(texts[1]).toContain('GRILLE ALGER · BUREAU 250');
    },
  );

  wfCase(
    {
      id: 'DLV-042', area: 'delivery', kind: 'workflow', title: 'Free delivery from 5 000 DA: home only, never at the office',
      factors: { courier: '—', delivery: 'home and office, Alger', feeGrid: 'free-delivery threshold 5 000 DA', event: 'orders of 3 000 DA and 6 000 DA' },
      steps: ['Ask the fee for a home order of 3 000 DA, a home order of 6 000 DA and an office order of 6 000 DA', 'Create the home and the office order of 6 000 DA', 'Open their pages'],
      expected: 'Home 3 000 DA: 400 DA. Home 6 000 DA: delivery offered (0 DA), the page says « OFFERTE » and the total is 6 000 DA. Office 6 000 DA: the office price 250 DA is still due (total 6 250 DA).',
      spec: 'docs/specs/04-business-rules.md §4 (free delivery is a home-delivery rule; a stop-desk order always pays); 13-acceptance-tests.md AT-ORD-09',
    },
    async ({ browser, request, rec }) => {
      const q = [await quote(request, a, 16, false, 3000), await quote(request, a, 16, false, 6000), await quote(request, a, 16, true, 6000)];
      rec.seen(`devis: domicile 3 000 → ${q[0]!.fee} (${q[0]!.reason}) · domicile 6 000 → ${q[1]!.fee} (${q[1]!.reason}, offerte dès ${q[1]!.freeFrom}) · bureau 6 000 → ${q[2]!.fee} (${q[2]!.reason})`);
      const home = await newOrder(request, a, { productId: w.product.id, quantity: 2, name: 'Offerte Domicile' });
      const office = await newOrder(request, a, { productId: w.product.id, quantity: 2, office: true, name: 'Offerte Bureau' });
      rec.seen(`commandes: domicile frais ${home.deliveryFee} « ${home.feeExplanation} » total ${home.total} · bureau frais ${office.deliveryFee} « ${office.feeExplanation} » total ${office.total}`);
      const page = await ui(browser, a);
      const texts: string[] = [];
      for (const [o, shot] of [[home, 'order-home-free'], [office, 'order-office-paid']] as const) {
        await openOrder(page, o.id);
        texts.push(flat(await page.locator('main').first().innerText(), 4000));
        rec.seen(`page commande ${o.number}: « ${texts.at(-1)!.match(/FRAIS DE LIVRAISON.{0,110}/)?.[0] ?? '?'} »`);
        await rec.shot(page, shot);
      }
      expect(q.map((x) => x.fee)).toEqual([400, 0, 250]);
      expect([home.deliveryFee, home.total, office.deliveryFee, office.total]).toEqual([0, 6000, 250, 6250]);
      expect(texts[0]).toContain('OFFERTE');
      expect(texts[1]).toContain('GRILLE ALGER · BUREAU 250');
    },
  );

  wfCase(
    {
      id: 'DLV-043', area: 'delivery', kind: 'workflow', title: 'A wilaya switched off in the grid is not served: no fee, no order',
      factors: { courier: '—', delivery: 'home, Illizi (33) — switched off in the grid', feeGrid: 'inactive wilaya', event: 'quote, order created' },
      steps: ['Open « Grille des frais » and read the line of Illizi (switched off)', 'Ask the fee for Illizi', 'Try to create an order to Illizi'],
      expected: 'The quote says the wilaya is not served and the order is refused (wilaya not served); nothing is created. The grid shows the line as inactive.',
      spec: 'docs/specs/04-business-rules.md §4 (isActive = false ⇒ not served); 13-acceptance-tests.md AT-ORD-09 (WILAYA_NOT_SERVED)',
    },
    async ({ browser, request, rec }) => {
      const q = await quote(request, a, 33, false, 3000);
      const count = async () => ((await apiCall<unknown[]>(request, a, 'GET', '/orders?q=Wilaya%20Fermee&pageSize=25')).data ?? []).length;
      const before = await count();
      const r = await tryOrder(request, a, { productId: w.product.id, wilayaId: 33, name: 'Wilaya Fermee' });
      rec.seen(`devis Illizi: frais ${q.fee} · desservie: ${q.wilayaServed} (${q.reason}) · créer la commande → ${err(r)} · commandes à ce nom: ${before} → ${await count()}`);
      const page = await ui(browser, a);
      await page.goto('/fr/delivery/fees');
      const line = page.locator('tr[data-wilaya="33"]');
      await expect(line).toBeVisible({ timeout: 60_000 });
      await line.scrollIntoViewIfNeeded();
      const sw = line.getByRole('switch');
      const active = (await sw.count()) ? await sw.first().isChecked() : null;
      rec.seen(`grille, ligne Illizi: « ${flat(await line.innerText(), 160)} » · interrupteur « active »: ${active === null ? 'introuvable' : active ? 'ON' : 'OFF'}`);
      await rec.shot(page, 'fee-grid-inactive');
      expect(q.wilayaServed).toBe(false);
      expect(r.status).toBe(422);
      expect((r.error as { code?: string } | undefined)?.code).toBe('WILAYA_NOT_SERVED');
      expect(await count()).toBe(before);
      expect(active).toBe(false);
    },
  );

  wfCase(
    {
      id: 'DLV-044', area: 'delivery', kind: 'workflow', title: 'Fee quoted against fee on the order; a fee changed by an admin; a later change of the grid',
      factors: { courier: 'none', delivery: 'home, Alger', feeGrid: 'fee quoted vs fee on the order; admin override; grid changed afterwards (400 → 500)', event: 'quote, order created, grid edited' },
      steps: ['Ask the fee for a home order to Alger, then create the order', 'Create a second order with the fee changed by hand to 900 DA (owner)', 'Change the grid: Alger home 500 DA; ask the fee again; read the first order again', 'Put the grid back to 400 DA'],
      expected: 'The order carries exactly the quoted fee (400 DA). The fee typed by the owner is kept (900 DA) and the page says it was modified. After the grid change a new quote is 500 DA. (What the grid change does to the order already created is recorded, no rule asserted.)',
      spec: 'docs/specs/04-business-rules.md §4 (grid price; Admin+ may override per order); 13-acceptance-tests.md AT-ORD-09 (Admin override saved)',
    },
    async ({ browser, request, rec }) => {
      const b = w.b;
      const q1 = await quote(request, b, 16, false, 3000);
      const first = await newOrder(request, b, { productId: w.bProduct.id, name: 'Frais Devis' });
      const forced = await newOrder(request, b, { productId: w.bProduct.id, deliveryFee: 900, name: 'Frais Modifie' });
      rec.seen(`devis ${q1.fee} · commande ${first.number}: frais ${first.deliveryFee} « ${first.feeExplanation} » · commande ${forced.number} (frais saisi 900): frais ${forced.deliveryFee} « ${forced.feeExplanation} » total ${forced.total}`);
      let q2: Awaited<ReturnType<typeof quote>>;
      let later: Order;
      try {
        const put = await apiCall(request, b, 'PUT' as 'POST', '/delivery/fees/16', { homePrice: 500, stopdeskPrice: 250, returnPrice: 200, freeAbove: 5000, isActive: true });
        q2 = await quote(request, b, 16, false, 3000);
        later = await orderOf(request, b, first.id);
        rec.seen(`grille Alger domicile → 500 (${err(put)}) · nouveau devis ${q2.fee} · la commande déjà créée garde ${later.deliveryFee} DA (total ${later.total})`);
      } finally {
        await apiCall(request, b, 'PUT' as 'POST', '/delivery/fees/16', { homePrice: 400, stopdeskPrice: 250, returnPrice: 200, freeAbove: 5000, isActive: true });
      }
      const page = await ui(browser, b);
      await openOrder(page, forced.id);
      const text = flat(await page.locator('main').first().innerText(), 4000);
      rec.seen(`page commande ${forced.number}: « ${text.match(/FRAIS DE LIVRAISON.{0,110}/)?.[0] ?? '?'} »`);
      await rec.shot(page, 'order-fee-modified');
      expect(first.deliveryFee).toBe(q1.fee);
      expect(q1.fee).toBe(400);
      expect([forced.deliveryFee, forced.total]).toEqual([900, 3900]);
      expect(text).toContain('900 (MODIFIÉ)');
      expect(q2.fee).toBe(500);
    },
  );

  wfCase(
    {
      id: 'DLV-045', area: 'delivery', kind: 'workflow', title: 'Courier cost against customer fee: the customer always pays the grid, the courier price is only a cost',
      factors: { courier: 'EcoTrack « Noest Express » (fake; Alger office 550 DA) — default courier ZR Express (Alger home 700 DA)', delivery: 'office, Alger (customer pays 250 DA)', feeGrid: 'courier cost vs customer fee', event: 'grid screen, order sent' },
      steps: ['Open « Grille des frais »: the line of Alger shows the customer prices and the cost of the default courier', 'Send a confirmed office order with « Noest Express »', 'Open the order page'],
      expected: 'The grid shows the default courier\'s price (700 DA) next to the customer prices without changing them. On the order the customer fee stays 250 DA and the courier price (550 DA) is shown apart as « Coût transporteur ».',
      spec: 'docs/specs/04-business-rules.md §4 (D15: the customer pays the grid; courier rates are a cost, informational)',
    },
    async ({ browser, request, rec }) => {
      const page = await ui(browser, a);
      await page.goto('/fr/delivery/fees');
      const line = page.locator('tr[data-wilaya="16"]');
      await expect(line).toBeVisible({ timeout: 60_000 });
      await line.scrollIntoViewIfNeeded();
      const lineText = flat(await line.innerText(), 160);
      rec.seen(`grille, ligne Alger: « ${lineText} » · en-tête: « ${(await mainText(page, 500)).slice(0, 170)} »`);
      await rec.shot(page, 'fee-grid');
      const q = await quote(request, a, 16, true, 3000);
      const created = await newOrder(request, a, { productId: w.product.id, office: true, officeId: w.ecoOffice.id, name: 'Cout Transporteur' });
      await send(request, a, created.id, w.noest.id);
      const o = await orderOf(request, a, created.id);
      rec.seen(`devis bureau: frais ${q.fee}, coût transporteur annoncé ${q.courierCost} · commande: frais client ${o.deliveryFee}, coût transporteur ${o.courierCost}, total ${o.total}`);
      const view = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view.delivery.slice(0, 220)} »`);
      await rec.shot(page, 'order-page');
      expect(lineText).toContain('700 DA');
      expect([o.deliveryFee, o.courierCost, o.total]).toEqual([250, 550, 3250]);
      expect(view.delivery).toContain('FRAIS CLIENT 250 DA');
      expect(view.delivery).toContain('COÛT TRANSPORTEUR 550 DA');
    },
  );

  // =================================================================================================================
  // Messages to the customer
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-046', area: 'delivery', kind: 'workflow', title: 'The customer is told in his conversation: shipped, delivery failed, out for delivery, delivered',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home', event: 'sent → failed → retry (out for delivery) → delivered', follows: 'customer notification in the conversation of the order' },
      steps: ['A customer writes to the shop page; create his order tied to that conversation', 'Send it, mark the delivery failed (unreachable), ask a new attempt, mark it delivered', 'Open the conversation'],
      expected: 'The conversation receives four messages from the shop: « Votre commande #… est en route · suivi … », « La livraison de #… n\'a pas abouti (…). Nous vous recontactons. », « Votre colis #… est en cours de livraison aujourd\'hui. », « Votre commande #… a été livrée. Merci ! ».',
      spec: 'docs/specs/03-functional-modules.md DLV-04, MSG-06, UX-075 (customer told at sent / out for delivery / delivered / failed)',
    },
    async ({ browser, request, rec }) => {
      if (!w.channelId) {
        rec.blocked(`The fake Facebook page of the shop could not be connected in this run (${w.channelError}): no conversation to read.`);
        return;
      }
      const conv = await customerConversation(request, a, w.channelId);
      const created = await newOrder(request, a, { productId: w.product.id, conversationId: conv.id, name: 'Client Informe' });
      const p = await send(request, a, created.id, w.noest.id);
      await mark(request, a, p.id, 'mark-failed', { reason: 'unreachable' });
      const retry = await parcelAction(request, a, p.id, 'retry-delivery', { note: 'Rappeler avant de passer' });
      await waitParcel(request, a, p.id, (x) => x.status !== 'failed', 30_000).catch(() => undefined);
      await mark(request, a, p.id, 'mark-delivered');
      const num = created.number.replace('CMD-', '');
      const texts = await until(() => sentToCustomer(request, a, conv.id), (t) => t.filter((x) => x.includes(num)).length >= 4, { timeoutMs: 45_000 });
      rec.seen(`relance → ${err(retry)} · colis ${(await parcelOf(request, a, p.id)).status} · commande liée à la conversation: ${created.number}`);
      rec.seen(`messages de la boutique dans la conversation (${texts.length}): ${texts.map((m) => `« ${m.slice(0, 200)} »`).join(' ') || 'aucun'}`);
      const page = await ui(browser, a);
      await page.goto(`/fr/inbox/${conv.id}`);
      await expect(page.locator('main')).toContainText(/Salam/, { timeout: 60_000 });
      rec.seen(`écran conversation: « ${(await mainText(page, 2500)).slice(-600)} »`);
      await rec.shot(page, 'conversation');
      const all = texts.join(' ');
      rec.seen(`texte « Votre commande #… a été livrée. Merci ! » envoyé: ${all.includes('a été livrée') ? 'oui' : 'NON'} · question d'avis « est bien livrée. Comment s'est passée votre expérience ? » envoyée: ${all.includes('est bien livrée') ? 'oui' : 'non'}`);
      expect(all).toContain('est en route');
      expect(all).toContain('n\'a pas abouti');
      expect(all).toContain('est en cours de livraison aujourd\'hui');
      expect(all).toContain('a été livrée');
    },
  );

  // =================================================================================================================
  // More combinations of the existing workflows
  // =================================================================================================================
  wfCase(
    {
      id: 'DLV-047', area: 'delivery', kind: 'workflow', title: 'Office delivery with a courier that has offices, no office chosen: send refused until one is chosen',
      factors: { courier: 'Yalidine (fake; has a list of offices)', delivery: 'office — no office chosen on the order', event: 'send one — refused: office missing; then sent with an office', follows: 'order status, send dialog, public tracking page' },
      steps: ['Create a confirmed office order to Alger without choosing an office', 'Send it with Yalidine', 'Open the order page and the send dialog, choose Yalidine', 'Send again with an office of Yalidine in Alger'],
      expected: 'The first send is refused: the office is required for this courier; nothing is created and the order stays « Confirmée » / « Non envoyée ». With an office chosen the parcel is created, the order becomes « Expédiée » and the public page says « Bureau ».',
      spec: 'docs/specs/06-api.md (POST /orders/:id/shipments: office required when the courier has offices); docs/specs/03-functional-modules.md DLV-09',
    },
    async ({ browser, request, rec }) => {
      const created = await newOrder(request, a, { productId: w.product.id, office: true, name: 'Bureau Manquant' });
      const r1 = await trySend(request, a, created.id, w.yal.id);
      const o1 = await orderOf(request, a, created.id);
      rec.seen(`envoi sans bureau → ${err(r1)} · ${st(o1)} · colis ${o1.shipments.length}`);
      const page = await ui(browser, a);
      await openOrder(page, created.id);
      await page.getByTestId('send-to-courier').click();
      const dlg = page.getByTestId('send-dialog');
      await expect(dlg).toBeVisible();
      await dlg.getByRole('radio', { name: /Yalidine/ }).first().click();
      rec.seen(`dialogue d'envoi (Yalidine choisi): « ${flat(await dlg.innerText(), 700).slice(0, 520)} »`);
      await rec.shot(page, 'send-dialog');
      await page.keyboard.press('Escape');
      const p = await send(request, a, created.id, w.yal.id, { stopdeskId: w.yalOffice.id });
      const o2 = await orderOf(request, a, created.id);
      rec.seen(`envoi avec le bureau « ${w.yalOffice.name} »: ${pt(p)} · ${st(o2)} · bureau sur la commande: ${o2.address.stopdeskName}`);
      const view = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 110)} »`);
      await rec.shot(page, 'order-page');
      const pub = await openTracking(page, p);
      rec.seen(`page de suivi publique: « ${pub.slice(0, 160)} »`);
      await rec.shot(page, 'tracking-page');
      expect(r1.status).toBe(422);
      expect(Object.keys((r1.error as { fields?: Record<string, string> } | undefined)?.fields ?? {})).toContain('stopdeskId');
      expect(`${o1.status}/${o1.deliveryStatus}/${o1.shipments.filter((s) => s.status !== 'failed').length}`).toBe('confirmed/not_sent/0');
      expect(p.status).toBe('sent');
      expect(`${o2.status}/${o2.deliveryStatus}`).toBe('shipped/sent');
      expect(view.head).toContain('EXPÉDIÉE');
      expect(pub).toMatch(/BUREAU/i);
    },
  );

  wfCase(
    {
      id: 'DLV-048', area: 'delivery', kind: 'workflow', title: 'Returned parcel, goods damaged and NOT put back in stock: the return fee is still charged',
      factors: { courier: 'EcoTrack « Noest Express » (fake)', delivery: 'home, Alger (return price 200 DA)', event: 'failed (damaged) → returned, stock NOT given back', follows: 'order status, stock, cash register (return fee), order page' },
      steps: ['Create a product with 10 in stock and a confirmed order of 2 units; send it', 'Mark the delivery failed: damaged', '« Marquer retournée » WITHOUT putting the goods back in stock', 'Open the order page; read the stock and the cash register'],
      expected: 'The order becomes « Retournée »; the 2 units are not put back (the stock stays 8, no return movement); the return fee of the grid (200 DA) is written on the order and as one expense in the cash register. The page does not say « stock réintégré ».',
      spec: 'docs/specs/04-business-rules.md §3 (returned: stock restored only on « return received »), §4 (return price)',
    },
    async ({ browser, request, rec }) => {
      const pr = await product(request, a, 'Parfum Casse', 3000, 10);
      const created = await newOrder(request, a, { productId: pr.id, quantity: 2, name: 'Retour Casse' });
      const p = await send(request, a, created.id, w.noest.id);
      await mark(request, a, p.id, 'mark-failed', { reason: 'damaged' });
      const r = await parcelAction(request, a, p.id, 'mark-returned', { restoreStock: false });
      const o = await orderOf(request, a, created.id);
      const stock = await stockOf(request, a, pr.id);
      const moves = await movementsOf(request, a, pr.id);
      const cash = await until(() => cashOf(request, a, o.number), (x) => x.length > 0, { timeoutMs: 15_000 });
      rec.seen(`marquer retournée sans remise en stock → ${err(r)} · ${st(o)} · frais de retour ${o.returnFee} · stock ${stock} · mouvements: ${moves.join(', ')} · caisse: ${cash.join(' | ') || 'aucune ligne'}`);
      const page = await ui(browser, a);
      const view = await openOrder(page, created.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 280)} »`);
      await rec.shot(page, 'order-page');
      expect(r.status, err(r)).toBeLessThan(300);
      expect(`${o.status}/${o.deliveryStatus}`).toBe('returned/returned');
      expect(stock).toBe(8);
      expect(moves.filter((m) => m.startsWith('return/'))).toHaveLength(0);
      expect(o.returnFee).toBe(200);
      expect(cash).toEqual(['expense/shipping/200']);
      expect(view.delivery).toContain('FRAIS DE RETOUR 200 DA');
      expect(view.delivery).not.toContain('stock réintégré');
    },
  );

  wfCase(
    {
      id: 'DLV-049', area: 'delivery', kind: 'workflow', title: 'Delivered with an advance already paid: only the rest is collected at delivery',
      factors: { courier: 'ZR Express (fake)', delivery: 'home', event: 'courier status: delivered', follows: 'payment: advance 1 000 DA + cash on delivery of the rest, cash register, parcel amount to collect' },
      steps: ['Create a confirmed order of 3 400 DA with an advance of 1 000 DA already paid', 'Send it with ZR Express: read the amount the courier must collect', 'Mark the parcel delivered', 'Open the order page; read the payments and the cash register'],
      expected: 'The courier is asked to collect the rest only (2 400 DA). At delivery the order becomes « Payée » with 3 400 DA paid in all: the payment made at delivery is 2 400 DA and the cash register line « livrée (COD) » is 2 400 DA — the advance is not counted twice.',
      spec: 'docs/specs/04-business-rules.md §1.4 (COD: the remaining amount is collected at delivery), §3',
    },
    async ({ browser, request, rec }) => {
      const made = await tryOrder(request, a, { productId: w.product.id, amountPaid: 1000, name: 'Avance Payee' });
      rec.seen(`commande avec avance de 1 000 DA → ${err(made)}${made.data ? ` · ${st(made.data)} · reste ${made.data.remaining}` : ''}`);
      expect(made.status, err(made)).toBeLessThan(300);
      const p = await send(request, a, made.data.id, w.zr.id);
      rec.seen(`colis: montant à encaisser par le transporteur ${p.codAmount}`);
      await mark(request, a, p.id, 'mark-delivered');
      const o = await orderOf(request, a, made.data.id);
      const rows = (await apiCall<{ type: string; amount: number; description: string }[]>(request, a, 'GET', '/cash?pageSize=100')).data.filter((c) => (c.description ?? '').includes(o.number));
      rec.seen(`${st(o)} · paiements: ${JSON.stringify(o.payments.map((x) => ({ montant: x.amount, àLaLivraison: !!x.collectedAtDelivery })))} · caisse: ${rows.map((c) => `${c.type} ${c.amount} « ${c.description} »`).join(' | ') || 'aucune ligne'}`);
      const page = await ui(browser, a);
      const view = await openOrder(page, o.id);
      rec.seen(`page commande: « ${view.head} » · « ${view.delivery.slice(0, 260)} »`);
      await rec.shot(page, 'order-page');
      expect(made.data.remaining).toBe(2400);
      expect(p.codAmount).toBe(2400);
      expect(`${o.status}/${o.paymentStatus}/${o.amountPaid}`).toBe('delivered/paid/3400');
      expect(o.payments.filter((x) => x.collectedAtDelivery).map((x) => x.amount)).toEqual([2400]);
      expect(rows.filter((c) => c.description.includes('(COD)')).map((c) => c.amount)).toEqual([2400]);
      expect(view.delivery).toMatch(/COD encaissé 2\s?400 DA/);
    },
  );
});
