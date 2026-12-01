const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { admin, sql } = require('./lib.cjs');

const base = process.env.TEST_BASE_URL ?? process.env.CHECKOUT_TEST_BASE_URL ?? 'http://localhost:3100';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const phone = `024${String(Date.now()).slice(-7)}`;
    const page = await browser.newPage();
    await page.goto(base + '/products/gentle-baby-wash-shampoo');
    await page.getByRole('button', { name: '200 ml', exact: true }).click();
    await page.getByRole('button', { name: 'Add to bag' }).click();
    await page.goto(base + '/checkout');
    await page.getByLabel(/accept the Terms of Service/).check();
    await page.getByLabel('Full name').fill('Checkout Recovery Test');
    await page.getByLabel('Phone number').fill(phone);
    await page.getByLabel('Location', { exact: true }).fill('Osu');
    await page.getByRole('radio', { name: /Same day/ }).check();
    await page.getByLabel('Wallet number').fill(phone);
    assert.equal(await page.getByLabel('Promo code').count(), 0, 'checkout has no promo code field');
    await page.getByRole('button', { name: 'Pay with MTN MoMo' }).click();
    await page.getByText('Check your phone', { exact: true }).waitFor();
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
