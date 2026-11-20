-- Return numbers: RT000001, RT000002... (like order numbers, never handed out twice)
CREATE SEQUENCE "return_number_seq";

-- CreateEnum
CREATE TYPE "return_status" AS ENUM ('REQUESTED', 'APPROVED', 'RECEIVED', 'REFUNDED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "return_reason" AS ENUM ('WRONG_SIZE', 'DAMAGED', 'NOT_AS_DESCRIBED', 'WRONG_ITEM', 'CHANGED_MIND', 'OTHER');

-- AlterTable
ALTER TABLE "shipments" ADD COLUMN     "return_id" UUID;

-- CreateTable
CREATE TABLE "returns" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('RT'::text || lpad((nextval('return_number_seq'::regclass))::text, 6, '0'::text)),
    "order_id" UUID NOT NULL,
    "status" "return_status" NOT NULL DEFAULT 'REQUESTED',
    "reason" "return_reason" NOT NULL,
    "note" VARCHAR(500) NOT NULL DEFAULT '',
    "refund_amount" INTEGER NOT NULL,
    "rejection_reason" VARCHAR(300),
    "refunding_at" TIMESTAMPTZ(3),
    "refund_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "refunded_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_items" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "returns_number_key" ON "returns"("number");

-- CreateIndex
CREATE UNIQUE INDEX "returns_refund_id_key" ON "returns"("refund_id");

-- CreateIndex
CREATE INDEX "returns_order_id_idx" ON "returns"("order_id");

-- CreateIndex
CREATE INDEX "returns_status_created_at_idx" ON "returns"("status", "created_at");

-- CreateIndex
CREATE INDEX "return_items_order_item_id_idx" ON "return_items"("order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "return_items_return_id_order_item_id_key" ON "return_items"("return_id", "order_item_id");

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------- Added by hand ----------

ALTER SEQUENCE "return_number_seq" OWNED BY "returns"."number";

ALTER TABLE "return_items" ADD CONSTRAINT "return_items_quantity_positive" CHECK (quantity > 0);
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_amount_not_negative" CHECK (amount >= 0);
ALTER TABLE "returns" ADD CONSTRAINT "returns_refund_amount_not_negative" CHECK (refund_amount >= 0);
-- A rejected return says why
ALTER TABLE "returns" ADD CONSTRAINT "returns_rejected_has_reason" CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL);
-- Refunded means there's a refund to show for it
ALTER TABLE "returns" ADD CONSTRAINT "returns_refunded_has_refund" CHECK (status <> 'REFUNDED' OR refund_id IS NOT NULL);

-- At most ONE open return per order: a second request (two tabs, two clicks) stops here
CREATE UNIQUE INDEX "returns_one_open_per_order" ON "returns"("order_id") WHERE status IN ('REQUESTED', 'APPROVED', 'RECEIVED');

-- Shipments: one active parcel going OUT per order, as before, and now separately one active
-- return pickup per return
DROP INDEX "shipments_one_active_per_order";
CREATE UNIQUE INDEX "shipments_one_active_per_order" ON "shipments"("order_id") WHERE "cancelled_at" IS NULL AND "return_id" IS NULL;
CREATE UNIQUE INDEX "shipments_one_active_per_return" ON "shipments"("return_id") WHERE "cancelled_at" IS NULL AND "return_id" IS NOT NULL;
