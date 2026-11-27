-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "buyer_business_name" VARCHAR(200),
ADD COLUMN     "buyer_gstin" VARCHAR(15);


-- Both or neither: a GSTIN always comes with the business's name
ALTER TABLE "orders" ADD CONSTRAINT "orders_business_complete" CHECK (("buyer_gstin" IS NULL) = ("buyer_business_name" IS NULL));
