import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProductCard, ProductGrid } from "@/components/product-card";
import { RecentlyViewed } from "@/components/recently-viewed";
import { Stars } from "@/components/ui/stars";
import { getProduct, getReviews, getSimilar } from "@/lib/catalog";
import { plural } from "@/lib/format";
import { ChoiceProvider } from "./choice";
import { Gallery } from "./gallery";
import { PurchasePanel } from "./purchase-panel";
import { ReviewsSection } from "./reviews-section";

export async function generateMetadata({ params }: PageProps<"/products/[slug]">): Promise<Metadata> {
  const product = await getProduct((await params).slug);
  return product ? { title: product.name, description: product.description.slice(0, 160) } : { title: "Not found" };
}

export default function ProductPage({ params }: PageProps<"/products/[slug]">) {
  return (
    <Suspense fallback={<ProductSkeleton />}>
      <ProductView params={params} />
    </Suspense>
  );
}

async function ProductView({ params }: Pick<PageProps<"/products/[slug]">, "params">) {
  const { slug } = await params;
  const [product, reviews] = await Promise.all([getProduct(slug), getReviews(slug)]);
  if (!product) notFound();

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="text-sm text-muted">
          <Link href="/" className="hover:text-fg">Home</Link> <span aria-hidden>/</span>{" "}
          <Link href="/products" className="hover:text-fg">Shop all</Link>
          {product.category && (
            <>
              {" "}<span aria-hidden>/</span>{" "}
              <Link href={`/products?category=${product.category.slug}`} className="hover:text-fg">{product.category.name}</Link>
            </>
          )}
        </nav>

        <ChoiceProvider variants={product.variants}>
        <div className="grid gap-8 md:grid-cols-2 md:gap-12">
          <Gallery images={product.images} name={product.name} />

          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{product.name}</h1>
              {product.rating.count > 0 ? (
                <a href="#reviews" className="flex w-fit items-center gap-2 text-sm text-muted hover:text-fg">
                  <Stars rating={product.rating.average ?? 0} />
                  <span>{product.rating.average?.toFixed(1)} · {plural(product.rating.count, "review")}</span>
                </a>
              ) : (
                <a href="#reviews" className="w-fit text-sm text-muted hover:text-fg">No reviews yet</a>
              )}
            </div>

            <PurchasePanel product={product} />

            {product.description && (
              <section className="flex flex-col gap-2 border-t border-line pt-5">
                <h2 className="font-semibold">About this product</h2>
                <p className="leading-relaxed whitespace-pre-line text-muted">{product.description}</p>
              </section>
            )}
          </div>
        </div>
        </ChoiceProvider>
      </div>

      <ReviewsSection slug={product.slug} rating={product.rating} firstPage={reviews} />

      <Suspense fallback={null}>
        <YouMayAlsoLike slug={product.slug} />
      </Suspense>
      <RecentlyViewed current={product.slug} />
    </div>
  );
}

// Streams in after the product: same category first, close in price; nothing to show, no section
async function YouMayAlsoLike({ slug }: { slug: string }) {
  const similar = await getSimilar(slug);
  if (similar.length === 0) return null;
  return (
    <section className="flex flex-col gap-5" aria-labelledby="you-may-also-like">
      <h2 id="you-may-also-like" className="text-2xl font-semibold tracking-tight">You may also like</h2>
      <ProductGrid>
        {similar.map((p) => <ProductCard key={p.id} product={p} />)}
      </ProductGrid>
    </section>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid gap-8 md:grid-cols-2 md:gap-12" aria-busy>
      <div className="aspect-square animate-pulse rounded-2xl bg-subtle" />
      <div className="flex flex-col gap-4">
        <div className="h-9 w-3/4 animate-pulse rounded-lg bg-subtle" />
        <div className="h-5 w-1/3 animate-pulse rounded bg-subtle" />
        <div className="h-8 w-1/4 animate-pulse rounded bg-subtle" />
        <div className="h-24 animate-pulse rounded-lg bg-subtle" />
      </div>
    </div>
  );
}
