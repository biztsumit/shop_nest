"use client";

import { formatPrice, STORE_CREDIT_KIND_WORDS, storeCreditSchema, type StoreCredit } from "@shop/shared";
import { Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";

// "My store credit": what the shop owes them (refunds they chose to keep in the shop), spent at
// checkout, and every change to it
export default function StoreCreditPage() {
  const [credit, setCredit] = useState<StoreCredit | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api("/store-credit").then((body) => !cancelled && setCredit(storeCreditSchema.parse(body)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Store credit</h1>
      {credit === null ? (
        <div className="h-40 animate-pulse rounded-xl bg-subtle" />
      ) : credit.entries.length === 0 ? (
        <EmptyState icon={Wallet} title="No store credit yet" text="When you return something, you can have the refund here instantly instead of back to your card, and spend it at checkout.">
          <Link href="/account/orders" className={buttonStyles({ variant: "secondary" })}>Your orders</Link>
        </EmptyState>
      ) : (
        <>
          <Card className="flex flex-col gap-1 p-5">
            <span className="text-sm text-muted">Available to spend</span>
            <span className="text-3xl font-semibold tabular-nums" data-testid="store-credit-balance">{formatPrice(credit.balance)}</span>
            <span className="text-sm text-muted">Used automatically at checkout when you pay online (you can untick it there).</span>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">History</h2>
            <ul className="flex flex-col divide-y divide-line text-sm">
              {credit.entries.map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-4 py-3">
                  <span className="flex flex-col">
                    <span className="font-medium">
                      {STORE_CREDIT_KIND_WORDS[e.kind]}
                      {e.orderNumber && <> · <Link href={`/account/orders/${e.orderNumber}`} className="text-brand-text hover:underline">{e.orderNumber}</Link></>}
                    </span>
                    <span className="text-muted">{formatDateTime(e.createdAt)}</span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span className={cn("font-semibold tabular-nums", e.amount > 0 && "text-success")}>{e.amount > 0 ? "+" : "−"}{formatPrice(Math.abs(e.amount))}</span>
                    <span className="text-xs text-muted tabular-nums">Balance {formatPrice(e.balanceAfter)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
