-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "size_guide" JSONB;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "fit_note" VARCHAR(200) NOT NULL DEFAULT '';

