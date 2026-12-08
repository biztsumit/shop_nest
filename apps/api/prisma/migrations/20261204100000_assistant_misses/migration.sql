-- What shoppers typed in the shop assistant that it didn't understand: words and counts only
-- CreateEnum
CREATE TYPE "assistant_miss_kind" AS ENUM ('UNCLEAR', 'NO_MATCH', 'PARTIAL');

-- CreateTable
CREATE TABLE "assistant_misses" (
    "id" UUID NOT NULL,
    "kind" "assistant_miss_kind" NOT NULL,
    "phrase" VARCHAR(100) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "first_seen_on" DATE NOT NULL,
    "last_seen_on" DATE NOT NULL,

    CONSTRAINT "assistant_misses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assistant_misses_kind_phrase_key" ON "assistant_misses"("kind", "phrase");

-- CreateIndex
CREATE INDEX "assistant_misses_last_seen_on_idx" ON "assistant_misses"("last_seen_on");
