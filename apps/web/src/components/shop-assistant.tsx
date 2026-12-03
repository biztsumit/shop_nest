"use client";

import { assistantReplySchema, type AssistantReply } from "@shop/shared";
import { ImageOff, LoaderCircle, MessageCircle, Send, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { Price } from "./ui/price";

// The shop assistant: a chat in the corner of the storefront that finds products. No AI model:
// the API reads the message with plain rules and answers from the catalog (Phase 16). Each
// message stands alone; the buttons under a reply are whole messages, sent as if typed.
// Not on the admin area or checkout, where it would only be in the way.

type Turn = { from: "shopper"; text: string } | { from: "shop"; reply: AssistantReply };

const WELCOME: AssistantReply = {
  text: "Hi! Tell me what you're looking for, like \"cotton kurta under ₹2000\" or \"black hoodie size L\".",
  products: [],
  link: null,
  quickReplies: ["What's on sale?", "Help"],
};

const HIDDEN_ON = ["/admin", "/checkout"];

export function ShopAssistant() {
  const pathname = usePathname();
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

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setTurns((t) => [...t, { from: "shopper", text: message }]);
    setDraft("");
    setError(null);
    setBusy(true);
    try {
      const reply = assistantReplySchema.parse(await api("/assistant/messages", { method: "POST", body: { message } }));
      setTurns((t) => [...t, { from: "shop", reply }]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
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
          <p className="text-xs text-muted">Finds products for you</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close the chat" className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-fg">
          <X className="size-5" aria-hidden />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        {turns.map((turn, i) =>
          turn.from === "shopper" ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3 py-2 text-sm text-brand-fg">{turn.text}</p>
          ) : (
            <ShopTurn key={i} reply={turn.reply} buttons={i === last && !busy} onPick={send} />
          ),
        )}
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Looking…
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

// One reply: words, up to six products, a link to the products page, and (on the newest reply
// only) buttons for the next message
function ShopTurn({ reply, buttons, onPick }: { reply: AssistantReply; buttons: boolean; onPick: (text: string) => void }) {
  return (
    <div className="max-w-[92%] space-y-2">
      <p className="w-fit rounded-2xl rounded-bl-sm bg-subtle px-3 py-2 text-sm">{reply.text}</p>
      {reply.products.length > 0 && (
        <ul className="space-y-1.5">
          {reply.products.map((p) => (
            <li key={p.id}>
              <Link href={`/products/${p.slug}`} className="flex items-center gap-3 rounded-xl border border-line p-2 transition hover:bg-subtle">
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
            <button key={q} type="button" onClick={() => onPick(q)} className="rounded-full border border-line-strong px-3 py-1 text-xs hover:bg-subtle">
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
