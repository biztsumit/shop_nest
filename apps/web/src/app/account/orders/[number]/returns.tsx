"use client";

import {
  exchangeDifference,
  formatPrice,
  orderSchema,
  productDetailSchema,
  RETURN_REASONS,
  RETURN_WINDOW_DAYS,
  returnableUntil,
  returnAmounts,
  type Order,
  type ProductVariant,
  type RefundTo,
  type Return,
  type ReturnReason,
  type ReturnResolution,
} from "@shop/shared";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ReturnItems, ReturnStatusBadge } from "@/components/return-status";
import { ShipmentTracking } from "@/components/shipment-tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SelectField, TextareaField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { formatDate, formatOptions } from "@/lib/format";

const OPEN = ["REQUESTED", "APPROVED", "RECEIVED"];

// What happens next, in the shopper's words
const next = (ret: Return): string => {
  const exchange = ret.resolution === "EXCHANGE";
  const difference = exchange ? exchangeDifference(ret.refundAmount, ret.items.flatMap((i) => (i.replacement ? [{ unitPrice: i.replacement.unitPrice, quantity: i.quantity }] : []))) : 0;
  switch (ret.status) {
    case "REQUESTED": return "We'll look at your request within a working day.";
    case "APPROVED": return `Approved. Please pack the items; a courier will collect them from your delivery address. We ${exchange ? "send your replacement" : "refund"} as soon as they're back with us.`;
    case "RECEIVED": return `The parcel is back with us. Your ${exchange ? "replacement" : "refund"} is on its way shortly.`;
    case "REFUNDED": return ret.refundTo === "STORE_CREDIT" ? "Refunded to your store credit." : "Refunded. Online payments reach your account in 5–7 working days.";
    case "EXCHANGED": return `Your replacement is on its way as its own order.${difference > 0 ? ` The ${formatPrice(difference)} difference is in your store credit.` : ""}`;
    case "REJECTED": return "We couldn't accept this return.";
    case "CANCELLED": return "You cancelled this return.";
  }
};

