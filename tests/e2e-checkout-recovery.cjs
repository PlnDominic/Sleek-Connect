const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { admin, sql } = require('./lib.cjs');

const base = process.env.TEST_BASE_URL ?? process.env.CHECKOUT_TEST_BASE_URL ?? 'http://localhost:3100';
const out = process.argv[2] ?? 'tests/.output';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const phone = `024${String(Date.now()).slice(-7)}`;
    // Price every delivery option the same, so the order totals GH₵ 80 whichever option checkout picks. The web server keeps the
    // checkout page it built with an earlier suite's delivery settings (Standard at GH₵ 20), so it may offer Standard even though
    // this fresh database has only Same day priced, and the database then refuses the order.
    sql("update public.delivery_options set fee_ghs = 30");
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(base + '/products/gentle-baby-wash-shampoo');
    await page.getByRole('button', { name: '200 ml', exact: true }).click();
    await page.getByRole('button', { name: 'Add to bag' }).click();
    await page.goto(base + '/checkout');
    await page.getByLabel(/accept the Terms of Service/).check();
    await page.getByLabel('Full name').fill('Checkout Recovery Test');
    await page.getByLabel('Phone number').fill(phone);
    await page.getByLabel('Location', { exact: true }).fill('Osu');
    assert.equal(await page.getByLabel('Promo code').count(), 0, 'checkout has no promo code field');
    await page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
    // Either the order is placed and waits for payment, or checkout says why it wasn't: report that message instead of timing out.
    const waiting = page.locator('aside:visible').getByRole('status').filter({ hasText: 'Waiting for payment' });
    const refused = page.locator('aside:visible').getByRole('alert');
    try {
      await waiting.or(refused).first().waitFor();
    } catch (error) {
      await page.screenshot({ path: `${out}/checkout-recovery-stuck.png`, fullPage: true });
      console.error('summary after Continue to payment:', (await page.locator('aside').first().textContent())?.replace(/\s+/g, ' '));
      throw error;
    }
    if (await refused.count()) {
      await page.screenshot({ path: `${out}/checkout-recovery-refused.png`, fullPage: true });
      throw new Error(`checkout refused the order: ${(await refused.first().textContent())?.trim()}`);
    }
    const orderId = sql(`select id from public.orders where phone = '${phone}'`);
    assert.match(orderId, /^[0-9a-f-]{36}$/);
    assert.equal(sql(`select amount_ghs from public.payments where order_id = '${orderId}'`), '80.00');
    const reference = sql(`select provider_reference from public.payments where order_id = '${orderId}'`);
    const failed = await admin.rpc('confirm_payment', { p_provider: 'test', p_reference: reference, p_status: 'failed', p_amount_ghs: 0 });
    assert.ifError(failed.error);
    const check = page.getByRole('link', { name: 'Check payment status' });
    await check.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);

    await check.click();
    await page.getByRole('heading', { name: 'Checking your payment' }).waitFor();
    const paid = await admin.rpc('confirm_payment', { p_provider: 'test', p_reference: reference, p_status: 'succeeded', p_amount_ghs: 80 });
    assert.ifError(paid.error);
    await page.getByRole('button', { name: 'Check payment status' }).click();
    await page.getByText('Confirmed', { exact: true }).first().waitFor();
    console.log('Checkout late payment recovery passed');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
