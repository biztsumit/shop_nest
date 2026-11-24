import { formatPrice, RETURN_REASONS, type Return, type ReturnStatus } from "@shop/shared";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { formatOptions } from "@/lib/format";

const STATUS: Record<ReturnStatus, { label: string; tone: BadgeTone }> = {
  REQUESTED: { label: "Requested", tone: "warning" },
  APPROVED: { label: "Approved · awaiting the parcel", tone: "info" },
  RECEIVED: { label: "Received · to refund", tone: "info" },
  REFUNDED: { label: "Refunded", tone: "success" },
  EXCHANGED: { label: "Exchanged", tone: "success" },
  REJECTED: { label: "Not accepted", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export function ReturnStatusBadge({ status }: { status: ReturnStatus }) {
  const { label, tone } = STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

// What's going back, what comes back for it, and why
export function ReturnItems({ ret }: { ret: Return }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <ul className="flex flex-col gap-1">
        {ret.items.map((item) => (
          <li key={item.orderItemId} className="flex justify-between gap-3">
            <span>
              {item.productName}
              {Object.keys(item.options).length > 0 && <span className="text-muted"> ({formatOptions(item.options)})</span>} × {item.quantity}
              {item.replacement && <span className="text-muted"> → {formatOptions(item.replacement.options) || "the same"}</span>}
            </span>
            <span className="tabular-nums">{formatPrice(item.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-line pt-2 font-medium">
        <span>{ret.resolution === "EXCHANGE" ? "Paid for these" : "Refund"}{ret.resolution === "REFUND" && ret.refundTo === "STORE_CREDIT" && <span className="font-normal text-muted"> to store credit</span>}</span>
        <span className="tabular-nums">{formatPrice(ret.refundAmount)}</span>
      </div>
      <p className="text-muted">
        {RETURN_REASONS[ret.reason]}
        {ret.note && <>: “{ret.note}”</>}
      </p>
    </div>
  );
}
