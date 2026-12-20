// Smoke case: proves the servers, the helpers and the kit work together. Not part of the matrix areas.
import { test } from '@playwright/test';
import { getOrder, seedOrder, seedProduct, setStatus, shopOwner } from '../e2e/support/m5-orders';
import { getProduct } from '../e2e/support/m2';
import type { Account } from '../e2e/support/m1';
import { expect, userPage, wfCase } from './support/kit';

// no serial mode: cases are independent
test.describe('Smoke', () => {
  let owner: Account;
  test.beforeAll(async ({ request }) => {
    owner = await shopOwner(request, 'wfsmoke');
  });

  wfCase(
    {
      id: 'SMK-001', area: 'smoke', kind: 'workflow', title: 'Manual order, home delivery, in stock: new then confirmed',
      factors: { source: 'manual', delivery: 'home', product: 'simple', stock: 'in stock (30)', autoSend: 'off', path: 'new → confirmed' },
      steps: ['Create a product with 30 in stock', 'Create an order of 2 units by hand, home delivery', 'Confirm the order', 'Open the order page'],
      expected: 'The order is « Confirmée »; the stock goes from 30 to 28; the order page shows the status « Confirmée ».',
      spec: 'docs/specs/04-business-rules.md (order status matrix, stock side effects)',
    },
    async ({ browser, request, rec }) => {
      const product = await seedProduct(request, owner, 'Parfum Smoke', 4700, 30);
      const order = await seedOrder(request, owner, { productId: product.id, quantity: 2 });
      await setStatus(request, owner, order.id, 'confirmed');
      const after = await getOrder(request, owner, order.id);
      const stock = (await getProduct(request, owner, product.id)) as { stock: number };
      rec.seen(`order ${after.number}: status=${after.status}; stock=${stock.stock}`);
      const page = await userPage(browser, owner);
      await page.goto(`/fr/orders/${order.id}`);
      await expect(page.getByText(after.number).first()).toBeVisible({ timeout: 30_000 });
      await rec.shot(page, 'order-page');
      expect(after.status).toBe('confirmed');
      expect(stock.stock).toBe(28);
      await expect(page.getByText('Confirmée').first()).toBeVisible();
    },
  );
});
