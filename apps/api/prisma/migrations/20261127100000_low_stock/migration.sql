-- Low-stock alerts: each variant's own "warn me at" number, and when the warning went out
ALTER TABLE "product_variants" ADD COLUMN     "low_stock_alerted_at" TIMESTAMPTZ(3),
ADD COLUMN     "low_stock_at" INTEGER NOT NULL DEFAULT 5;

-- The same range as lowStockAtSchema in @shop/shared
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_low_stock_at_range" CHECK ("low_stock_at" BETWEEN 0 AND 100000);

-- What's already low when this ships isn't emailed about all at once: it's on the dashboard
UPDATE "product_variants" SET "low_stock_alerted_at" = now() WHERE "stock" <= "low_stock_at";
