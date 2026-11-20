"use client";

import { deliveryEstimateSchema, deliveryWindowText, type DeliveryEstimate } from "@shop/shared";
import { Banknote, MapPin, Truck } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { inputStyles } from "@/components/ui/input-styles";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/cn";

const PINCODE = /^[1-9]\d{5}$/;

// The shopper's PIN code, remembered in this browser so every product page can answer at once.
// Read through useSyncExternalStore: the server (and the first render) doesn't know it.
const KEY = "shop.pincode";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const remembered = (): string | null => {
  try {
    const saved = localStorage.getItem(KEY);
    return saved && PINCODE.test(saved) ? saved : null;
  } catch {
    return null;   // storage blocked (private mode): just ask again
  }
};
const remember = (pincode: string) => {
  try {
    localStorage.setItem(KEY, pincode);
  } catch {
    // not kept: the answer still shows on this page
  }
  listeners.forEach((l) => l());
};

// The estimate for `pincode` (null while there's no PIN, or it's loading; "error" if the shop
// couldn't be asked)
export function useDeliveryEstimate(pincode: string | null): DeliveryEstimate | null | "error" {
  const [state, setState] = useState<{ pincode: string; estimate: DeliveryEstimate | "error" } | null>(null);
  useEffect(() => {
    if (!pincode) return;
    let cancelled = false;
    api(`/delivery-estimate?pincode=${pincode}`)
      .then((body) => !cancelled && setState({ pincode, estimate: deliveryEstimateSchema.parse(body) }))
      .catch(() => !cancelled && setState({ pincode, estimate: "error" }));
    return () => {
      cancelled = true;
    };
  }, [pincode]);
  return pincode && state?.pincode === pincode ? state.estimate : null;
}

// What an estimate means for the shopper, in a line or two
export function DeliveryAnswer({ estimate, pincode }: { estimate: DeliveryEstimate | "error"; pincode: string }) {
  if (estimate === "error" || estimate.serviceable === null) {
    return <p className="text-sm text-muted">We&apos;ll confirm the delivery date when you order.</p>;
  }
  if (!estimate.serviceable) {
    return <p className="text-sm text-danger">Sorry, our couriers don&apos;t deliver to {pincode} yet.</p>;
  }
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="flex items-center gap-2 font-medium"><Truck className="size-4 text-success" aria-hidden /> {deliveryWindowText(estimate)}</span>
      <span className="flex items-center gap-2 text-muted">
        <Banknote className="size-4" aria-hidden /> {estimate.cod ? "Cash on delivery available" : "Online payment only at this PIN code"}
      </span>
    </div>
  );
}

// On the product page: "When will it arrive?" for a PIN code
export function DeliveryCheck() {
  // A PIN checked on another page answers straight away
  const saved = useSyncExternalStore(subscribe, remembered, () => null);
  // Typed here, and not yet checked (a PIN that couldn't be kept still gets its answer)
  const [checked, setChecked] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const pincode = checked ?? saved;
  const estimate = useDeliveryEstimate(pincode);

  const check = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!PINCODE.test(draft)) return;
    remember(draft);
    setChecked(draft);
    setEditing(false);
  };

  return (
    <section aria-label="Delivery" className="flex flex-col gap-2 rounded-xl border border-line p-4">
      {editing || !pincode ? (
        <form onSubmit={check} className="flex flex-col gap-2">
          <label htmlFor="delivery-pincode" className="flex items-center gap-2 text-sm font-medium"><MapPin className="size-4" aria-hidden /> Check delivery</label>
          <div className="flex gap-2">
            <input
              id="delivery-pincode"
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="PIN code"
              aria-describedby="delivery-pincode-hint"
              className={cn(inputStyles, "h-10 max-w-40")}
            />
            <Button type="submit" variant="secondary" disabled={!PINCODE.test(draft)}>Check</Button>
          </div>
          <span id="delivery-pincode-hint" className="sr-only">Six digits</span>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2 font-medium"><MapPin className="size-4" aria-hidden /> Delivering to {pincode}</span>
          <button type="button" onClick={() => { setDraft(pincode); setEditing(true); }} className="text-brand-text hover:underline">Change</button>
        </div>
      )}
      <div aria-live="polite">
        {pincode && !editing && (estimate ? <DeliveryAnswer estimate={estimate} pincode={pincode} /> : <p className="text-sm text-muted">Checking…</p>)}
      </div>
    </section>
  );
}
