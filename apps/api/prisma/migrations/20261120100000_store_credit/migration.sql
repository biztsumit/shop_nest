-- CreateEnum
CREATE TYPE "refund_to" AS ENUM ('ORIGINAL', 'STORE_CREDIT');

-- CreateEnum
CREATE TYPE "store_credit_kind" AS ENUM ('REFUND', 'ORDER_PAYMENT', 'ORDER_RELEASED');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "store_credit_used" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "store_credit" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "returns" ADD COLUMN     "refund_to" "refund_to" NOT NULL DEFAULT 'ORIGINAL';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "store_credit" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "store_credit_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "kind" "store_credit_kind" NOT NULL,
    "order_id" UUID,
    "refund_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_credit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_credit_entries_refund_id_key" ON "store_credit_entries"("refund_id");

-- CreateIndex
CREATE INDEX "store_credit_entries_user_id_id_idx" ON "store_credit_entries"("user_id", "id" DESC);

-- CreateIndex
CREATE INDEX "store_credit_entries_order_id_idx" ON "store_credit_entries"("order_id");

-- AddForeignKey
ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Written by hand ----------

-- The balance can't go below zero: spending is a conditional UPDATE, and this is the backstop
ALTER TABLE "users" ADD CONSTRAINT "users_store_credit_not_negative" CHECK (store_credit >= 0);

-- Store credit pays for part (or all) of an order's total, and only for orders paid online (the
-- courier collects the whole amount of a cash-on-delivery order)
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_credit_used_within_total"
  CHECK (store_credit_used >= 0 AND store_credit_used <= total);
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_credit_only_online"
  CHECK (store_credit_used = 0 OR payment_method = 'ONLINE');

-- A refund's store credit part is part of its amount. What isn't store credit goes back the way
-- it was paid: online (payment_id set) or cash on delivery (a reference). All store credit:
-- neither.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_store_credit_within_amount"
  CHECK (store_credit >= 0 AND store_credit <= amount);
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_online_or_cash";
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_online_or_cash"
  CHECK (CASE WHEN store_credit = amount
              THEN payment_id IS NULL AND reference IS NULL
              ELSE (payment_id IS NULL) = (reference IS NOT NULL) END);

ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_amount_not_zero" CHECK (amount <> 0);
ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_balance_not_negative" CHECK (balance_after >= 0);
-- A refund line names its refund; spending and giving back name their order
ALTER TABLE "store_credit_entries" ADD CONSTRAINT "store_credit_entries_says_why"
  CHECK ((kind = 'REFUND') = (refund_id IS NOT NULL) AND (kind = 'REFUND' OR order_id IS NOT NULL));

-- APPEND-ONLY: the history of what the shop owes a shopper is never rewritten.
-- TRUNCATE (the tests) doesn't run row triggers.
CREATE FUNCTION store_credit_entries_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'store credit entries are append-only: put a mistake right with a new entry';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER store_credit_entries_no_update_or_delete
BEFORE UPDATE OR DELETE ON "store_credit_entries"
FOR EACH ROW EXECUTE FUNCTION store_credit_entries_append_only();
