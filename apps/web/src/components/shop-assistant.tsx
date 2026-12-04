"use client";

import {
  assistantReplySchema,
  productDetailSchema,
  variantFits,
  variantLabel,
  type AssistantReply,
  type ProductDetail,
  type ProductVariant,
} from "@shop/shared";
import { Check, ImageOff, LoaderCircle, MessageCircle, Plus, Send, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, errorMessage } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { useCart } from "./cart-provider";
import { Price } from "./ui/price";

// The shop assistant: a chat in the corner of the storefront that finds products and puts them
// in the cart. No AI model: the API reads the message with plain rules and answers from the
// catalog (Phase 16). Each message stands alone; the buttons under a reply are whole messages,
// sent as if typed. Adding goes through the cart itself (useCart), exactly like the product
// page's button, so a guest's cart stays in this browser and stock is checked the same way.
// Not on the admin area or checkout, where it would only be in the way.

type Pick = AssistantReply["pick"];
type Turn =
  | { from: "shopper"; text: string }
  | { from: "shop"; reply: AssistantReply }
  | { from: "choose"; product: ProductDetail; variants: ProductVariant[] }
  | { from: "added"; name: string; label: string };

const NO_PICK: Pick = { colour: null, size: null };
const WELCOME: AssistantReply = {
  text: "Hi! Tell me what you're looking for, like \"cotton kurta under ₹2000\" or \"black hoodie size L\". I can add things to your cart, and tell you where your order is.",
  products: [],
  link: null,
  quickReplies: ["What's on sale?", "Track my order", "Help"],
  pick: NO_PICK,
  addToCart: null,
};

const HIDDEN_ON = ["/admin", "/checkout"];

const productDetail = async (slug: string): Promise<ProductDetail> => productDetailSchema.parse(await api(`/products/${slug}`));

export function ShopAssistant() {
  const pathname = usePathname();
  const cart = useCart();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([{ from: "shop", reply: WELCOME }]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // The newest message in view; the box ready to type in when the chat opens. Braces, not an
  // arrow that returns: newer browsers make scrollIntoView() return a Promise, and React would
  // take whatever an effect returns for its clean-up function ("destroy is not a function").
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns, busy, open]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  if (HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const say = (turn: Turn) => setTurns((t) => [...t, turn]);

  // Runs one step (a message, an add) with the "Looking…" line, and shows its error if it fails
  const step = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const putInCart = async (product: ProductDetail, variant: ProductVariant) => {
    await cart.add(product, variant, 1);
    say({ from: "added", name: product.name, label: variantLabel(variant.options) });
  };

  // An Add button: one variant that fits (or only one there is) goes straight in; otherwise the
  // ones in stock, to choose from
  const addProduct = (slug: string, pick: Pick) =>
    step(async () => {
      const product = await productDetail(slug);
      const inStock = product.variants.filter((v) => v.stock > 0);
      const fits = inStock.filter((v) => variantFits(v.options, pick));
      if (inStock.length === 0) {
        say({ from: "shop", reply: { ...WELCOME, quickReplies: [], text: `Sorry, ${product.name} is sold out right now.` } });
      } else if (fits.length === 1 || inStock.length === 1) {
        await putInCart(product, fits[0] ?? inStock[0]!);
      } else {
        say({ from: "choose", product, variants: fits.length ? fits : inStock });
      }
    });

  const send = (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    say({ from: "shopper", text: message });
    setDraft("");
    return step(async () => {
      const reply = assistantReplySchema.parse(await api("/assistant/messages", { method: "POST", body: { message } }));
      say({ from: "shop", reply });
      // "add the blanket to my cart", and it came down to one: add it now
      if (reply.addToCart) {
        const { slug, variantId } = reply.addToCart;
        const product = await productDetail(slug);
        const variant = product.variants.find((v) => v.id === variantId);
        if (variant) await putInCart(product, variant);
      }
    });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(draft);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-brand px-4 text-sm font-medium text-brand-fg shadow-pop transition hover:bg-brand-hover sm:right-6 sm:bottom-6"
      >
        <MessageCircle className="size-5" aria-hidden />
        Ask us
      </button>
    );
  }

  const last = turns.length - 1;
  return (
    <section
      aria-label="Shop assistant"
      onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
      className="fixed inset-x-2 bottom-2 z-40 flex max-h-[80dvh] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop sm:inset-x-auto sm:right-6 sm:bottom-6 sm:h-[560px] sm:w-[380px]"
    >
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Shop assistant</h2>
          <p className="text-xs text-muted">Products, your cart and your orders</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close the chat" className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-fg">
          <X className="size-5" aria-hidden />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        {turns.map((turn, i) => {
          const newest = i === last && !busy;
          switch (turn.from) {
            case "shopper":
              return <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3 py-2 text-sm text-brand-fg">{turn.text}</p>;
            case "shop":
              return <ShopTurn key={i} reply={turn.reply} buttons={newest} busy={busy} onPick={send} onAdd={(slug) => addProduct(slug, turn.reply.pick)} />;
            case "choose":
              return (
                <div key={i} className="max-w-[92%] space-y-2">
                  <Bubble>Which {turn.product.name}?</Bubble>
                  <div className="flex flex-wrap gap-1.5">
                    {turn.variants.map((v) => (
                      <button key={v.id} type="button" disabled={busy} onClick={() => step(() => putInCart(turn.product, v))} className={CHIP}>
                        {variantLabel(v.options) || "Add"}
                        {v.price !== turn.product.price && <span className="text-muted"> · <Price amount={v.price} size="sm" /></span>}
                      </button>
                    ))}
                  </div>
                </div>
              );
            case "added":
              return (
                <div key={i} className="max-w-[92%] space-y-2">
                  <Bubble>
                    <Check className="mr-1 inline size-4 text-success" aria-hidden />
                    Added {turn.name}{turn.label && ` (${turn.label})`} to your cart.
                  </Bubble>
                  {newest && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={cart.open} className={CHIP}>View cart</button>
                      <Link href="/checkout" className={CHIP}>Checkout</Link>
                    </div>
                  )}
                </div>
              );
          }
        })}
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> One moment…
          </p>
        )}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div ref={end} />
      </div>

      <form onSubmit={submit} className="flex gap-2 border-t border-line p-3">
        <input
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={300}
          placeholder="What are you looking for?"
          aria-label="Your message"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-sm outline-none focus:border-brand"
        />
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send" className="inline-flex size-10 items-center justify-center rounded-lg bg-brand text-brand-fg disabled:opacity-50">
          <Send className="size-4" aria-hidden />
        </button>
      </form>
    </section>
  );
}

