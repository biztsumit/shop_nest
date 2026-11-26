"use client";

import { parseViewed, productSummarySchema, rememberViewed, type ProductSummary } from "@shop/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { ProductCard, ProductGrid } from "./product-card";

// The list lives in this browser only: no account needed, nothing sent to a tracking service
const KEY = "shop:recently-viewed";
const SHOWN = 4;

const read = (): string[] => {
  try {
    return parseViewed(localStorage.getItem(KEY));
  } catch {
    return [];   // storage blocked (private mode, strict settings): no list, no error
  }
};
const write = (list: string[]): void => {
  try {
    if (list.length > 0) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: nothing is remembered
  }
};

// "Recently viewed". On a product page, `current` is that product: it's remembered for next time,
// and not shown here (the shopper is looking at it).
export function RecentlyViewed({ current }: { current?: string }) {
  const [products, setProducts] = useState<ProductSummary[]>([]);

  useEffect(() => {
    const before = read();
    if (current) write(rememberViewed(before, current));
    const wanted = before.filter((slug) => slug !== current).slice(0, SHOWN);
    if (wanted.length === 0) return;
    let cancelled = false;
    api(`/products/lookup?slugs=${wanted.map(encodeURIComponent).join(",")}`)
      .then((body) => {
        if (!cancelled) setProducts(productSummarySchema.array().parse(body));
      })
      .catch(() => {});   // a nice extra: if it fails, the section just isn't there
    return () => {
      cancelled = true;
    };
  }, [current]);

  if (products.length === 0) return null;
  const clear = () => {
    write(current ? [current] : []);
    setProducts([]);
  };

  return (
    <section className="flex flex-col gap-5" aria-labelledby="recently-viewed">
      <div className="flex items-end justify-between gap-4">
        <h2 id="recently-viewed" className="text-2xl font-semibold tracking-tight">Recently viewed</h2>
        <button type="button" onClick={clear} className="text-sm font-medium text-muted hover:text-fg hover:underline">Clear</button>
      </div>
      <ProductGrid>
        {products.map((p) => <ProductCard key={p.id} product={p} />)}
      </ProductGrid>
    </section>
  );
}
