"use client";

import { formatPrice, type CreditNoteSummary } from "@shop/shared";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/client-api";
import { downloadFile } from "@/lib/download";
import { formatDate } from "@/lib/format";

// The credit notes of an order's refunds (the GST record of money given back), each with its
// PDF. `orderPath`: "/orders/SN000123" for the shopper, "/admin/orders/SN000123" for admins.
export function CreditNotes({ notes, orderPath }: { notes: CreditNoteSummary[]; orderPath: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (notes.length === 0) return null;

  const download = async (number: string) => {
    setBusy(number);
    try {
      await downloadFile(`${orderPath}/credit-notes/${number}`, `credit-note-${number}.pdf`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="flex flex-col gap-2 text-sm" aria-label="Credit notes">
      {notes.map((note) => (
        <li key={note.number} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-subtle px-3 py-2">
          <span>
            Credit note <span className="font-medium">{note.number}</span>
            <span className="text-muted"> · {formatPrice(note.amount)} · {formatDate(note.issuedAt)}</span>
          </span>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === note.number}
            disabled={busy !== null}
            onClick={() => download(note.number)}
            aria-label={`Download credit note ${note.number} (PDF)`}
          >
            <FileDown className="size-4" aria-hidden /> PDF
          </Button>
        </li>
      ))}
    </ul>
  );
}
