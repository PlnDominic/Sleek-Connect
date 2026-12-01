import { after } from 'next/server';
import { momoNetworks, type MomoNetwork } from '@sleek/shared';
import { alertStoreNewOrder, dispatchNotifications } from '@/lib/notifications/dispatch';
import { getPaymentProvider } from '@/lib/payments';
import { resumeOrderPayment, startOrderPayment } from '@/lib/payments/start';
import { UUID_PATTERN } from '@/lib/orders';
import { logger, requestId, withRequestId } from '@/lib/observability';
import { clientAddress, rateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { createSupabase } from '@/lib/supabase/server';

/**
 * Starts payment for an order that has already been placed (by the mobile app, or from a web order page): the Mobile Money
 * prompt, or the provider's payment page (`checkoutUrl`) for Mobile Money or card. `place_order` runs from the app with
 * the publishable key; only the payment provider call needs the server. The amount is the one the database priced for
 * the order, never anything sent by the phone, and only an order still waiting for payment is accepted.
 */
export async function POST(request: Request) {
  const id = requestId(request);
  const limit = await rateLimit({ key: `payment-start:${clientAddress(request)}`, limit: 20, windowMs: 10 * 60_000 });
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter, id);

  const body = (await request.json().catch(() => null)) as { orderToken?: unknown; method?: unknown; network?: unknown; wallet?: unknown; resume?: boolean } | null;
  const token = typeof body?.orderToken === 'string' ? body.orderToken : '';
  if (body?.resume === true && UUID_PATTERN.test(token)) {
    const checkoutUrl = await resumeOrderPayment(token);
    return withRequestId(Response.json({ checkoutUrl }, { headers: { 'Cache-Control': 'no-store' } }), id);
  }
  const provider = getPaymentProvider();
  const card = body?.method === 'card';
  const network = momoNetworks.find((n) => n.id === body?.network)?.id as MomoNetwork | undefined;
  const wallet = typeof body?.wallet === 'string' ? body.wallet.replace(/[^\d+]/g, '') : '';
  // A provider with its own payment page asks for the number there, so it is only a pre-fill; a phone prompt needs it.
  const walletOk = wallet.replace(/\D/g, '').length >= 9 && wallet.length <= 16;
  // Sending neither leaves the choice to the payment page. Installed apps still send both, which must then be valid.
  const momoOk = (body?.network === undefined && wallet === '') || (!!network && (walletOk || (provider?.hostedCheckout === true && wallet === '')));
  if (!UUID_PATTERN.test(token) || (card ? !provider?.supportsCard : !momoOk)) {
    return withRequestId(
      Response.json({ kind: 'failed', reason: card ? 'Card payment isn’t available.' : 'Check the Mobile Money network and number.', requestId: id }, { status: 400 }),
      id,
    );
  }

  const { data, error } = await createSupabase().rpc('get_order_status', { p_order_token: token }).maybeSingle();
  if (error) {
    logger.error('payment_start_lookup_failed', error, { requestId: id });
    return withRequestId(Response.json({ kind: 'failed', reason: 'We couldn’t start the payment. Please try again.', requestId: id }, { status: 500 }), id);
  }
  if (!data || data.status !== 'pending_payment') {
    return withRequestId(Response.json({ kind: 'failed', reason: 'This order isn’t waiting for payment.', requestId: id }, { status: 409 }), id);
  }

  // The app placed this order straight in the database, so its "order received" email is waiting to be sent.
  after(() => dispatchNotifications());

  const result = await startOrderPayment(
    { token, number: data.order_number, total: data.total_ghs },
    card ? { method: 'card' } : { method: 'momo', network, wallet },
  );
  after(() => alertStoreNewOrder({ orderNumber: data.order_number, total: data.total_ghs, source: 'app', payment: result.kind }));
  return withRequestId(Response.json({ ...result, requestId: id }, { headers: { 'Cache-Control': 'no-store' } }), id);
}
