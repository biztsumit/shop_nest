"use client";

import { CATALOG_CSV_COLUMNS, CATALOG_IMPORT_MAX_BYTES, CATALOG_IMPORT_MAX_ROWS, catalogImportResultSchema, type CatalogImportResult } from "@shop/shared";
import { CircleCheck, Download, FileWarning } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { downloadFile } from "@/lib/download";
import { AdminHeader } from "../../admin-shell";

// How many changed rows the preview lists (the counts always cover the whole file)
const SHOWN = 200;

// Products and stock from a spreadsheet: choose the file, see what it would change, then apply.
// The file goes to the API twice (preview, then apply): the API checks it again each time, against
// the shop as it is at that moment.
export default function ImportProductsPage() {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<CatalogImportResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | "export" | null>(null);

  const send = async (chosen: File, apply: boolean) =>
    catalogImportResultSchema.parse(await api(`/admin/products/import?apply=${apply}`, {
      method: "POST",
      // Sent as text/csv whatever the computer calls it (Windows says "application/vnd.ms-excel")
      body: new Blob([chosen], { type: "text/csv" }),
    }));

  const choose = async (chosen: File | undefined) => {
    setResult(null);
    setFile(chosen ?? null);
    if (!chosen) return;
    if (chosen.size > CATALOG_IMPORT_MAX_BYTES) {
      toast.show("That file is over 2 MB. Split it into smaller files.", "error");
      return;
    }
    setBusy("preview");
    try {
      setResult(await send(chosen, false));
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!file) return;
    setBusy("apply");
    try {
      const saved = await send(file, true);
      setResult(saved);
      if (saved.applied) {
        toast.show("Import saved");
        setFile(null);
        if (input.current) input.current.value = "";
      }
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = async () => {
    setBusy("export");
    try {
      await downloadFile("/admin/products/export.csv", "products.csv");
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const changes = result ? result.changes.length : 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/admin/products" className="text-sm text-muted hover:text-fg">← Products</Link>
        <AdminHeader title="Import products">
          <Button variant="secondary" loading={busy === "export"} onClick={exportCsv}><Download className="size-4" aria-hidden /> Export current products</Button>
        </AdminHeader>
      </div>

      <Card className="flex flex-col gap-3 p-5 text-sm">
        <h2 className="text-base font-semibold">How it works</h2>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>Export the current products: one row per variant. Change it in Excel or Google Sheets, or add rows for new products and sizes. Save it as CSV.</li>
          <li>Choose the file below. You&apos;ll see what it changes before anything is saved.</li>
          <li>Apply. Either the whole file is saved, or nothing is. Nothing is ever deleted: variants missing from the file stay as they are.</li>
        </ol>
        <details className="rounded-lg bg-subtle p-3">
          <summary className="cursor-pointer font-medium">The columns</summary>
          <div className="mt-2 flex flex-col gap-2 text-muted">
            <p><code className="text-fg">{CATALOG_CSV_COLUMNS.join(", ")}</code></p>
            <p><strong className="text-fg">product_slug</strong> and <strong className="text-fg">options</strong> say which variant a row is (options look like <code>colour=Black;size=M</code>, empty for a product with one variant). Leave out any column you don&apos;t want to change: a file with just product_slug, options and stock updates the stock.</p>
            <p>An empty cell keeps what&apos;s there for the name, status, GST rate, price, stock and low_stock_at. For category (a category&apos;s slug), SKU, HSN code and was_price it means none.</p>
            <p>New products need a product_name and a price, and start as drafts unless the status column says ACTIVE. Up to {CATALOG_IMPORT_MAX_ROWS.toLocaleString("en-IN")} rows per file.</p>
            <p><strong className="text-fg">Stock numbers replace what&apos;s there.</strong> Orders placed between your export and your import aren&apos;t counted, so import soon after exporting.</p>
          </div>
        </details>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          CSV file
          <input ref={input} type="file" accept=".csv,text/csv" disabled={busy !== null} onChange={(e) => void choose(e.target.files?.[0])}
            className="text-sm font-normal file:mr-3 file:rounded-lg file:border-0 file:bg-subtle file:px-3 file:py-2 file:text-sm file:font-medium" />
        </label>
        {busy === "preview" && <p className="text-sm text-muted" aria-live="polite">Checking the file…</p>}

        {result && (
          <div className="flex flex-col gap-4" aria-live="polite">
            {result.applied ? (
              <p role="status" className="flex items-center gap-2 rounded-lg border border-success/40 bg-success-soft p-3 text-sm">
                <CircleCheck className="size-5 shrink-0 text-success" aria-hidden /> Saved. <Summary result={result} />
              </p>
            ) : result.errors.length > 0 ? (
              <div role="alert" className="flex flex-col gap-2 rounded-lg border border-danger/40 bg-danger-soft p-3 text-sm">
                <p className="flex items-center gap-2 font-medium"><FileWarning className="size-5 shrink-0 text-danger" aria-hidden /> Nothing was saved. Fix {result.errors.length === 1 ? "this" : `these ${result.errors.length} problems`} in the file and choose it again:</p>
                <ul className="flex flex-col gap-1 pl-7">
                  {result.errors.slice(0, SHOWN).map((e, i) => <li key={i}><span className="font-medium">Line {e.line}:</span> {e.message}</li>)}
                </ul>
              </div>
            ) : changes === 0 ? (
              <p role="status" className="text-sm">This file matches the shop already: nothing to change.</p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm"><Summary result={result} /></p>
                <Button loading={busy === "apply"} disabled={busy !== null} onClick={apply}>Apply {changes} {changes === 1 ? "change" : "changes"}</Button>
              </div>
            )}

            {changes > 0 && (
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-sm">
                  <caption className="sr-only">What each row {result.applied ? "changed" : "would change"}</caption>
                  <thead className="border-b border-line text-left text-xs text-muted uppercase">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Line</th>
                      <th scope="col" className="px-3 py-2 font-medium">Product</th>
                      <th scope="col" className="px-3 py-2 font-medium">Variant</th>
                      <th scope="col" className="px-3 py-2 font-medium">{result.applied ? "Changed" : "Changes"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.changes.slice(0, SHOWN).map((c) => (
                      <tr key={c.line}>
                        <td className="px-3 py-2 text-muted tabular-nums">{c.line}</td>
                        <td className="px-3 py-2">{c.product}</td>
                        <td className="px-3 py-2">{c.action === "create" ? <Badge tone="success">new</Badge> : null} {c.variant}</td>
                        <td className="px-3 py-2">{c.what.join("; ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {changes > SHOWN && <p className="border-t border-line px-3 py-2 text-sm text-muted">…and {changes - SHOWN} more rows.</p>}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

// "1 new product, 3 variants changed, 2 added; 40 rows unchanged"
function Summary({ result }: { result: CatalogImportResult }) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    result.productsCreated > 0 && plural(result.productsCreated, "new product", "new products"),
    result.productsUpdated > 0 && plural(result.productsUpdated, "product's details changed", "products' details changed"),
    result.variantsUpdated > 0 && plural(result.variantsUpdated, "variant changed", "variants changed"),
    result.variantsCreated > 0 && plural(result.variantsCreated, "variant added", "variants added"),
  ].filter(Boolean);
  return <>{parts.join(", ")}{result.unchanged > 0 && `; ${plural(result.unchanged, "row", "rows")} unchanged`}.</>;
}
