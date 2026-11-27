"use client";

import {
  addressSchema, businessBuyerSchema, COD_FEE, formatPrice, gstinSchema, gstinStateProblem, lastBusinessSchema, orderSchema, quoteResultSchema,
  STORE_CREDIT_NOT_WITH_COD, type Address, type PaymentMethod, type QuoteResult,
} from "@shop/shared";
import { Banknote, Building2, Check, CreditCard, ImageOff, Lock, Plus, ShoppingBag, Tag, Wallet } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AddressForm, AddressLines } from "@/components/address-form";
import { useCart } from "@/components/cart-provider";
import { DeliveryAnswer, useDeliveryEstimate } from "@/components/delivery-check";
import { Button, buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { TextField } from "@/components/ui/field";
import { inputStyles } from "@/components/ui/input-styles";
import { useToast } from "@/components/ui/toast";
import { api, ApiRequestError, errorMessage } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { formatOptions } from "@/lib/format";
import { payOrder } from "@/lib/pay-order";

const STEPS = ["Address", "Review", "Payment"] as const;

// Three steps: where to deliver → check the order (and add a coupon) → place it and pay.
export function Checkout() {
  const { cart, reload } = useCart();
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [coupon, setCoupon] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("ONLINE");
  // Spend store credit first (if they have any): unticked, they pay it all online
  const [useCredit, setUseCredit] = useState(true);
  const useStoreCredit = useCredit && method === "ONLINE";
  const [quote, setQuote] = useState<QuoteResult | null>(null);
  // Buying for a business: its GSTIN and name go on the invoice (filled in from the last time)
  const [forBusiness, setForBusiness] = useState(false);
  const [gstin, setGstin] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [showBusinessErrors, setShowBusinessErrors] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One Idempotency-Key per checkout ATTEMPT (this address + coupon + total): pressing "Place
  // order" twice, or retrying after a network error, can never create two orders
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    void api("/addresses").then((body) => {
      const list = addressSchema.array().parse(body);
      setAddresses(list);
      setAddressId((current) => current ?? list.find((a) => a.isDefault)?.id ?? list[0]?.id ?? null);
      if (list.length === 0) setAdding(true);
    });
    void api("/orders/last-business")
      .then((body) => {
        const { business } = lastBusinessSchema.parse(body);
        if (business) {
          setGstin(business.gstin);
          setBusinessName(business.name);
        }
      })
      .catch(() => {});   // only a convenience
  }, []);

  const loadQuote = useCallback(async (code: string | null) => {
    setQuote(quoteResultSchema.parse(await api("/orders/quote", { method: "POST", body: { couponCode: code, paymentMethod: method, useStoreCredit } })));
  }, [method, useStoreCredit]);

  // The price summary follows the cart, the coupon, the payment method (COD adds a fee) and
  // store credit
  useEffect(() => {
    if (!cart?.canCheckout) return;
    let cancelled = false;
    api("/orders/quote", { method: "POST", body: { couponCode: coupon, paymentMethod: method, useStoreCredit } })
      .then((body) => {
        if (cancelled) return;
        const next = quoteResultSchema.parse(body);
        // COD stopped being possible (a coupon removed, the cart grew past the limit): back to online
        if (method === "COD" && !next.cod.available) setMethod("ONLINE");
        else setQuote(next);
      })
      .catch(() => !cancelled && setCoupon(null));   // the coupon stopped working (e.g. cart changed)
    return () => {
      cancelled = true;
    };
  }, [cart, coupon, method, useStoreCredit]);

  // When it would arrive at the chosen address, and whether a courier can collect cash there
  const pincode = addresses?.find((a) => a.id === addressId)?.pincode ?? null;
  const delivery = useDeliveryEstimate(pincode);
  const noCourierCash = delivery !== null && delivery !== "error" && delivery.cod === false;

  if (cart && cart.lines.length === 0 && !placing) {
    return (
      <EmptyState icon={ShoppingBag} title="Your cart is empty" text="Add something you like, then come back here to check out.">
        <Link href="/products" className={buttonStyles()}>Browse the shop</Link>
      </EmptyState>
    );
  }

  const address = addresses?.find((a) => a.id === addressId);

  // The business, checked like the API does: a valid GSTIN, from the delivery address's state
  const checkedBusiness = forBusiness ? businessBuyerSchema.safeParse({ gstin, name: businessName }) : null;
  const business = checkedBusiness?.success ? checkedBusiness.data : null;
  const typedGstin = gstin.replace(/\s+/g, "");
  // While typing, a GSTIN is only checked once it's 15 characters long; after "Continue to
  // payment" was pressed, every problem shows, so the shopper always sees what's missing
  const gstinError = !forBusiness
    ? null
    : typedGstin.length === 0
      ? (showBusinessErrors ? "Enter your business's GSTIN." : null)
      : typedGstin.length < 15 && !showBusinessErrors
        ? null
        : !gstinSchema.safeParse(gstin).success
          ? "That isn't a valid GSTIN: check it for typos."
          : address ? gstinStateProblem(typedGstin.toUpperCase(), address.state) : null;
  const businessNameError = forBusiness && showBusinessErrors && !businessName.trim() ? "Enter the business name, as registered for GST." : null;
  const businessReady = !forBusiness || (business !== null && (address ? gstinStateProblem(business.gstin, address.state) : null) === null);

  const place = async () => {
    if (!address || !quote) return;
    setPlacing(true);
    setError(null);
    const withCredit = quote.storeCredit.applied > 0;
    const attempt = `${address.id}|${quote.couponCode ?? ""}|${quote.paymentMethod}|${quote.total}|${withCredit}|${business ? `${business.gstin}|${business.name}` : ""}`;
    if (!keys.current.has(attempt)) keys.current.set(attempt, crypto.randomUUID());
    let number: string;
    try {
      const order = orderSchema.parse(await api("/orders", {
        method: "POST",
        headers: { "Idempotency-Key": keys.current.get(attempt)! },
        body: { addressId: address.id, couponCode: quote.couponCode, paymentMethod: quote.paymentMethod, expectedTotal: quote.total, useStoreCredit: withCredit, business },
      }));
      number = order.number;
      // Store credit paid for all of it: it's paid already
      if (order.status === "PAID") {
        void reload();
        router.push(`/account/orders/${number}?paid=1`);
        return;
      }
    } catch (err) {
      setPlacing(false);
      setError(errorMessage(err));
      // Stock or prices changed: show the updated cart and totals to review again
      if (err instanceof ApiRequestError && err.status === 409) {
        await reload();
        setStep(1);
      }
      return;
    }

    void reload();   // the ordered lines left the cart
    // Cash on delivery: confirmed already, nothing to pay now
    if (quote.paymentMethod === "COD") {
      router.push(`/account/orders/${number}`);
      return;
    }
    try {
      const outcome = await payOrder(number);
      if (outcome === "cancelled") toast.show("Payment not finished. You can pay from your order page.", "error");
      router.push(`/account/orders/${number}${outcome === "paid" ? "?paid=1" : outcome === "unavailable" ? "?payment=unavailable" : ""}`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
      router.push(`/account/orders/${number}`);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Checkout</h1>
        <ol className="flex items-center gap-2 text-sm" aria-label="Checkout steps">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-2" aria-current={i === step ? "step" : undefined}>
              <span className={cn("flex size-7 items-center justify-center rounded-full text-xs font-semibold", i < step ? "bg-success text-white" : i === step ? "bg-brand text-brand-fg" : "bg-subtle text-muted")}>
                {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
              </span>
              <span className={cn(i === step ? "font-medium" : "text-muted")}>{label}</span>
              {i < STEPS.length - 1 && <span aria-hidden className="mx-1 h-px w-6 bg-line sm:w-12" />}
            </li>
          ))}
        </ol>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          {step === 0 && (
            <Card className="flex flex-col gap-5 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">Where should we deliver?</h2>
              {addresses === null ? (
                <div className="h-24 animate-pulse rounded-lg bg-subtle" />
              ) : (
                <>
                  {addresses.length > 0 && (
                    <div role="radiogroup" aria-label="Saved addresses" className="grid gap-3 sm:grid-cols-2">
                      {addresses.map((a) => (
                        <label key={a.id} className={cn("flex cursor-pointer gap-3 rounded-xl border p-4", a.id === addressId ? "border-brand bg-brand-soft" : "border-line hover:border-line-strong")}>
                          <input type="radio" name="address" checked={a.id === addressId} onChange={() => setAddressId(a.id)} className="mt-1 accent-brand" />
                          <AddressLines address={a} />
                        </label>
                      ))}
                    </div>
                  )}
                  {address && !adding && (
                    <div aria-live="polite" className="rounded-xl bg-subtle p-4">
                      {delivery === null ? <p className="text-sm text-muted">Checking delivery to {address.pincode}…</p> : <DeliveryAnswer estimate={delivery} pincode={address.pincode} />}
                      {delivery !== null && delivery !== "error" && delivery.serviceable === false && (
                        <p className="mt-1 text-sm text-muted">You can still order, but if no courier can take it we&apos;ll cancel the order and refund you in full.</p>
                      )}
                    </div>
                  )}
                  {adding ? (
                    <div className="flex flex-col gap-3 border-t border-line pt-5">
                      <h3 className="font-medium">New address</h3>
                      <AddressForm
                        onSaved={(saved) => {
                          setAddresses((list) => [...(list ?? []).map((a) => (saved.isDefault ? { ...a, isDefault: false } : a)), saved]);
                          setAddressId(saved.id);
                          setAdding(false);
                        }}
                        onCancel={addresses.length > 0 ? () => setAdding(false) : undefined}
                      />
                    </div>
                  ) : (
                    <Button variant="secondary" className="w-fit" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add a new address</Button>
                  )}
                  <Button size="lg" className="w-full sm:w-fit" disabled={!address || adding} onClick={() => { if (noCourierCash) setMethod("ONLINE"); setStep(1); }}>Continue</Button>
                </>
              )}
            </Card>
          )}

          {step === 1 && (
            <Card className="flex flex-col gap-5 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">Check your order</h2>
              <ul className="flex flex-col divide-y divide-line">
                {cart?.lines.map((line) => (
                  <li key={line.variantId} className="flex items-center gap-3 py-3">
                    <span className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-subtle">
                      {line.image ? <Image src={line.image.url} alt="" fill sizes="56px" className="object-cover" /> : <ImageOff className="m-auto mt-4 size-5 text-faint" aria-hidden />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">{line.name}</span>
                      <span className="text-xs text-muted">{formatOptions(line.options)}{Object.keys(line.options).length > 0 && " · "}Qty {line.quantity}</span>
                      {line.problem && <span className="text-xs font-medium text-danger">Can&apos;t be bought as it is: open the cart to fix it</span>}
                    </span>
                    <span className="text-sm font-semibold tabular-nums">{formatPrice(line.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              {address && (
                <div className="flex items-start justify-between gap-4 rounded-xl bg-subtle p-4">
                  <AddressLines address={address} />
                  <button type="button" onClick={() => setStep(0)} className="text-sm font-medium text-brand-text hover:underline">Change</button>
                </div>
              )}
              <CouponBox applied={quote?.couponCode ?? null} onApply={async (code) => { await loadQuote(code); setCoupon(code); }} onRemove={() => setCoupon(null)} />
              <div className="flex flex-col gap-4 rounded-xl border border-line p-4">
                <label className="flex cursor-pointer gap-3">
                  <input type="checkbox" checked={forBusiness} onChange={(e) => setForBusiness(e.target.checked)} className="mt-1 accent-brand" />
                  <Building2 className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">I need a GST invoice for my business</span>
                    <span className="text-sm text-muted">Your GSTIN goes on the invoice, so you can claim the GST back as input tax credit.</span>
                  </span>
                </label>
                {forBusiness && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="GSTIN" value={gstin} onChange={(e) => setGstin(e.target.value)} maxLength={20} autoComplete="off" placeholder="e.g. 29ABCDE1234F1Z5" className="uppercase placeholder:normal-case" error={gstinError ?? undefined} />
                    <TextField label="Business name (as registered for GST)" value={businessName} onChange={(e) => setBusinessName(e.target.value)} maxLength={200} autoComplete="organization" error={businessNameError ?? undefined} />
                  </div>
                )}
              </div>
              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
              <div className="flex gap-3">
                <Button variant="ghost" onClick={() => setStep(0)}>Back</Button>
                <Button size="lg" disabled={!cart?.canCheckout || !quote} onClick={() => {
                  // Something's missing from the business details: say what, under each field
                  if (!businessReady) return setShowBusinessErrors(true);
                  setError(null);
                  setStep(2);
                }}>Continue to payment</Button>
              </div>
            </Card>
          )}

          {step === 2 && quote && (
            <Card className="flex flex-col gap-5 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">Payment</h2>
              <div role="radiogroup" aria-label="How do you want to pay?" className="grid gap-3">
                <PaymentOption
                  checked={method === "ONLINE"}
                  onSelect={() => setMethod("ONLINE")}
                  Icon={CreditCard}
                  title="Pay online now"
                  text="UPI, cards, netbanking or wallets, securely with Razorpay. Your items are set aside for 30 minutes while you pay."
                />
                <PaymentOption
                  checked={method === "COD"}
                  onSelect={() => setMethod("COD")}
                  disabled={!quote.cod.available || noCourierCash}
                  Icon={Banknote}
                  title={`Cash on delivery (+${formatPrice(COD_FEE)})`}
                  text={quote.cod.reason ?? (noCourierCash ? `Couriers can't collect cash at PIN code ${pincode}. Please pay online.` : "Pay the courier in cash when your order arrives.")}
                />
              </div>
              {quote.storeCredit.balance > 0 && (
                <label className={cn("flex gap-3 rounded-xl border border-line p-4", method === "COD" ? "cursor-not-allowed opacity-60" : "cursor-pointer")}>
                  <input type="checkbox" checked={useStoreCredit} disabled={method === "COD"} onChange={(e) => setUseCredit(e.target.checked)} className="mt-1 accent-brand" />
                  <Wallet className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">Use my store credit ({formatPrice(quote.storeCredit.balance)})</span>
                    <span className="text-sm text-muted">
                      {method === "COD"
                        ? STORE_CREDIT_NOT_WITH_COD
                        : quote.amountDue === 0 && useStoreCredit
                          ? "It covers the whole order: nothing to pay now."
                          : "Spent first; you pay the rest online."}
                    </span>
                  </span>
                </label>
              )}
              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
              <div className="flex gap-3">
                <Button variant="ghost" disabled={placing} onClick={() => setStep(1)}>Back</Button>
                <Button size="lg" loading={placing} onClick={place}>
                  {quote.paymentMethod === "COD"
                    ? <>Place order · pay {formatPrice(quote.total)} on delivery</>
                    : quote.amountDue === 0
                      ? <>Place order · paid with store credit</>
                      : <>{!placing && <Lock className="size-4" aria-hidden />} Place order and pay {formatPrice(quote.amountDue)}</>}
                </Button>
              </div>
            </Card>
          )}
        </div>

        <aside aria-label="Order summary">
          <Card className="sticky top-24 flex flex-col gap-3 p-5">
            <h2 className="font-semibold">Summary</h2>
            <Row label={`Items (${cart?.itemCount ?? 0})`} value={formatPrice(quote?.subtotal ?? cart?.subtotal ?? 0)} />
            {quote && quote.discount > 0 && <Row label={`Coupon ${quote.couponCode}`} value={`−${formatPrice(quote.discount)}`} tone="text-success" />}
            <Row label="Delivery" value={quote ? (quote.shippingFee === 0 ? "Free" : formatPrice(quote.shippingFee)) : "…"} />
            {quote && quote.codFee > 0 && <Row label="Cash on delivery fee" value={formatPrice(quote.codFee)} />}
            <div className="flex items-baseline justify-between border-t border-line pt-3">
              <span className="font-semibold">Total</span>
              <span className="text-xl font-semibold tabular-nums">{quote ? formatPrice(quote.total) : "…"}</span>
            </div>
            {quote && quote.storeCredit.applied > 0 && (
              <>
                <Row label="Store credit" value={`−${formatPrice(quote.storeCredit.applied)}`} tone="text-success" />
                <Row label="To pay now" value={formatPrice(quote.amountDue)} />
              </>
            )}
            <p className="text-xs text-muted">Prices include GST.</p>
            {business && <p className="text-xs text-muted">GST invoice for <span className="font-medium text-fg">{business.name}</span>, GSTIN {business.gstin}</p>}
          </Card>
        </aside>
      </div>
    </div>
  );
}

// One way to pay, as a big radio card. A disabled option still shows WHY (its text says so).
function PaymentOption({ checked, onSelect, disabled = false, Icon, title, text }: {
  checked: boolean; onSelect: () => void; disabled?: boolean; Icon: typeof CreditCard; title: string; text: string;
}) {
  return (
    <label className={cn("flex gap-3 rounded-xl border p-4", disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer", checked ? "border-brand bg-brand-soft" : "border-line hover:border-line-strong")}>
      <input type="radio" name="payment" checked={checked} disabled={disabled} onChange={onSelect} className="mt-1 accent-brand" />
      <Icon className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-sm text-muted">{text}</span>
      </span>
    </label>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-muted">{label}</span>
      <span className={cn("tabular-nums", tone)}>{value}</span>
    </div>
  );
}

function CouponBox({ applied, onApply, onRemove }: { applied: string | null; onApply: (code: string) => Promise<void>; onRemove: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (applied) {
    return (
      <p className="flex items-center justify-between rounded-xl border border-success/40 bg-success-soft px-4 py-3 text-sm">
        <span className="flex items-center gap-2 text-success"><Tag className="size-4" aria-hidden /> Coupon <strong>{applied}</strong> applied</span>
        <button type="button" onClick={onRemove} className="font-medium text-muted hover:text-fg">Remove</button>
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!code.trim()) return;
        setBusy(true);
        setError(null);
        try {
          await onApply(code.trim().toUpperCase());
          setCode("");
        } catch (err) {
          setError(err instanceof ApiRequestError ? (err.fields.couponCode ?? err.message) : errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="coupon" className="text-sm font-medium">Coupon code</label>
      <div className="flex gap-2">
        <input id="coupon" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. WELCOME10" aria-invalid={error ? true : undefined} aria-describedby={error ? "coupon-msg" : undefined} className={cn(inputStyles, "h-10 uppercase placeholder:normal-case")} />
        <Button type="submit" variant="secondary" loading={busy}>Apply</Button>
      </div>
      {error && <span id="coupon-msg" className="text-sm text-danger">{error}</span>}
    </form>
  );
}