// Sending items back: the returns so far, and (while the order can still be returned) the form
// to ask for one
export function OrderReturns({ order, onChange }: { order: Order; onChange: (order: Order) => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // How many of each item can still go back (returns that were rejected or cancelled don't count)
  const counted = order.returns.filter((r) => r.status !== "REJECTED" && r.status !== "CANCELLED");
  const earlier = counted.flatMap((r) => r.items);
  const left = (itemId: string, quantity: number) => quantity - earlier.filter((e) => e.orderItemId === itemId).reduce((s, e) => s + e.quantity, 0);
  const until = returnableUntil(order.deliveredAt);
  const canAsk = order.status === "DELIVERED" && until !== null && until > new Date()
    && !order.returns.some((r) => OPEN.includes(r.status))
    && order.items.some((i) => left(i.id, i.quantity) > 0);

  const cancel = async (ret: Return) => {
    if (!confirm(`Cancel return ${ret.number}? You can ask again while the order is still returnable.`)) return;
    setBusy(ret.number);
    try {
      onChange(orderSchema.parse(await api(`/orders/${order.number}/returns/${ret.number}/cancel`, { method: "POST" })));
      toast.show("Return cancelled");
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  if (order.returns.length === 0 && !canAsk) return null;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Returns</h2>
        {canAsk && !asking && (
          <Button size="sm" variant="secondary" onClick={() => setAsking(true)}><Undo2 className="size-4" aria-hidden /> Return items</Button>
        )}
      </div>
      {canAsk && !asking && order.returns.length === 0 && (
        <p className="text-sm text-muted">Not quite right? You can send items back until {formatDate(until!.toISOString())} ({RETURN_WINDOW_DAYS} days after delivery).</p>
      )}
      {asking && (
        <ReturnForm
          order={order}
          left={left}
          earlier={earlier}
          onCancel={() => setAsking(false)}
          onDone={(o) => { onChange(o); setAsking(false); }}
        />
      )}
      {order.returns.map((ret) => (
        <section key={ret.number} aria-label={`Return ${ret.number}`} className="flex flex-col gap-3 rounded-lg border border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{ret.resolution === "EXCHANGE" ? "Exchange" : "Return"} {ret.number}</span>
            <ReturnStatusBadge status={ret.status} />
          </div>
          <ReturnItems ret={ret} />
          <p className="text-sm">{next(ret)}{ret.rejectionReason && <> <strong>Why:</strong> {ret.rejectionReason}</>}</p>
          {ret.replacementOrderNumber && (
            <Link href={`/account/orders/${ret.replacementOrderNumber}`} className="w-fit text-sm font-medium text-brand-text hover:underline">Track the replacement: order {ret.replacementOrderNumber}</Link>
          )}
          {ret.pickup?.awb && <ShipmentTracking shipment={ret.pickup} limit={3} />}
          {ret.status === "REQUESTED" && (
            <Button size="sm" variant="ghost" className="w-fit" loading={busy === ret.number} onClick={() => cancel(ret)}>Cancel return</Button>
          )}
        </section>
      ))}
    </Card>
  );
}

function ReturnForm({ order, left, earlier, onCancel, onDone }: {
  order: Order;
  left: (itemId: string, quantity: number) => number;
  earlier: Array<{ orderItemId: string; quantity: number; amount: number }>;
  onCancel: () => void;
  onDone: (order: Order) => void;
}) {
  const toast = useToast();
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason | "">("");
  const [resolution, setResolution] = useState<ReturnResolution>("REFUND");
  const [refundTo, setRefundTo] = useState<RefundTo>("ORIGINAL");
  // An exchange: the replacement chosen for each item
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const exchange = resolution === "EXCHANGE";
  const variants = useProductVariants(exchange ? order.items.map((i) => i.productSlug) : []);
  const returnable = order.items.filter((i) => left(i.id, i.quantity) > 0);
  const requested = Object.entries(chosen).map(([orderItemId, quantity]) => ({ orderItemId, quantity, ...(exchange && { replacementVariantId: swaps[orderItemId] }) }));
  // The same sums the shop does: what was paid for them, coupon share included
  const amounts = requested.length > 0 ? returnAmounts({ items: order.items, discount: order.discount, earlier, requested }) : [];
  const refund = amounts.reduce((s, a) => s + a.amount, 0);
  // A replacement: a size or colour of the same product, in stock, costing no more than was paid
  const choices = (itemId: string): ProductVariant[] => {
    const item = order.items.find((i) => i.id === itemId)!;
    const paid = amounts.find((a) => a.orderItemId === itemId)?.amount ?? 0;
    const quantity = chosen[itemId] ?? 0;
    return (variants[item.productSlug] ?? []).filter((v) => v.stock >= quantity && v.price * quantity <= paid);
  };
  const replacementCost = exchange
    ? requested.reduce((s, r) => s + ((variants[order.items.find((i) => i.id === r.orderItemId)!.productSlug] ?? []).find((v) => v.id === r.replacementVariantId)?.price ?? 0) * r.quantity, 0)
    : 0;
  const ready = requested.length > 0 && reason !== "" && (!exchange || requested.every((r) => r.replacementVariantId && choices(r.orderItemId).some((v) => v.id === r.replacementVariantId)));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const note = String(new FormData(e.currentTarget).get("note") ?? "");
    setBusy(true);
    try {
      onDone(orderSchema.parse(await api(`/orders/${order.number}/returns`, { method: "POST", body: { items: requested, reason, note, resolution, refundTo } })));
      toast.show(`${exchange ? "Exchange" : "Return"} requested. We've emailed you what happens next.`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg bg-subtle p-4">
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 font-medium">What would you like?</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="resolution" checked={!exchange} onChange={() => setResolution("REFUND")} className="accent-brand" /> A refund
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="resolution" checked={exchange} onChange={() => setResolution("EXCHANGE")} className="accent-brand" /> An exchange for another size or colour
        </label>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">What are you sending back?</legend>
        {returnable.map((item) => {
          const max = left(item.id, item.quantity);
          const picked = chosen[item.id];
          const options = picked !== undefined && exchange ? choices(item.id) : [];
          return (
            <div key={item.id} className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 accent-brand"
                  checked={picked !== undefined}
                  onChange={(e) => setChosen((c) => {
                    const rest = Object.fromEntries(Object.entries(c).filter(([id]) => id !== item.id));
                    return e.target.checked ? { ...rest, [item.id]: max } : rest;
                  })}
                />
                <span>{item.productName}{Object.keys(item.options).length > 0 && <span className="text-muted"> ({formatOptions(item.options)})</span>}</span>
              </label>
              {picked !== undefined && max > 1 && (
                <label className="flex items-center gap-2">
                  <span className="text-muted">How many</span>
                  <select value={picked} onChange={(e) => setChosen((c) => ({ ...c, [item.id]: Number(e.target.value) }))} className="rounded-md border border-line bg-surface px-2 py-1">
                    {Array.from({ length: max }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}
                  </select>
                </label>
              )}
              {picked !== undefined && exchange && (
                <label className="flex w-full items-center gap-2 pl-6">
                  <span className="text-muted">Swap for</span>
                  <select
                    value={swaps[item.id] ?? ""}
                    onChange={(e) => setSwaps((w) => ({ ...w, [item.id]: e.target.value }))}
                    className="rounded-md border border-line bg-surface px-2 py-1"
                    aria-label={`Replacement for ${item.productName}`}
                  >
                    <option value="" disabled>{variants[item.productSlug] === undefined ? "Loading…" : options.length === 0 ? "Nothing available to swap for" : "Choose"}</option>
                    {options.map((v) => <option key={v.id} value={v.id}>{formatOptions(v.options) || "Same item"}{v.price < item.unitPrice ? ` (${formatPrice(v.price)})` : ""}</option>)}
                  </select>
                </label>
              )}
            </div>
          );
        })}
      </fieldset>
      <SelectField label="Why?" value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)} required>
        <option value="" disabled>Choose a reason</option>
        {Object.entries(RETURN_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
      <TextareaField label={reason === "OTHER" ? "Tell us what's wrong" : "Anything to add? (optional)"} name="note" maxLength={500} rows={2} required={reason === "OTHER"} />
      {!exchange && (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1 font-medium">Where should the refund go?</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="refundTo" checked={refundTo === "ORIGINAL"} onChange={() => setRefundTo("ORIGINAL")} className="mt-1 accent-brand" />
            <span>{order.paymentMethod === "COD" ? "Paid back to me (UPI or bank transfer)" : "Back to how I paid"} <span className="text-muted">· usually 5–7 working days</span></span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="refundTo" checked={refundTo === "STORE_CREDIT"} onChange={() => setRefundTo("STORE_CREDIT")} className="mt-1 accent-brand" />
            <span>Store credit <span className="text-muted">· instantly, to spend on your next order</span></span>
          </label>
        </fieldset>
      )}
      <p className="text-sm">
        {requested.length > 0 && !exchange && <>We&apos;ll refund <strong>{formatPrice(refund)}</strong>{refundTo === "STORE_CREDIT" && " to your store credit"} once the items are back with us. </>}
        {requested.length > 0 && exchange && (
          <>
            We&apos;ll set the replacement aside now and send it, delivery free, once the items are back with us.
            {replacementCost > 0 && replacementCost < refund && <> The <strong>{formatPrice(refund - replacementCost)}</strong> difference goes to your store credit.</>}{" "}
          </>
        )}
        <span className="text-muted">{exchange ? "Something pricier? Return it for store credit and order the other one." : "Delivery charges aren't refunded."} Please keep the items unused, with tags on.</span>
      </p>
      <div className="flex gap-2">
        <Button type="submit" loading={busy} disabled={!ready}>{exchange ? "Request exchange" : "Request return"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Not now</Button>
      </div>
    </form>
  );
}

// The variants of these products (by slug), from the catalog: what an item can be swapped for.
// A product no longer on sale has none.
function useProductVariants(slugs: string[]): Record<string, ProductVariant[]> {
  const [found, setFound] = useState<Record<string, ProductVariant[]>>({});
  const wanted = [...new Set(slugs)].sort().join(",");
  useEffect(() => {
    let cancelled = false;
    for (const slug of wanted ? wanted.split(",") : []) {
      api(`/products/${slug}`)
        .then((body) => productDetailSchema.parse(body).variants)
        .catch(() => [])
        .then((variants) => !cancelled && setFound((f) => ({ ...f, [slug]: variants })));
    }
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return found;
}
