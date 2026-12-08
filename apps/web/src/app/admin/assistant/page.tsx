"use client";

import { assistantMissListSchema, type AssistantMissKind } from "@shop/shared";
import Link from "next/link";
import { useState } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { formatDate, plural } from "@/lib/format";
import { useLoad } from "@/lib/use-load";
import { AdminHeader } from "../admin-shell";

const KINDS: Record<AssistantMissKind, { label: string; tone: BadgeTone; meaning: string }> = {
  NO_MATCH: { label: "Nothing found", tone: "danger", meaning: "Read as a search, but no product matched, even loosened" },
  PARTIAL: { label: "Partly found", tone: "warning", meaning: "No product had all the words; it showed what one word found" },
  UNCLEAR: { label: "Not understood", tone: "neutral", meaning: "Nothing it could read: it showed the help menu" },
};
const TABS: Array<[AssistantMissKind | "", string]> = [["", "Everything"], ["NO_MATCH", "Nothing found"], ["PARTIAL", "Partly found"], ["UNCLEAR", "Not understood"]];

// What shoppers typed in the chat that it didn't understand, most often first: words for a
// product the shop calls something else, or a new filler word for its rules. Words and counts
// only (no numbers, emails or links, and not who or when, just the days).
export default function AdminAssistantPage() {
  const [kind, setKind] = useState<AssistantMissKind | "">("");
  const { data, error, reload } = useLoad(`/admin/assistant/misses?limit=100${kind ? `&kind=${kind}` : ""}`, assistantMissListSchema);
  const toast = useToast();

  const dismiss = async (id: string) => {
    try {
      await api(`/admin/assistant/misses/${id}`, { method: "DELETE" });
      toast.show("Dismissed");
      reload();
    } catch (err) {
      toast.show(errorMessage(err), "error");
    }
  };

  return (
    <div>
      <AdminHeader title="Chat: not understood" />
      <p className="mb-4 max-w-2xl text-sm text-muted">
        What shoppers typed in the shop chat that it couldn&apos;t answer well, most often first. Kept as words only: no numbers, email
        addresses or links, and not who typed it. Dismiss one once it&apos;s dealt with; entries not typed again for 90 days go by themselves.
      </p>
      <div role="tablist" aria-label="Kind" className="mb-4 flex flex-wrap gap-1">
        {TABS.map(([value, label]) => (
          <button key={label} type="button" role="tab" aria-selected={kind === value} onClick={() => setKind(value)}
            className={cn("rounded-full px-3 py-1.5 text-sm", kind === value ? "bg-brand text-brand-fg" : "bg-subtle text-muted hover:text-fg")}>
            {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="rounded-xl border border-line bg-surface px-4">
        {data === null && !error && <p className="py-8 text-center text-muted">Loading…</p>}
        {data?.data.length === 0 && <p className="py-8 text-center text-muted">Nothing here: the chat understood everything so far.</p>}
        <ul className="divide-y divide-line">
          {data?.data.map((m) => (
            <li key={m.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">&ldquo;{m.phrase}&rdquo;</span>
                  <Badge tone={KINDS[m.kind].tone}><span title={KINDS[m.kind].meaning}>{KINDS[m.kind].label}</span></Badge>
                </span>
                <span className="text-xs text-muted">
                  {plural(m.count, "time")} · {m.firstSeenOn === m.lastSeenOn ? formatDate(m.firstSeenOn) : `${formatDate(m.firstSeenOn)} to ${formatDate(m.lastSeenOn)}`}
                  {m.kind !== "UNCLEAR" && (
                    <> · <Link href={`/products?search=${encodeURIComponent(m.phrase)}`} className="text-brand-text hover:underline">Search the shop</Link></>
                  )}
                </span>
              </div>
              <Button size="sm" variant="secondary" onClick={() => dismiss(m.id)}>Dismiss</Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
