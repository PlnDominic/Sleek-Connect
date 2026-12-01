'use client';

import { AppleMark, GoogleMark } from '@/components/AuthMarks';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { canonicalArea, formatPrice, formatPriceOr } from '@sleek/shared';
import { useBag, type ResolvedBagItem } from '@sleek/shared/bag';
import { useAuth } from '@/components/AuthProvider';
import { ProductImage } from '@/components/ProductImage';
import { quote, type DeliveryConfig } from '@/lib/delivery';
import { track } from '@/lib/analytics-client';
import { createBrowserSupabase } from '@/lib/supabase/browser';
import { placeOrder, type PlaceOrderResult } from './actions';
import { useOrderStatus, type OrderStatus } from './useOrderStatus';
import styles from './checkout.module.css';

type PlacedOrder = Omit<Extract<PlaceOrderResult, { ok: true }>, 'ok'> & { items: ResolvedBagItem[] };

interface CheckoutFormProps {
  delivery: DeliveryConfig;
  /** Whether the shopper pays on the provider's own page. */
  hosted: boolean;
}

interface SavedAddress {
  id: string;
  label: string | null;
  recipient_name: string;
  phone: string;
  area: string | null;
  ghanapost_gps: string | null;
  directions: string | null;
  is_default: boolean;
}

