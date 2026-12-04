import {
  COD_FEE,
  COD_MAX_TOTAL,
  FREE_SHIPPING_FROM,
  RETURN_WINDOW_DAYS,
  SHIPPING_FEE,
  formatPrice,
  returnableUntil,
  variantLabel,
  type FaqTopic,
  type Order,
  type OrderStatus,
  type OrderSummary,
  type ReturnStatus,
} from '@shop/shared';

// The shop assistant's words about orders and the shop's rules. The numbers come from the same
// constants checkout and returns use, so the answers can't drift from what really happens.

// "2 Dec", in India time
const day = (iso: string | Date): string =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const dayAndTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export const FAQ_ANSWERS: Record<FaqTopic, string> = {
  payment:
    `You can pay online (UPI, cards, net banking or wallets) or in cash on delivery. Cash on delivery is for orders up to ${formatPrice(COD_MAX_TOTAL)}, ` +
    `with a ${formatPrice(COD_FEE)} fee, once your email address is confirmed. Store credit can be used only when paying online.`,
  returns:
    `You can return or exchange items within ${RETURN_WINDOW_DAYS} days of delivery: open the order in My orders and choose Return. ` +
    'We book the pickup; once the parcel is back you get your money back (to the original payment or as store credit), or the replacement is sent.',
  delivery:
    `Delivery is free on orders of ${formatPrice(FREE_SHIPPING_FROM)} or more (after discounts); below that it's ${formatPrice(SHIPPING_FEE)}. ` +
    'Enter your PIN code on any product page to see when it would reach you.',
};

const SHORT: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'awaiting payment',
  CONFIRMED: 'confirmed, pay on delivery',
  PAID: 'paid, being packed',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  RETURNED: 'returned undelivered',
  CANCELLED: 'cancelled',
  EXPIRED: 'cancelled (not paid in time)',
  REFUNDED: 'refunded',
};

const RETURN_WORDS: Record<ReturnStatus, string> = {
  REQUESTED: 'asked for, waiting for us to approve it',
  APPROVED: 'approved; the courier will collect the parcel',
  RECEIVED: 'the parcel is back with us; the refund is on its way',
  REFUNDED: 'refunded',
  EXCHANGED: 'exchanged; the replacement is on its way',
  REJECTED: 'not accepted',
  CANCELLED: 'cancelled',
};

// "SN000173 (2 Dec): shipped, ₹2,998, Cotton Kurta, 2 items" (itemCount counts pieces, so not
// "and 1 more": that could be a second kurta)
export const orderLine = (o: OrderSummary): string =>
  `${o.number} (${day(o.createdAt)}): ${SHORT[o.status]}, ${formatPrice(o.total)}, ${o.firstItem.productName}` +
  (o.itemCount > 1 ? `, ${o.itemCount} items` : '');

// One order in a few sentences: what's in it, where it is, and what can still be done
export const orderStory = (o: Order, now = new Date()): string => {
  const items = o.items.slice(0, 3).map((i) => {
    const label = variantLabel(i.options);
    return `${i.productName}${label ? ` (${label})` : ''}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`;
  });
  if (o.items.length > 3) items.push(`${o.items.length - 3} more`);
  const parts = [`Order ${o.number}, placed ${day(o.createdAt)}, ${formatPrice(o.total)}: ${items.join(', ')}.`];

  const parcel = o.shipment;
  switch (o.status) {
    case 'PENDING_PAYMENT':
      parts.push(`It's waiting for payment${o.expiresAt ? `: pay by ${dayAndTime(o.expiresAt)}, or it's cancelled` : ''}.`);
      break;
    case 'CONFIRMED':
      parts.push("It's confirmed (cash on delivery) and will ship soon.");
      break;
    case 'PAID':
      parts.push("It's paid and being packed. It will ship soon.");
      break;
    case 'SHIPPED':
      parts.push(`It was shipped${o.shippedAt ? ` on ${day(o.shippedAt)}` : ''}${parcel?.courierName ? ` with ${parcel.courierName}` : ''}${parcel?.awb ? `, tracking number ${parcel.awb}` : ''}.`);
      if (parcel) parts.push(`Latest from the courier: ${parcel.status.toLowerCase()} (${day(parcel.statusAt)}).`);
      break;
    case 'DELIVERED': {
      parts.push(`It was delivered${o.deliveredAt ? ` on ${day(o.deliveredAt)}` : ''}.`);
      const until = returnableUntil(o.deliveredAt);
      if (until && until > now && o.returns.length === 0) parts.push(`You can ask for a return or exchange until ${day(until)}.`);
      break;
    }
    case 'RETURNED':
      parts.push('It came back to us undelivered.');
      break;
    case 'CANCELLED':
      parts.push(`It was cancelled${o.cancelledAt ? ` on ${day(o.cancelledAt)}` : ''}.`);
      break;
    case 'EXPIRED':
      parts.push("It was cancelled because it wasn't paid in time.");
      break;
    case 'REFUNDED':
      parts.push('It was refunded in full.');
      break;
  }
  const latestReturn = o.returns[0];
  if (latestReturn) parts.push(`Return ${latestReturn.number}: ${RETURN_WORDS[latestReturn.status]}.`);
  return parts.join(' ');
};
