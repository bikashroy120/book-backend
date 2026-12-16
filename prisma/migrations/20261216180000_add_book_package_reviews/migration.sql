ALTER TABLE "Review"
  ALTER COLUMN "bookId" DROP NOT NULL,
  ADD COLUMN "bundleId" TEXT;

ALTER TABLE "Review"
  ADD CONSTRAINT "Review_product_check"
  CHECK (("bookId" IS NOT NULL AND "bundleId" IS NULL) OR ("bookId" IS NULL AND "bundleId" IS NOT NULL));

CREATE UNIQUE INDEX "Review_bundleId_userId_key" ON "Review"("bundleId", "userId");
CREATE INDEX "Review_bundleId_status_createdAt_idx" ON "Review"("bundleId", "status", "createdAt");

ALTER TABLE "Review"
  ADD CONSTRAINT "Review_bundleId_fkey"
  FOREIGN KEY ("bundleId") REFERENCES "BookBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderItem"
  ADD COLUMN "bundleIdSnapshot" TEXT;

WITH unique_package_titles AS (
  SELECT "title"
  FROM "BookBundle"
  GROUP BY "title"
  HAVING COUNT(*) = 1
)
UPDATE "OrderItem" AS order_item
SET "bundleIdSnapshot" = bundle."id"
FROM "BookBundle" AS bundle
JOIN unique_package_titles AS unique_title
  ON unique_title."title" = bundle."title"
WHERE order_item."bundleTitleSnapshot" = bundle."title";
