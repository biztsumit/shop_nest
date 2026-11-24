-- CreateEnum
CREATE TYPE "return_resolution" AS ENUM ('REFUND', 'EXCHANGE');

-- AlterEnum
ALTER TYPE "return_status" ADD VALUE 'EXCHANGED';

-- AlterTable
ALTER TABLE "return_items" ADD COLUMN     "replacement_options" JSONB,
ADD COLUMN     "replacement_unit_price" INTEGER,
ADD COLUMN     "replacement_variant_id" UUID;

-- AlterTable
ALTER TABLE "returns" ADD COLUMN     "replacement_order_id" UUID,
ADD COLUMN     "resolution" "return_resolution" NOT NULL DEFAULT 'REFUND';

-- CreateIndex
CREATE UNIQUE INDEX "returns_replacement_order_id_key" ON "returns"("replacement_order_id");

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_replacement_order_id_fkey" FOREIGN KEY ("replacement_order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_replacement_variant_id_fkey" FOREIGN KEY ("replacement_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------- Written by hand ----------

-- A replacement has its price and options copied in together (and costs something)
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_replacement_copied"
  CHECK ((replacement_unit_price IS NULL) = (replacement_options IS NULL) AND (replacement_unit_price IS NULL OR replacement_unit_price > 0));

-- Only exchanges get a replacement order, and they're refunded to store credit (which pays for it)
ALTER TABLE "returns" ADD CONSTRAINT "returns_replacement_only_for_exchanges"
  CHECK (replacement_order_id IS NULL OR resolution = 'EXCHANGE');
ALTER TABLE "returns" ADD CONSTRAINT "returns_exchanges_to_store_credit"
  CHECK (resolution = 'REFUND' OR refund_to = 'STORE_CREDIT');