const CHIP = "inline-flex items-center rounded-full border border-line-strong px-3 py-1 text-xs hover:bg-subtle disabled:opacity-50";

function Bubble({ children }: { children: ReactNode }) {
  return <p className="w-fit rounded-2xl rounded-bl-sm bg-subtle px-3 py-2 text-sm whitespace-pre-line">{children}</p>;
}

// One reply: words, up to six products (each with Add), a link to the products page, and (on
// the newest reply only) buttons for the next message
function ShopTurn({ reply, buttons, busy, onPick, onAdd }: {
  reply: AssistantReply;
  buttons: boolean;
  busy: boolean;
  onPick: (text: string) => void;
  onAdd: (slug: string) => void;
}) {
  return (
    <div className="max-w-[92%] space-y-2">
      <Bubble>{reply.text}</Bubble>
      {reply.products.length > 0 && (
        <ul className="space-y-1.5">
          {reply.products.map((p) => (
            <li key={p.id} className="flex items-center gap-2 rounded-xl border border-line p-2">
              {/* The link and the button side by side: a button may not sit inside a link */}
              <Link href={`/products/${p.slug}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:opacity-80">
                <span className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-subtle">
                  {p.image ? (
                    <Image src={p.image.url} alt="" fill sizes="48px" className={cn("object-cover", !p.inStock && "opacity-60 grayscale")} />
                  ) : (
                    <ImageOff className="m-auto mt-3.5 size-5 text-faint" aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 text-sm font-medium">{p.name}</span>
                  <span className="flex items-center gap-2 text-xs">
                    {p.variantCount > 1 && <span className="text-muted">from</span>}
                    <Price amount={p.price} compareAt={p.compareAtPrice} size="sm" />
                    {!p.inStock && <span className="text-muted">Out of stock</span>}
                  </span>
                </span>
              </Link>
              {p.inStock && !reply.addToCart && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAdd(p.slug)}
                  aria-label={`Add ${p.name} to your cart`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line-strong px-2 text-xs font-medium hover:bg-subtle disabled:opacity-50"
                >
                  <Plus className="size-3.5" aria-hidden /> Add
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {reply.link && (
        <Link href={reply.link.href} className="inline-block text-sm font-medium text-brand hover:underline">{reply.link.label} →</Link>
      )}
      {buttons && reply.quickReplies.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {reply.quickReplies.map((q) => (
            <button key={q} type="button" onClick={() => onPick(q)} className={CHIP}>{q}</button>
          ))}
        </div>
      )}
    </div>
  );
}
