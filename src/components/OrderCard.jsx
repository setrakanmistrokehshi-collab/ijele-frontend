import { useState } from 'react';
import { accountApi } from '../services/api.js';
import { toUserMessage } from '../services/httpClient.js';
import { formatMoney } from '../utils/money.js';

export const ORDER_STEPS = ['Order confirmed', 'Packed', 'Shipped', 'Delivered'];

export function OrderTimeline({ step }) {
  return <ol className="tl">{ORDER_STEPS.map((label, index) => <li key={label} className={index <= step ? 'd' : ''}>{label}</li>)}</ol>;
}

export default function OrderCard({ order, isUpdated = false, customerAccount = false, onOrderChanged }) {
  const [isRequestingCancellation, setIsRequestingCancellation] = useState(false);
  const [cancellationError, setCancellationError] = useState('');
  const placed = new Date(order.placedAt).toLocaleDateString('en', { dateStyle: 'medium' });
  const paid = ['paid', 'refund_pending', 'refunded'].includes(order.status);
  const canRequestCancellation = customerAccount && ['pending', 'review', 'paid'].includes(order.status);
  const shipmentHasStarted = (order.step ?? 0) >= 2;
  const shippingDetails = [
    order.carrier,
    order.trackingNumber && `Tracking: ${order.trackingNumber}`,
  ].filter(Boolean).join(' · ');
  const statusLabel = ({
    pending: 'Payment pending',
    paid: 'Paid',
    review: 'Payment under review',
    cancelled: 'Cancelled',
    expired: 'Checkout expired',
    failed: 'Payment failed',
    refund_pending: 'Refund processing',
    refunded: 'Refunded',
  })[order.status] ?? 'Order status unavailable';

  async function requestCancellation() {
    if (isRequestingCancellation || order.cancelRequestPending || shipmentHasStarted) return;
    if (!window.confirm('Send a cancellation request to our team? Your order will not be cancelled until the request is reviewed.')) return;
    setIsRequestingCancellation(true);
    setCancellationError('');
    try {
      await accountApi.requestOrderCancellation(order.orderNumber);
      await onOrderChanged?.();
    } catch (error) {
      setCancellationError(toUserMessage(error));
    } finally {
      setIsRequestingCancellation(false);
    }
  }

  return (
    <article className="oc">
      <div className="oc-head">
        <h3>{order.orderNumber}</h3>
        <div className="oc-price">
          <strong>{formatMoney(order.total, order.currency)}</strong>
          {isUpdated && <span className="upd">Updated</span>}
        </div>
      </div>
      <p className="note">{placed} · {order.itemCount} item{order.itemCount === 1 ? '' : 's'} · {statusLabel}</p>
      <ul>
        {order.items.map((item) => (
          <li key={item.name}>{item.name} × {item.qty}{item.gift && <span className="gift"> + {item.gift} (free)</span>}</li>
        ))}
      </ul>
      {paid && <OrderTimeline step={order.step} />}
      {shippingDetails && <p className="note oc-shipping">{shippingDetails}</p>}
      {canRequestCancellation && (
        <div className="stack">
          {order.cancelRequestPending
            ? <p className="note" role="status">Cancellation requested. Our team will review it; your order remains active until then.</p>
            : <button
              type="button"
              className="cta quiet"
              onClick={requestCancellation}
              disabled={isRequestingCancellation || shipmentHasStarted}
              aria-describedby={shipmentHasStarted ? `${order.orderNumber}-cancel-help` : undefined}
            >
              {isRequestingCancellation ? 'Sending request…' : 'Request cancellation'}
            </button>}
          {shipmentHasStarted && <p className="note" id={`${order.orderNumber}-cancel-help`}>Online cancellation is unavailable once an order is marked shipped or delivered.</p>}
          {cancellationError && <p className="field-error" role="alert">{cancellationError}</p>}
        </div>
      )}
    </article>
  );
}
