// The website endpoint the mobile app uses to send the Mobile Money prompt for an order it has placed with place_order.
const { sql, admin, createClient, URL_, KEY } = require('./lib.cjs');
const BASE = process.env.TEST_BASE_URL ?? process.env.CHECKOUT_TEST_BASE_URL ?? 'http://localhost:3100';
let failures = 0;
const assert = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } else console.log('ok -', m); };
const anon = createClient(URL_, KEY, { auth: { persistSession: false } });
const start = (body) => fetch(`${BASE}/api/payments/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

(async () => {
  sql("update public.delivery_options set fee_ghs = 20 where id = 'standard'");
  const { data: order, error } = await anon.rpc('place_order', {
    p_customer: { adult_confirmed: true, name: 'Kofi Mensah', phone: '024 123 4567', area: 'East Legon' },
    p_delivery_option: 'standard', p_payment: { method: 'momo', network: 'mtn', wallet: '024 765 4321' },
    p_items: [{ slug: 'argan-hair-oil', quantity: 1 }], p_is_gift: false,
  }).single();
  assert(!error && order.order_token, 'the app places an order straight from the phone');

  let r = await start({ orderToken: 'nope', network: 'mtn', wallet: '0247654321' });
  assert(r.status === 400 && (await r.json()).kind === 'failed', 'a malformed order token is refused');
  r = await start({ orderToken: order.order_token, network: 'visa', wallet: '0247654321' });
  assert(r.status === 400, 'only Mobile Money networks are accepted');
  r = await start({ orderToken: order.order_token, network: 'mtn', wallet: '12' });
  assert(r.status === 400, 'and a real wallet number');
  r = await start({ orderToken: '00000000-0000-4000-8000-000000000001', network: 'mtn', wallet: '0247654321' });
  assert(r.status === 409, 'an order that does not exist is refused');

  r = await start({ orderToken: order.order_token, network: 'mtn', wallet: '0247654321' });
  const body = await r.json();
  assert(r.ok && body.kind === 'requested', 'an unpaid order gets a payment prompt');
  const amount = sql(`select p.amount_ghs from public.payments p join public.orders o on o.id = p.order_id where o.order_number = '${order.order_number}' order by p.created_at desc limit 1`);
  assert(Number(amount) === Number(order.total_ghs), 'for the amount the database priced, never one sent by the phone');

  const ref = sql(`select p.provider_reference from public.payments p join public.orders o on o.id = p.order_id where o.order_number = '${order.order_number}' order by p.created_at desc limit 1`);
  const hosted = 'https://checkout.example.test/mobile-order';
  const saved = await admin.rpc('save_payment_checkout', { p_provider: 'test', p_reference: ref, p_url: hosted });
  assert(!saved.error, 'the test hosted session was saved');
  r = await start({ orderToken: order.order_token, resume: true });
  assert(r.ok && (await r.json()).checkoutUrl === hosted && r.headers.get('cache-control') === 'no-store', 'the same order resumes its private hosted session');
  r = await start({ orderToken: '00000000-0000-4000-8000-000000000001', resume: true });
  assert(r.ok && (await r.json()).checkoutUrl === null, 'a different token cannot resume this session');
  await admin.rpc('confirm_payment', { p_provider: 'test', p_reference: ref, p_status: 'succeeded', p_amount_ghs: order.total_ghs });
  r = await start({ orderToken: order.order_token, resume: true });
  assert(r.ok && (await r.json()).checkoutUrl === null, 'a paid order no longer has a session to resume');
  r = await start({ orderToken: order.order_token, network: 'mtn', wallet: '0247654321' });
  assert(r.status === 409, 'a paid order does not get another prompt');

  // Current checkout sends no network or number: the shopper chooses on the payment partner's page.
  const place = (p_payment) => anon.rpc('place_order', {
    p_customer: { adult_confirmed: true, name: 'Kofi Mensah', phone: '024 123 4567', area: 'East Legon' },
    p_delivery_option: 'standard', p_payment, p_items: [{ slug: 'argan-hair-oil', quantity: 1 }], p_is_gift: false,
  }).single();
  const open = await place({ method: 'momo' });
  assert(!open.error, 'an order can be placed without a network or number');
  assert(!!(await place({ method: 'momo', network: 'mtn' })).error && !!(await place({ method: 'momo', wallet: '0247654321' })).error, 'but not with only one of them');
  r = await start({ orderToken: open.data.order_token, method: 'momo' });
  assert(r.ok && (await r.json()).kind === 'requested', 'and its payment starts without them');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll mobile payment endpoint checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
