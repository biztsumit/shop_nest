"use client";

import { adminReturnListSchema, formatPrice, RETURN_REASONS, type AdminReturnListQuery } from "@shop/shared";
import Link from "next/link";
import { useState } from "react";
import { ReturnStatusBadge } from "@/components/return-status";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { useLoad } from "@/lib/use-load";
import { AdminHeader } from "../admin-shell";

const TABS: Array<[AdminReturnListQuery["status"], string]> = [
  ["open", "To handle"], ["REFUNDED", "Refunded"], ["REJECTED", "Rejected"], ["CANCELLED", "Cancelled"],
];

// Returns shoppers asked for. "To handle" (requested, approved, received) is oldest first: the
// one waiting longest is at the top. Each opens its order, where the steps are.
export default function AdminReturnsPage() {
  const [status, setStatus] = useState<AdminReturnListQuery["status"]>("open");
  const { data, error } = useLoad(`/admin/returns?status=${status}`, adminReturnListSchema);

  return (
    <div>
      <AdminHeader title="Returns" />
      <div role="tablist" aria-label="Return status" className="mb-4 flex flex-wrap gap-1">
        {TABS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={status === value} onClick={() => setStatus(value)}
            className={cn("rounded-full px-3 py-1.5 text-sm", status === value ? "bg-brand text-brand-fg" : "bg-subtle text-muted hover:text-fg")}>
            {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted uppercase">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Return</th>
              <th scope="col" className="px-4 py-3 font-medium">Customer</th>
              <th scope="col" className="px-4 py-3 font-medium">Reason</th>
              <th scope="col" className="px-4 py-3 font-medium">Asked</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Refund</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data === null && !error && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">Loading…</td></tr>}
            {data && data.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">No returns here.</td></tr>}
            {data?.map((r) => (
              <tr key={r.number} className="hover:bg-subtle">
                <td className="px-4 py-3">
                  <Link href={`/admin/orders/${r.orderNumber}`} className="font-medium text-brand-text hover:underline">{r.number}</Link>
                  <span className="block text-xs text-muted">Order {r.orderNumber} · {r.itemCount} {r.itemCount === 1 ? "item" : "items"}</span>
                </td>
                <td className="px-4 py-3">{r.customer.name}<span className="block text-xs text-muted">{r.customer.email}</span></td>
                <td className="px-4 py-3">{RETURN_REASONS[r.reason]}{r.resolution === "EXCHANGE" && <span className="block text-xs text-muted">Exchange</span>}</td>
                <td className="px-4 py-3 text-muted">{formatDateTime(r.createdAt)}</td>
                <td className="px-4 py-3"><ReturnStatusBadge status={r.status} /></td>
                <td className="px-4 py-3 text-right font-medium tabular-nums">{formatPrice(r.refundAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
