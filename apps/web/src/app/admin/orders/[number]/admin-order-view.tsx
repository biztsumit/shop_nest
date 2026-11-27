"use client";

import { adminOrderSchema, DEFAULT_PACKAGE, formatPrice, parseRupees, REFUND_TO_WORDS, refundToSchema, type AdminOrder, type RefundTo } from "@shop/shared";
import { CheckCheck, FileDown, PackageCheck, Printer, Truck, Undo2, XCircle } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AddressLines } from "@/components/address-form";
import { CreditNotes } from "@/components/credit-notes";
import { OrderStatusBadge, OrderTimeline } from "@/components/order-status";
import { ShipmentTracking } from "@/components/shipment-tracking";
import { Badge } from "@/components/ui/badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { downloadFile } from "@/lib/download";
import { formatDateTime, formatOptions } from "@/lib/format";
import { useLoad } from "@/lib/use-load";
import { AdminHeader } from "../../admin-shell";
import { AuditTrail } from "../../audit-trail";
import { AdminReturns } from "./admin-returns";

export function AdminOrderView({ number }: { number: string }) {
  const { data: order, error, setData, reload } = useLoad(`/admin/orders/${number}`, adminOrderSchema);
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  if (error) return <p role="alert" className="text-danger">{error}</p>;
  if (!order) return <div className="h-64 animate-pulse rounded-xl bg-subtle" aria-busy />;

  const cod = order.paymentMethod === "COD";
  const act = async (action: "ship" | "deliver" | "return" | "cancel", done: string) => {
    if (action === "cancel" && !confirm(`Cancel this ${cod ? "cash-on-delivery" : "unpaid"} order? Its items go back on sale.`)) return;
    if (action === "return" && !confirm("Mark this parcel as returned (refused at the door, or undeliverable)? It closes the order unpaid, and its items go back on sale.")) return;
    setBusy(action);
    try {
      setData(adminOrderSchema.parse(await api(`/admin/orders/${number}/${action}`, { method: "POST" })));
      toast.show(done);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const invoice = async () => {
    setBusy("invoice");
    try {
      await downloadFile(`/admin/orders/${number}/invoice`, `invoice-${number}.pdf`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/orders" className="text-sm text-muted hover:text-fg">← Orders</Link>
      <AdminHeader title={`Order ${order.number}`}>
        <OrderStatusBadge status={order.status} />
        {order.paidAt && (
          <Button variant="secondary" loading={busy === "invoice"} onClick={invoice}><FileDown className="size-4" aria-hidden /> Invoice</Button>
        )}
        {(order.status === "PAID" || order.status === "CONFIRMED") && <Button loading={busy === "ship"} onClick={() => act("ship", "Marked as shipped; the customer was emailed")}><Truck className="size-4" aria-hidden /> Mark shipped</Button>}
        {order.status === "SHIPPED" && (
          <Button loading={busy === "deliver"} onClick={() => act("deliver", cod ? "Marked as delivered; the cash is recorded as paid" : "Marked as delivered")}>
            <CheckCheck className="size-4" aria-hidden /> {cod ? `Delivered, ${formatPrice(order.total)} collected` : "Mark delivered"}
          </Button>
        )}
        {order.status === "SHIPPED" && cod && (
          <Button variant="secondary" loading={busy === "return"} onClick={() => act("return", "Marked as returned; the items are back on sale")}>
            <Undo2 className="size-4" aria-hidden /> Returned to us
          </Button>
        )}
        {(order.status === "PENDING_PAYMENT" || order.status === "CONFIRMED") && <Button variant="danger" loading={busy === "cancel"} onClick={() => act("cancel", "Order cancelled")}><XCircle className="size-4" aria-hidden /> Cancel</Button>}
      </AdminHeader>
      {order.exchangeFor && <p className="text-sm text-muted">The replacement for exchange {order.exchangeFor}, paid with its refund (in store credit). Pack and ship it like any order.</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Items</h2>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {order.items.map((item, i) => (
                  <tr key={i}>
                    <td className="py-2">{item.productName}<span className="block text-xs text-muted">{[formatOptions(item.options), item.sku].filter(Boolean).join(" · ")}</span></td>
                    <td className="py-2 text-right text-muted tabular-nums">{item.quantity} × {formatPrice(item.unitPrice)}</td>
                    <td className="py-2 text-right font-medium tabular-nums">{formatPrice(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums">{formatPrice(order.subtotal)}</dd></div>
              {order.discount > 0 && <div className="flex justify-between"><dt className="text-muted">Coupon {order.couponCode}</dt><dd className="tabular-nums">−{formatPrice(order.discount)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted">Delivery</dt><dd className="tabular-nums">{formatPrice(order.shippingFee)}</dd></div>
              {order.codFee > 0 && <div className="flex justify-between"><dt className="text-muted">Cash on delivery fee</dt><dd className="tabular-nums">{formatPrice(order.codFee)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>{cod ? "To collect on delivery" : "Total"}</dt><dd className="tabular-nums">{formatPrice(order.total)}</dd></div>
              {order.storeCreditUsed > 0 && <div className="flex justify-between"><dt className="text-muted">Paid with store credit</dt><dd className="tabular-nums">{formatPrice(order.storeCreditUsed)}</dd></div>}
            </dl>
          </Card>
          <AdminReturns order={order} onChange={setData} />
          <Payment order={order} onRefunded={reload} />
          {/* Loads again whenever the order moves on or gets a refund */}
          <AuditTrail key={`${order.status}-${order.refunds.length}-${order.returns.map((r) => r.status).join()}`} entityType="order" entityId={order.number} />
        </div>
        <div className="flex flex-col gap-6">
          <Card className="flex flex-col gap-1 p-5 text-sm">
            <h2 className="mb-1 font-semibold">Customer</h2>
            <span className="font-medium">{order.customer.name}</span>
            <a href={`mailto:${order.customer.email}`} className="text-brand-text hover:underline">{order.customer.email}</a>
          </Card>
          <Card className="flex flex-col gap-2 p-5">
            <h2 className="font-semibold">Ship to</h2>
            <AddressLines address={order.shippingAddress} />
            {order.business && (
              <p className="border-t border-line pt-2 text-sm text-muted">
                Business buyer: <span className="font-medium text-fg">{order.business.name}</span>, GSTIN {order.business.gstin}
              </p>
            )}
          </Card>
          <Shipping order={order} onChange={setData} />
          <Card className="p-5">
            <h2 className="mb-4 font-semibold">Progress</h2>
            <OrderTimeline order={order} />
          </Card>
        </div>
      </div>
    </div>
  );
}

// The parcel: book it with Shiprocket (or record another courier's tracking number), print its
// label, follow it, or call the booking off before the courier picks it up
function Shipping({ order, onChange }: { order: AdminOrder; onChange: (order: AdminOrder) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"book" | "cancel" | "manual" | null>(null);
  const shipment = order.shipment;
  const ready = order.status === "PAID" || order.status === "CONFIRMED";
  if (!shipment && !ready) return null;

  const send = async (kind: "book" | "cancel" | "manual", path: string, method: "POST" | "DELETE", body: object | undefined, done: string) => {
    setBusy(kind);
    try {
      onChange(adminOrderSchema.parse(await api(path, { method, ...(body && { body }) })));
      toast.show(done);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };
  const book = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const pkg = { weightGrams: Number(f.weightGrams), lengthCm: Number(f.lengthCm), breadthCm: Number(f.breadthCm), heightCm: Number(f.heightCm) };
    void send("book", `/admin/orders/${order.number}/shipment`, "POST", pkg, "Booked with Shiprocket");
  };
  const manual = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void send("manual", `/admin/orders/${order.number}/ship`, "POST", { courierName: f.courierName, trackingNumber: f.trackingNumber }, "Marked as shipped; the customer was emailed the tracking number");
  };
  const cancel = () => {
    if (!confirm("Cancel this shipment with Shiprocket? You can book it again afterwards.")) return;
    void send("cancel", `/admin/orders/${order.number}/shipment`, "DELETE", undefined, "Shipment cancelled");
  };

  // A Shiprocket booking that stopped partway (no courier yet, no label, no pickup)
  const missing = shipment?.provider === "SHIPROCKET" && ready
    ? [!shipment.awb && "a courier", !shipment.labelUrl && "the label", !shipment.pickupRequestedAt && "a pickup"].filter(Boolean)
    : [];

  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-semibold">Shipping</h2>
      {shipment ? (
        <>
          <ShipmentTracking shipment={shipment} limit={5} />
          {shipment.pickupRequestedAt && ready && <p className="text-sm text-muted">Pickup requested {formatDateTime(shipment.pickupRequestedAt)}. The order moves to shipped when the courier collects it.</p>}
          {missing.length > 0 && (
            <div className="flex flex-col gap-2 rounded-lg bg-warning-soft p-3 text-sm">
              <span>Booking not finished: still needs {missing.join(", ")}.</span>
              <Button size="sm" className="w-fit" loading={busy === "book"} onClick={() => send("book", `/admin/orders/${order.number}/shipment`, "POST", DEFAULT_PACKAGE, "Booking finished")}>Try again</Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {shipment.labelUrl && (
              <a href={shipment.labelUrl} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                <Printer className="size-4" aria-hidden /> Print label
              </a>
            )}
            {shipment.provider === "SHIPROCKET" && ready && (
              <Button size="sm" variant="ghost" loading={busy === "cancel"} onClick={cancel}>Cancel shipment</Button>
            )}
          </div>
        </>
      ) : (
        <>
          {order.shiprocketEnabled ? (
            <form onSubmit={book} className="grid grid-cols-2 gap-3">
              <p className="col-span-2 text-sm text-muted">The parcel&apos;s packed size and weight (the courier charges by these).</p>
              <TextField label="Weight (g)" name="weightGrams" type="number" min={10} max={50000} required defaultValue={DEFAULT_PACKAGE.weightGrams} />
              <TextField label="Length (cm)" name="lengthCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.lengthCm} />
              <TextField label="Breadth (cm)" name="breadthCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.breadthCm} />
              <TextField label="Height (cm)" name="heightCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.heightCm} />
              <Button type="submit" className="col-span-2 w-fit" loading={busy === "book"}><PackageCheck className="size-4" aria-hidden /> Book with Shiprocket</Button>
            </form>
          ) : (
            <p className="text-sm text-muted">Shiprocket isn&apos;t set up, so parcels are booked outside the shop. Add the tracking number below when you send it.</p>
          )}
          <details className="text-sm" open={!order.shiprocketEnabled}>
            <summary className="cursor-pointer text-muted">Sent with another courier?</summary>
            <form onSubmit={manual} className="mt-3 flex flex-col gap-3">
              <TextField label="Courier" name="courierName" required maxLength={100} placeholder="India Post" />
              <TextField label="Tracking number" name="trackingNumber" required maxLength={40} pattern="[A-Za-z0-9_\-]+" placeholder="EE123456789IN" />
              <Button type="submit" variant="secondary" className="w-fit" loading={busy === "manual"}><Truck className="size-4" aria-hidden /> Mark shipped</Button>
            </form>
          </details>
        </>
      )}
    </Card>
  );
}

function Payment({ order, onRefunded }: { order: AdminOrder; onRefunded: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<RefundTo>("ORIGINAL");
  const payment = order.payment;
  // Cash on delivery: the shop pays the shopper back itself (UPI, bank transfer) and records it
  // here with a reference. Only once the cash was collected, i.e. the order was delivered.
  const cod = order.paymentMethod === "COD";
  const refunded = order.refunds.filter((r) => r.status !== "FAILED").reduce((sum, r) => sum + r.amount, 0);
  // What was paid: the cash collected, or the online payment plus any store credit spent (unless
  // that went back already: an order that expired or was cancelled unpaid)
  const credit = order.status === "EXPIRED" || order.status === "CANCELLED" ? 0 : order.storeCreditUsed;
  const paidOnline = payment !== null && ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status) ? payment.amount : 0;
  const paid = cod ? (order.status === "DELIVERED" || order.status === "REFUNDED" ? order.total : 0) : credit + paidOnline;
  const refundable = paid - refunded;
  const canRefund = refundable > 0;
  const needsReference = cod && to === "ORIGINAL";

  const refund = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const amount = f.amount ? parseRupees(f.amount) : null;
    if (f.amount && amount === null) {
      toast.show("Enter an amount like 250 or 1,299.50 (or leave it empty for everything)", "error");
      return;
    }
    const label = formatPrice(amount ?? refundable);
    const question = to === "STORE_CREDIT"
      ? `Add ${label} to the customer's store credit? They can spend it at once, and it can't be undone.`
      : cod
        ? `Record that you paid ${label} back to the customer (reference ${f.reference})? They're emailed, and it can't be undone.`
        : `Refund ${label} to the customer? This sends real money back and can't be undone.`;
    if (!confirm(question)) return;
    setBusy(true);
    try {
      await api(`/admin/orders/${order.number}/refunds`, {
        method: "POST",
        body: { ...(amount !== null && { amount }), reason: f.reason, restock: f.restock === "on", to, ...(needsReference && { reference: f.reference }) },
      });
      toast.show(to === "STORE_CREDIT" ? `Added ${label} to their store credit` : cod ? `Recorded a refund of ${label}` : `Refunded ${label}`);
      onRefunded();
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-semibold">Payment</h2>
      {cod ? (
        <p className="text-sm text-muted">
          Cash on delivery: {order.paidAt
            ? `${formatPrice(order.total)} collected on delivery${refunded > 0 ? `, ${formatPrice(refunded)} refunded` : ""}. To refund, pay the customer back yourself (UPI or bank transfer) and record it below, or give them store credit.`
            : order.status === "RETURNED" ? "the parcel came back unpaid, so there's nothing to refund."
            : `the courier collects ${formatPrice(order.total)}.`}
        </p>
      ) : !payment ? (
        <p className="text-sm text-muted">{order.storeCreditUsed === order.total && order.storeCreditUsed > 0 ? `Paid entirely with store credit (${formatPrice(order.storeCreditUsed)}).` : "No payment started."}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div><dt className="text-muted">Status</dt><dd><Badge tone={payment.status === "CAPTURED" ? "success" : "neutral"}>{payment.status.toLowerCase().replace("_", " ")}</Badge></dd></div>
          <div><dt className="text-muted">Method</dt><dd className="capitalize">{payment.method ?? "—"}</dd></div>
          <div><dt className="text-muted">Paid online</dt><dd className="tabular-nums">{formatPrice(payment.amount)}</dd></div>
          <div><dt className="text-muted">Refunded online</dt><dd className="tabular-nums">{formatPrice(payment.refundedAmount)}</dd></div>
        </dl>
      )}
      {payment && order.storeCreditUsed > 0 && <p className="text-sm text-muted">Plus {formatPrice(order.storeCreditUsed)} paid with store credit.</p>}
      {order.refunds.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {order.refunds.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 rounded-lg bg-subtle px-3 py-2">
              <span>
                {formatPrice(r.amount)} · {r.reason}
                {r.reference && <span className="text-muted"> · ref {r.reference}</span>}
                {r.storeCredit > 0 && <span className="text-muted"> · {r.storeCredit === r.amount ? "" : `${formatPrice(r.storeCredit)} `}to store credit</span>}
              </span>
              <span className="text-muted">{r.status.toLowerCase()} · {formatDateTime(r.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
      <CreditNotes notes={order.creditNotes} orderPath={`/admin/orders/${order.number}`} />
      {canRefund && (
        <form onSubmit={refund} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
          <fieldset className="flex flex-col gap-2 text-sm sm:col-span-2">
            <legend className="mb-1 font-medium">Refund to</legend>
            {refundToSchema.options.map((option) => (
              <label key={option} className="flex items-center gap-2">
                <input type="radio" name="to" value={option} checked={to === option} onChange={() => setTo(option)} className="accent-brand" />
                {option === "ORIGINAL" ? (cod ? "Paid back by you (UPI or bank transfer)" : REFUND_TO_WORDS.ORIGINAL) : "The customer's store credit (at once)"}
              </label>
            ))}
            {to === "ORIGINAL" && credit > 0 && <span className="text-muted">What was paid with store credit goes back to store credit.</span>}
          </fieldset>
          <TextField label="Amount (₹)" name="amount" inputMode="decimal" placeholder={`Everything left: ${formatPrice(refundable)}`} />
          <TextField label="Reason" name="reason" required placeholder="Damaged in transit" />
          {needsReference && <TextField label="How you paid it back" name="reference" required maxLength={100} placeholder="UPI ref 412345678901" />}
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="restock" className="size-4 accent-brand" /> Put the items back on sale (full refunds only)
          </label>
          <Button type="submit" variant="danger" className="w-fit" loading={busy}>{to === "STORE_CREDIT" ? "Give store credit" : cod ? "Record refund" : "Refund"}</Button>
        </form>
      )}
    </Card>
  );
}
