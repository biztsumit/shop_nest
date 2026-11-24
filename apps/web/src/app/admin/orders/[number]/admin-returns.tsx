"use client";

import { adminOrderSchema, DEFAULT_PACKAGE, formatPrice, type AdminOrder, type Return } from "@shop/shared";
import { Check, PackageCheck, Truck, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ReturnItems, ReturnStatusBadge } from "@/components/return-status";
import { ShipmentTracking } from "@/components/shipment-tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/format";

// The order's returns, and the shop's next step for each: approve or reject, book the courier to
// collect it, mark it back at the shop (items back on sale), refund it
export function AdminReturns({ order, onChange }: { order: AdminOrder; onChange: (order: AdminOrder) => void }) {
  if (order.returns.length === 0) return null;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-semibold">Returns</h2>
      {order.returns.map((ret) => <ReturnRow key={ret.number} order={order} ret={ret} onChange={onChange} />)}
    </Card>
  );
}

function ReturnRow({ order, ret, onChange }: { order: AdminOrder; ret: Return; onChange: (order: AdminOrder) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const cod = order.paymentMethod === "COD";

  const send = async (step: string, body: object | undefined, done: string) => {
    setBusy(step);
    try {
      onChange(adminOrderSchema.parse(await api(`/admin/returns/${ret.number}/${step}`, { method: "POST", ...(body && { body }) })));
      toast.show(done);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };
  const fields = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
  };
  const reject = (e: FormEvent<HTMLFormElement>) => void send("reject", { reason: fields(e).reason }, "Return rejected; the customer was emailed why");
  const book = (e: FormEvent<HTMLFormElement>) => {
    const f = fields(e);
    void send("pickup", { weightGrams: Number(f.weightGrams), lengthCm: Number(f.lengthCm), breadthCm: Number(f.breadthCm), heightCm: Number(f.heightCm) }, "Pickup booked; the customer was emailed the tracking number");
  };
  const receive = () => {
    if (!confirm(`Mark return ${ret.number} as back with you? Its items go back on sale.`)) return;
    void send("receive", undefined, "Received; the items are back on sale");
  };
  // Where the customer asked the refund to go: store credit needs no reference
  const toCredit = ret.refundTo === "STORE_CREDIT";
  const needsReference = cod && !toCredit;
  const exchange = ret.resolution === "EXCHANGE";
  const refund = (e: FormEvent<HTMLFormElement>) => {
    const f = fields(e);
    if (exchange) {
      if (!confirm(`Send the replacement? Return ${ret.number} is refunded to the customer's store credit (${formatPrice(ret.refundAmount)}, with a credit note), and a replacement order paid with it is placed for you to ship.`)) return;
      void send("refund", undefined, "Replacement order placed: ship it like any order");
      return;
    }
    const question = toCredit
      ? `Add ${formatPrice(ret.refundAmount)} to the customer's store credit, as they asked? It can't be undone.`
      : cod
        ? `Record that you paid ${formatPrice(ret.refundAmount)} back (reference ${f.reference})? The customer is emailed, and it can't be undone.`
        : `Refund ${formatPrice(ret.refundAmount)} to the customer? This sends real money back and can't be undone.`;
    if (!confirm(question)) return;
    void send("refund", needsReference ? { reference: f.reference } : undefined, toCredit ? "Added to their store credit" : cod ? "Refund recorded" : "Refunded");
  };

  return (
    <section aria-label={`Return ${ret.number}`} className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{exchange ? "Exchange" : "Return"} {ret.number} <span className="font-normal text-muted">· asked {formatDateTime(ret.createdAt)}</span></span>
        <ReturnStatusBadge status={ret.status} />
      </div>
      <ReturnItems ret={ret} />
      {ret.rejectionReason && <p className="text-sm"><strong>Rejected:</strong> {ret.rejectionReason}</p>}
      {ret.replacementOrderNumber && <Link href={`/admin/orders/${ret.replacementOrderNumber}`} className="w-fit text-sm font-medium text-brand-text hover:underline">Replacement order {ret.replacementOrderNumber}</Link>}
      {ret.pickup?.awb && <ShipmentTracking shipment={ret.pickup} limit={3} />}

      {ret.status === "REQUESTED" && (
        <div className="flex flex-col gap-3 border-t border-line pt-3">
          <Button size="sm" className="w-fit" loading={busy === "approve"} onClick={() => send("approve", undefined, "Return approved; the customer was emailed")}>
            <Check className="size-4" aria-hidden /> Approve return
          </Button>
          <form onSubmit={reject} className="flex flex-wrap items-end gap-2">
            <TextField label="Or reject it, telling the customer why" name="reason" required minLength={3} maxLength={300} placeholder="Worn and washed: can't be resold" className="min-w-64 flex-1" />
            <Button type="submit" size="sm" variant="danger" loading={busy === "reject"}><X className="size-4" aria-hidden /> Reject</Button>
          </form>
        </div>
      )}

      {ret.status === "APPROVED" && (
        <div className="flex flex-col gap-3 border-t border-line pt-3">
          {!ret.pickup?.awb && order.returnPickupEnabled && (
            <form onSubmit={book} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <p className="col-span-full text-sm text-muted">Book a Shiprocket courier to collect it from the customer. The parcel&apos;s size and weight:</p>
              <TextField label="Weight (g)" name="weightGrams" type="number" min={10} max={50000} required defaultValue={DEFAULT_PACKAGE.weightGrams} />
              <TextField label="Length (cm)" name="lengthCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.lengthCm} />
              <TextField label="Breadth (cm)" name="breadthCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.breadthCm} />
              <TextField label="Height (cm)" name="heightCm" type="number" min={1} max={200} required defaultValue={DEFAULT_PACKAGE.heightCm} />
              <Button type="submit" size="sm" className="col-span-full w-fit" loading={busy === "pickup"}><Truck className="size-4" aria-hidden /> Book return pickup</Button>
            </form>
          )}
          {!ret.pickup?.awb && !order.returnPickupEnabled && (
            <p className="text-sm text-muted">Arrange the pickup with your courier, then mark it received when it&apos;s back. (Booking it from here needs Shiprocket and the RETURN_TO_* address set up.)</p>
          )}
          {ret.pickup?.awb && <p className="text-sm text-muted">It&apos;s marked received by itself when the courier delivers it to you.</p>}
          <Button size="sm" variant="secondary" className="w-fit" loading={busy === "receive"} onClick={receive}>
            <PackageCheck className="size-4" aria-hidden /> Mark received
          </Button>
        </div>
      )}

      {ret.status === "RECEIVED" && (
        <form onSubmit={refund} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          {needsReference && <TextField label="How you paid it back" name="reference" required minLength={3} maxLength={100} placeholder="UPI ref 412345678901" className="min-w-64 flex-1" />}
          <Button type="submit" size="sm" variant="danger" loading={busy === "refund"}>{exchange ? "Send replacement" : <>{toCredit ? "Give store credit of" : cod ? "Record refund of" : "Refund"} {formatPrice(ret.refundAmount)}</>}</Button>
        </form>
      )}
    </section>
  );
}
