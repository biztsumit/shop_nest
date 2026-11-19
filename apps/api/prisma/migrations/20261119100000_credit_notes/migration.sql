-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "number" VARCHAR(16) NOT NULL,
    "financial_year" CHAR(7) NOT NULL,
    "serial" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_counters" (
    "financial_year" CHAR(7) NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "credit_note_counters_pkey" PRIMARY KEY ("financial_year")
);

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_refund_id_key" ON "credit_notes"("refund_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_number_key" ON "credit_notes"("number");

-- CreateIndex
CREATE INDEX "credit_notes_order_id_idx" ON "credit_notes"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_financial_year_serial_key" ON "credit_notes"("financial_year", "serial");

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------- Added by hand ----------

ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_serial_positive" CHECK (serial > 0);
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_amount_positive" CHECK (amount > 0);
ALTER TABLE "credit_note_counters" ADD CONSTRAINT "credit_note_counters_last_positive" CHECK (last > 0);

-- APPEND-ONLY, like invoices: an issued credit note is a tax record, never edited or deleted.
-- TRUNCATE (the tests) doesn't run row triggers.
CREATE FUNCTION credit_notes_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'credit notes are append-only: an issued credit note is never changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER credit_notes_no_update_or_delete
BEFORE UPDATE OR DELETE ON "credit_notes"
FOR EACH ROW EXECUTE FUNCTION credit_notes_append_only();
