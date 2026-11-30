import { useEffect, useState } from 'react';
import { ordersApi } from '../services/api.js';
import { toUserMessage } from '../services/httpClient.js';
import OrderCard from '../components/OrderCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useOrderAlerts } from '../context/OrderAlertsContext.jsx';
import { useCart } from '../context/CartContext.jsx';
import { useSeo } from '../hooks/useSeo.js';
import { linkPushIdentity } from '../services/pushNotifications.js';
import { useFormValidation } from '../hooks/useFormValidation.js';
import Field from '../components/Field.jsx';
import { CHECKOUT_ATTEMPT_KEY, CHECKOUT_DRAFT_KEY, sessionDraft } from '../utils/storage.js';
import { email, orderNumber } from '../utils/validation.js';

const SPEC = { email, orderNumber };
const CHECKOUT_STATUS_POLL_WINDOW_MS = 2 * 60 * 1000;
const CHECKOUT_STATUS_POLL_INITIAL_DELAY_MS = 2_000;
const CHECKOUT_ORDER_MAX_AGE_MS = 45 * 60 * 1000;

export default function OrdersPage({ justPaid = false }) {
  useSeo({ title: 'My orders', path: '/orders', noindex: true });
  const { user, loading: authLoading, deleteAccount } = useAuth();
  const { clearCart, setNotice } = useCart();
  const { orders: accountOrders, status: accountStatus, error: accountError, refresh, markSeen, isUpdated } = useOrderAlerts();
  const [guestOrders, setGuestOrders] = useState(null);
  const [error, setError] = useState('');
  const [lookup, setLookup] = useState({ email: '', orderNumber: '' });
  const [busy, setBusy] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState('');
  const { errors, clear, blur, validate } = useFormValidation(SPEC);

  const orders = user ? accountOrders : guestOrders;
  const showLookupForm = !authLoading && !user && !guestOrders;
  const activeOrders = (accountOrders ?? []).filter((order) =>
    ['pending', 'review', 'refund_pending'].includes(order.status)
    || (order.status === 'paid' && (order.step ?? 0) < 3));
  const checkoutOrder = justPaid && user
    ? accountOrders?.find((order) => {
      const placedAt = Date.parse(order.placedAt);
      return Number.isFinite(placedAt) && placedAt >= Date.now() - CHECKOUT_ORDER_MAX_AGE_MS;
    })
    : null;
  const checkoutMessage = checkoutOrder?.status === 'paid'
    ? 'Payment confirmed. Your order is shown below.'
    : checkoutOrder?.status === 'review'
      ? 'Your payment is being reviewed. Your order status is shown below.'
      : ['cancelled', 'expired', 'failed'].includes(checkoutOrder?.status)
        ? 'This checkout did not complete. If you were charged, contact us with your order number.'
        : 'Your payment is being confirmed. Your order appears below once Bachs confirms it.';

  useEffect(() => {
    if (!justPaid || checkoutOrder?.status !== 'paid') return;
    clearCart();
    setNotice('Order confirmed. Your bag has been cleared.');
  }, [justPaid, checkoutOrder?.status, clearCart, setNotice]);

  useEffect(() => {
    if (!justPaid) return;
    // The order is paid, so the saved checkout details are no longer needed.
    sessionDraft.remove(CHECKOUT_DRAFT_KEY);
    sessionDraft.remove(CHECKOUT_ATTEMPT_KEY);

    let active = true;
    let timer;
    let delay = CHECKOUT_STATUS_POLL_INITIAL_DELAY_MS;
    const startedAt = Date.now();

    async function pollForPaymentStatus() {
      const refreshedOrders = await refresh();
      if (!active || Date.now() - startedAt >= CHECKOUT_STATUS_POLL_WINDOW_MS) return;

      const checkoutOrder = refreshedOrders?.find((order) => {
        const placedAt = Date.parse(order.placedAt);
        return Number.isFinite(placedAt) && placedAt >= startedAt - CHECKOUT_ORDER_MAX_AGE_MS;
      });
      if (checkoutOrder && !checkoutOrder.paymentPending && ['paid', 'expired', 'failed', 'cancelled'].includes(checkoutOrder.status)) return;

      timer = setTimeout(pollForPaymentStatus, delay);
      delay = Math.min(delay * 2, 15_000);
    }

    pollForPaymentStatus();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [justPaid, refresh]);
  useEffect(() => markSeen, [markSeen]); // leaving the page counts as "seen": the alert dot clears

  async function handleLookup(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    const { ok, values } = validate(lookup, event.currentTarget);
    if (!ok) return;
    setBusy(true);
    try {
      const result = await ordersApi.listForGuest(values);
      linkPushIdentity(result.pushId);
      setGuestOrders(result.orders);
    } catch (caught) {
      setError(toUserMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount() {
    if (deletingAccount || deleteConfirmation !== 'DELETE') return;
    setDeletingAccount(true);
    setDeleteAccountError('');
    try {
      await deleteAccount('DELETE');
      window.location.assign('/');
    } catch (caught) {
      setDeleteAccountError(toUserMessage(caught));
      setDeletingAccount(false);
    }
  }

  return (
    <div className="wrap sec">
      <h1 className="pg">{justPaid ? 'Thank you for your order' : 'My orders'}</h1>
      <p className="lede">{justPaid ? checkoutMessage : 'Every piece you’ve ordered, with live shipping status.'}</p>
      {user && !showDeleteAccount && (
        <button
          type="button"
          className="cta quiet"
          onClick={() => { setShowDeleteAccount(true); setDeleteAccountError(''); }}
          disabled={accountStatus !== 'ready'}
        >
          Delete my account
        </button>
      )}
      {user && showDeleteAccount && (
        <section className="state" aria-labelledby="delete-account-title">
          <h2 id="delete-account-title">Delete your account?</h2>
          <p>This permanently deletes your Ijele account, sign-in sessions, and associated order records from our system. This cannot be undone. Payment-provider records are not deleted by this action.</p>
          {activeOrders.length > 0 && (
            <p role="alert"><strong>You have {activeOrders.length} active order{activeOrders.length === 1 ? '' : 's'}.</strong> Deleting your account will erase these order records and may prevent us from completing delivery. You may not receive products you have paid for. Consider requesting cancellation or contacting us before continuing.</p>
          )}
          <p>To confirm, type DELETE below.</p>
          <label className="fld" htmlFor="delete-account-confirmation">
            Confirmation
            <input
              id="delete-account-confirmation"
              className="f"
              type="text"
              autoComplete="off"
              value={deleteConfirmation}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
            />
          </label>
          {deleteAccountError && <p className="field-error" role="alert">{deleteAccountError}</p>}
          <div className="inline">
            <button type="button" className="cta quiet" onClick={() => { setShowDeleteAccount(false); setDeleteConfirmation(''); }} disabled={deletingAccount}>Keep my account</button>
            <button type="button" className="cta" onClick={handleDeleteAccount} disabled={deletingAccount || deleteConfirmation !== 'DELETE'}>
              {deletingAccount ? 'Deleting account…' : 'Delete account permanently'}
            </button>
          </div>
        </section>
      )}
      {showLookupForm && (
        <form className="stack" onSubmit={handleLookup} noValidate style={{ maxWidth: 460 }}>
          <Field name="email" type="email" required maxLength={254} label="Email used at checkout" autoComplete="email" value={lookup.email} error={errors.email} onChange={(e) => setLookup({ ...lookup, email: e.target.value })} onValueChange={clear} onValueBlur={blur} />
          <Field name="orderNumber" required maxLength={12} label="Any order number" placeholder="IJL-1234567" autoCapitalize="characters" value={lookup.orderNumber} error={errors.orderNumber} onChange={(e) => setLookup({ ...lookup, orderNumber: e.target.value })} onValueChange={clear} onValueBlur={blur} />
          <button className="cta" type="submit" disabled={busy}>{busy ? 'Checking…' : 'View my orders'}</button>
        </form>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
      {user && accountStatus === 'loading' && <p className="note" role="status">Loading your order history…</p>}
      {user && accountStatus === 'error' && (
        <div className="state" role="alert">
          <h2>Your orders couldn’t load</h2>
          <p>{toUserMessage(accountError)}</p>
          <button type="button" className="cta" onClick={refresh}>Try again</button>
        </div>
      )}
      {orders?.length === 0 && <p className="note">{user ? 'No orders yet.' : 'No paid orders found for that email.'}</p>}
      {orders?.map((order) => (
        <OrderCard
          key={order.orderNumber}
          order={order}
          isUpdated={user?.trusted && isUpdated(order)}
          customerAccount={Boolean(user)}
          onOrderChanged={refresh}
        />
      ))}
    </div>
  );
}