const clockTime = new Intl.DateTimeFormat('en-GH', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Accra' });

const paidStatuses: OrderStatus['status'][] = ['paid', 'packed', 'out_for_delivery', 'delivered'];

export function CheckoutForm({ delivery, hosted }: CheckoutFormProps) {
  const bag = useBag();
  const { user, consented, loading: authLoading, signInWithGoogle, signInWithApple } = useAuth();
  const [signInBusy, setSignInBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Typed by the shopper; one that matches a delivery area we list picks up that area's fee.
  const [area, setArea] = useState('');
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [saveAddress, setSaveAddress] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [isGift, setIsGift] = useState(false);
  const [giftMessage, setGiftMessage] = useState('');
  const [placing, startPlacing] = useTransition();
  const live = useOrderStatus(placed?.orderToken ?? null);
  const isPaid = !!live && paidStatuses.includes(live.status);

  // The bag is kept until the order is paid, so a failed or expired payment can simply be retried.
  const { clear } = bag;
  useEffect(() => {
    if (isPaid) clear();
  }, [isPaid, clear]);

  const fillAddress = (a: SavedAddress) => {
    const form = formRef.current;
    if (!form) return;
    const set = (name: string, value: string | null) => {
      (form.elements.namedItem(name) as HTMLInputElement).value = value ?? '';
    };
    set('name', a.recipient_name);
    set('phone', a.phone);
    set('gps', a.ghanapost_gps);
    set('directions', a.directions);
    if (a.area) setArea(a.area);
    setSaveAddress(false);
  };

  // Signed-in shoppers can pick a saved address; the default one fills the form.
  const signedIn = Boolean(user && consented);
  // Anyone can check out as a guest. Guests accept the terms here (`adult` is the old name of this flag); signed-in shoppers did that when they signed up.
  const [adult, setAdult] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    createBrowserSupabase()
      .from('customer_addresses')
      .select('id, label, recipient_name, phone, area, ghanapost_gps, directions, is_default')
      .order('is_default', { ascending: false })
      .order('updated_at', { ascending: false })
      .then(({ data }) => {
        if (cancelled || !data) return;
        setAddresses(data);
        const preferred = data.find((a) => a.is_default);
        const form = formRef.current;
        if (preferred && form && !(form.elements.namedItem('name') as HTMLInputElement).value) fillAddress(preferred);
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  // Prices follow the area's zone and free delivery (the database recalculates them when the order is placed).
  // A window with no fee set can't be priced, so it can't be chosen (otherwise the order is placed and then cancelled at payment).
  const rawQuotes = new Map(delivery.options.map((o) => [o.id, quote(delivery, area.trim(), o.id, bag.subtotal)]));
  const unpriced = (id: string) => rawQuotes.get(id)!.available && rawQuotes.get(id)!.fee === null;
  const quotes = new Map(delivery.options.map((o) => [o.id, unpriced(o.id) ? { ...rawQuotes.get(o.id)!, available: false } : rawQuotes.get(o.id)!]));
  // Shoppers aren't asked how soon: the first option available for their area is used.
  const deliveryId = delivery.options.find((o) => quotes.get(o.id)?.available)?.id ?? '';
  const fee = quotes.get(deliveryId)?.fee ?? null;

  // Once placed, the summary shows what the server priced, not the (now empty) bag.
  const items = placed?.items ?? bag.items;
  const subtotal = placed?.subtotal ?? bag.subtotal;
  const shownFee = placed ? placed.deliveryFee : fee;
  const total = placed ? placed.total : fee === null ? null : bag.subtotal + fee;
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const orderedItems = bag.items;
    if (!signedIn && !adult) {
      setError('Please accept the terms to continue.');
      return;
    }
    track('checkout_submitted', { payment_method: 'hosted', items: orderedItems.reduce((n, i) => n + i.qty, 0) });

    startPlacing(async () => {
      const result = await placeOrder({
        customer: {
          name: text('name'),
          phone: text('phone'),
          email: text('email') || undefined,
          area: canonicalArea(delivery, text('area')),
          ghanapostGps: text('gps') || undefined,
          directions: text('directions') || undefined,
          adultConfirmed: signedIn || adult,
        },
        deliveryOption: deliveryId,
        items: orderedItems.map((i) => ({ slug: i.slug, size: i.sizeId, quantity: i.qty })),
        isGift,
        giftMessage: giftMessage.trim() || undefined,
        saveAddress: signedIn && saveAddress,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPlaced({
        orderNumber: result.orderNumber,
        orderToken: result.orderToken,
        reservedUntil: result.reservedUntil,
        subtotal: result.subtotal,
        deliveryFee: result.deliveryFee,
        total: result.total,
        discount: result.discount,
        payment: result.payment,
        items: orderedItems,
      });
    });
  };

  return (
    <main id="main-content" className={styles.main}>
      <form id="checkout-form" ref={formRef} className={styles.forms} onSubmit={onSubmit}>
        {!signedIn && !authLoading && !placed && (
          <section className={styles.guestBanner} aria-labelledby="guest-title">
            {!user ? (
            <div className={styles.guestChoices}>
              <div>
                <strong id="guest-title">Checkout as guest</strong>
                <span>You don&apos;t need an account to buy. Fill in the details below and pay.</span>
              </div>
              <div>
                <strong>Or sign in</strong>
                <span>Use your saved details and keep your orders in one place.</span>
                <div className={styles.guestSignIn}>
                  <button
                    type="button"
                    className={`${styles.guestButton} ${styles.guestGoogle}`}
                    disabled={!adult || signInBusy}
                    onClick={() => {
                      setSignInBusy(true);
                      signInWithGoogle('/checkout').catch(() => {
                        setSignInBusy(false);
                        setError('We couldn’t reach Google. Please try again.');
                      });
                    }}
                  >
                    <GoogleMark />
                    Continue with Google
                  </button>
                  {process.env.NEXT_PUBLIC_APPLE_SIGN_IN === 'true' && (
                    <button
                      type="button"
                      className={`${styles.guestButton} ${styles.guestApple}`}
                      disabled={!adult || signInBusy}
                      onClick={() => {
                        setSignInBusy(true);
                        signInWithApple('/checkout').catch(() => {
                          setSignInBusy(false);
                          setError('We couldn’t reach Apple. Please try again.');
                        });
                      }}
                    >
                      <AppleMark />
                      Continue with Apple
                    </button>
                  )}
                </div>
                {!adult && <span>Tick the terms box below to sign in.</span>}
              </div>
            </div>
            ) : null}
            <label className={styles.giftCheck}>
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
              <span>
                I accept the <Link href="/terms" target="_blank">Terms of Service</Link> and{' '}
                <Link href="/privacy" target="_blank">Privacy Notice</Link>.
              </span>
            </label>
          </section>
        )}
        <fieldset disabled={!!placed} className={styles.fieldset}>
          <div className={styles.forms}>
            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Delivery details</h2>
              {addresses.length > 0 && (
                <Field id="saved" label="Saved addresses">
                  <select
                    id="saved"
                    defaultValue=""
                    onChange={(e) => {
                      const chosen = addresses.find((a) => a.id === e.target.value);
                      if (chosen) fillAddress(chosen);
                    }}
                  >
                    <option value="" disabled>
                      Choose a saved address
                    </option>
                    {addresses.map((a) => (
                      <option key={a.id} value={a.id}>
                        {[a.label, a.recipient_name, a.area].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <div className={styles.fieldGrid}>
                <Field id="fn" label="Full name">
                  <input id="fn" name="name" type="text" autoComplete="name" required />
                </Field>
                <Field id="ph" label="Phone number">
                  <input id="ph" name="phone" type="tel" autoComplete="tel" required />
                </Field>
                <Field id="em" label="Email (optional)">
                  <input
                    id="em"
                    key={user?.email ?? 'guest'}
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    defaultValue={user?.email ?? ''}
                  />
                </Field>
                <Field id="area" label="Location">
                  <input
                    id="area"
                    name="area"
                    type="text"
                    required
                    maxLength={80}
                    autoComplete="address-level2"
                    placeholder="Your area, e.g. East Legon"
                    list="delivery-areas"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    onBlur={() => setArea((v) => canonicalArea(delivery, v))}
                  />
                  <datalist id="delivery-areas">
                    {delivery.areas.map((a) => (
                      <option key={a.name} value={a.name} />
                    ))}
                  </datalist>
                  {area.trim() !== '' && !delivery.areas.some((a) => a.name === canonicalArea(delivery, area)) && (
                    <p className={styles.note}>Not on our list? That’s fine: we deliver to your location at the standard rate.</p>
                  )}
                </Field>
                <Field id="gps" label="GhanaPost GPS address">
                  <input id="gps" name="gps" type="text" maxLength={20} />
                </Field>
              </div>
              <Field
                id="dir"
                label={
                  <>
                    Directions for the rider <span className={styles.optional}>(optional)</span>
                  </>
                }
              >
                <input id="dir" name="directions" type="text" maxLength={300} />
              </Field>
              {signedIn && (
                <label className={styles.giftCheck}>
                  <input type="checkbox" checked={saveAddress} onChange={(e) => setSaveAddress(e.target.checked)} />
                  Save this address to my account
                </label>
              )}
              {area.trim() !== '' && deliveryId === '' && (
                <p role="status" className={styles.note}>We can’t price delivery to {area.trim()} right now. Please contact us and we’ll arrange it.</p>
              )}
            </section>
          </div>
        </fieldset>
      </form>

      <aside className={styles.summary} aria-labelledby="summary-title">
        <h2 id="summary-title" className={styles.summaryTitle}>
          Order summary
        </h2>
        {items.length === 0 && (
          <p className={styles.note}>
            Your bag is empty. <Link href="/">Continue shopping</Link>
          </p>
        )}
        {items.map((item) => (
          <div key={`${item.slug}-${item.sizeId}`} className={styles.line}>
            <ProductImage image={item.image} photo={item.photo} tint={item.tint} kind={item.kind} alt="" sizes="64px" className={styles.lineImage} />
            <span className={styles.lineText}>
              <strong>{item.name}</strong>
              <span>
                {item.sizeLabel ? `${item.sizeLabel} · ` : ''}Qty {item.qty}
              </span>
            </span>
            <strong className={styles.linePrice}>{formatPrice(item.lineTotal)}</strong>
          </div>
        ))}
        {!placed && (
          <>
            <label className={styles.giftCheck}>
              <input type="checkbox" name="gift" form="checkout-form" checked={isGift} onChange={(e) => setIsGift(e.target.checked)} />
              This is a gift (wrap it and hide prices)
            </label>
            {isGift && <label className={styles.field} htmlFor="gift-message"><span>Gift message <span className={styles.optional}>(optional)</span></span><textarea id="gift-message" name="gift_message" form="checkout-form" rows={3} maxLength={500} value={giftMessage} onChange={(e) => setGiftMessage(e.target.value)} /></label>}
          </>
        )}
        <dl className={styles.totals}>
          <div>
            <dt>Subtotal</dt>
            <dd>{formatPrice(subtotal)}</dd>
          </div>
          <div>
            <dt>Delivery</dt>
            <dd>{shownFee === 0 ? 'Free' : formatPriceOr(shownFee, 'To be confirmed')}</dd>
          </div>
          {placed && placed.discount > 0 && (
            <div>
              <dt>Discount</dt>
              <dd>−{formatPrice(placed.discount)}</dd>
            </div>
          )}
          <div className={styles.totalRow}>
            <dt>Total</dt>
            <dd>{formatPriceOr(total, 'To be confirmed')}</dd>
          </div>
        </dl>

        {placed ? (
          <OrderProgress
            signedIn={signedIn}
            order={placed}
            live={live}
            onRetry={() => setPlaced(null)}
          />
        ) : (
          <>
            <button type="submit" form="checkout-form" className={styles.payButton} disabled={items.length === 0 || placing || deliveryId === ''}>
              {placing ? 'Placing your order...' : 'Continue to payment'}
            </button>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <p className={styles.note}>
              {hosted
                ? 'You’ll pay on our payment partner’s secure page. We never see or store your PIN or card details.'
                : 'We never see or store your PIN or card details.'}
            </p>
          </>
        )}
      </aside>
    </main>
  );
}

interface OrderProgressProps {
  order: PlacedOrder;
  live: OrderStatus | null;
  signedIn: boolean;
  onRetry: () => void;
}

/** What happened to the order after it was placed, kept up to date from the server. */
function OrderProgress({ order, live, signedIn, onRetry }: OrderProgressProps) {
  const status = live?.status ?? 'pending_payment';
  // With a hosted payment page, the shopper is sent there straight away (the button is there if the browser blocks it).
  const checkoutUrl = order.payment?.kind === 'requested' ? order.payment.checkoutUrl : undefined;
  useEffect(() => {
    if (checkoutUrl) window.location.assign(checkoutUrl);
  }, [checkoutUrl]);
  const paymentStatus = live?.paymentStatus ?? null;
  const heldUntil = clockTime.format(new Date(order.reservedUntil));

  if (paidStatuses.includes(status)) {
    return (
      <div role="status" className={styles.statusPanel} data-tone="success">
        <strong>Order confirmed</strong>
        <span>Payment received for order {order.orderNumber}. We&apos;re getting it ready.</span>
        <span>{order.items.reduce((sum, item) => sum + item.qty, 0)} items · {formatPriceOr(order.total, 'To be confirmed')} · Held until {clockTime.format(new Date(order.reservedUntil))}</span>
        <Link href={`/orders/${order.orderToken}`} className={styles.retry}>
          View order, receipt and delivery updates
        </Link>
        {!signedIn && (
          <span className={styles.saveOffer}>
            <strong>Want it quicker next time?</strong>
            <span>Save your delivery details and see all your orders in one place. It takes a few seconds.</span>
            <Link href={`/account?next=${encodeURIComponent(`/orders/${order.orderToken}`)}`} className={styles.statusLink}>
              Save my details
            </Link>
          </span>
        )}
      </div>
    );
  }

  if (paymentStatus === 'succeeded') {
    return (
      <div role="status" className={styles.statusPanel}>
        <strong>We&apos;re checking your payment</strong>
        <span>
          We received a payment for order {order.orderNumber} that needs a manual check. We&apos;ll contact you about it.
        </span>
      </div>
    );
  }

  if (status === 'cancelled') {
    return (
      <div role="status" className={styles.statusPanel} data-tone="problem">
        <strong>{paymentStatus ? 'Checking your payment' : 'Order expired'}</strong>
        <span>{paymentStatus
          ? 'If you approved a payment, check this order or contact us before trying again.'
          : `Order ${order.orderNumber} expired before payment started. Your bag is still here.`}</span>
        {paymentStatus ? (
          <Link href={`/orders/${order.orderToken}`} className={styles.retry}>Check payment status</Link>
        ) : (
          <button type="button" className={styles.retry} onClick={onRetry}>Try again</button>
        )}
      </div>
    );
  }

  if (checkoutUrl) {
    return (
      <div role="status" className={styles.statusPanel}>
        <strong>Continue to payment</strong>
        <span>
          Order {order.orderNumber} is waiting for payment. We’re taking you to our payment partner’s page; if nothing happens, use the
          button. Your items are held until {heldUntil}.
        </span>
        <a href={checkoutUrl} className={styles.retry}>
          Pay {formatPriceOr(order.total, 'now')}
        </a>
        <Link href={`/orders/${order.orderToken}`} className={styles.statusLink}>
          Follow this order
        </Link>
      </div>
    );
  }

  return (
    <div role="status" className={styles.statusPanel}>
      <strong>Waiting for payment</strong>
      <span>
        Order {order.orderNumber} is waiting for payment. Your items are held until {heldUntil}.
      </span>
      <Link href={`/orders/${order.orderToken}`} className={styles.statusLink}>
        Follow this order
      </Link>
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}
