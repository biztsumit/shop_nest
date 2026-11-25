"use client";

import type { SizeGuide } from "@shop/shared";
import { Ruler } from "lucide-react";
import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/lib/cn";

// A size chart as a table. `highlight`: the size the shopper has picked ("M", or "UK 7" for a row
// named "7"), shown as the row to compare against.
export function SizeGuideTable({ guide, highlight }: { guide: SizeGuide; highlight?: string | null }) {
  const picked = (size: string) => highlight != null && (highlight === size || highlight.replace(/^[A-Za-z]+\s+/, "") === size);
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-subtle text-left">
            <tr>{guide.columns.map((c) => <th key={c} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">{c}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {guide.rows.map((row) => (
              <tr key={row[0]} className={cn(picked(row[0]!) && "bg-brand-soft font-medium")} aria-current={picked(row[0]!) || undefined}>
                {row.map((cell, i) => (i === 0 ? <th key={i} scope="row" className="px-3 py-2 text-left font-medium">{cell}</th> : <td key={i} className="px-3 py-2 tabular-nums">{cell}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {guide.note && <p className="text-sm text-muted">{guide.note}</p>}
    </div>
  );
}

// "Size guide": opens the chart in a side panel
export function SizeGuideButton({ guide, productName, highlight }: { guide: SizeGuide; productName: string; highlight?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1.5 text-sm font-medium text-brand-text hover:underline">
        <Ruler className="size-4" aria-hidden /> Size guide
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Size guide" side="right">
        <div className="flex flex-col gap-4 p-5">
          <p className="text-sm text-muted">{productName}</p>
          <SizeGuideTable guide={guide} highlight={highlight} />
        </div>
      </Drawer>
    </>
  );
}
