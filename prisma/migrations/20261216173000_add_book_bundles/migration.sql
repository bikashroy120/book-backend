CREATE TYPE "BundleDiscountType" AS ENUM ('PERCENTAGE', 'FIXED_PRICE');

CREATE TABLE "BookBundle" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT,
  "discountType" "BundleDiscountType" NOT NULL DEFAULT 'PERCENTAGE',
  "discountValue" DECIMAL(10,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookBundle_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookBundleItem" (
  "id" TEXT NOT NULL,
  "bundleId" TEXT NOT NULL,
  "bookId" TEXT NOT NULL,
  CONSTRAINT "BookBundleItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CartBundleItem" (
  "userId" TEXT NOT NULL,
  "bundleId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CartBundleItem_pkey" PRIMARY KEY ("userId", "bundleId")
);

ALTER TABLE "OrderItem" ADD COLUMN "bundleTitleSnapshot" TEXT;

CREATE UNIQUE INDEX "BookBundle_slug_key" ON "BookBundle"("slug");
CREATE INDEX "BookBundle_isActive_createdAt_idx" ON "BookBundle"("isActive", "createdAt");
CREATE UNIQUE INDEX "BookBundleItem_bundleId_bookId_key" ON "BookBundleItem"("bundleId", "bookId");
CREATE INDEX "BookBundleItem_bookId_idx" ON "BookBundleItem"("bookId");
CREATE INDEX "CartBundleItem_bundleId_idx" ON "CartBundleItem"("bundleId");

ALTER TABLE "BookBundleItem"
ADD CONSTRAINT "BookBundleItem_bundleId_fkey"
FOREIGN KEY ("bundleId") REFERENCES "BookBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BookBundleItem"
ADD CONSTRAINT "BookBundleItem_bookId_fkey"
FOREIGN KEY ("bookId") REFERENCES "Book"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CartBundleItem"
ADD CONSTRAINT "CartBundleItem_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CartBundleItem"
ADD CONSTRAINT "CartBundleItem_bundleId_fkey"
FOREIGN KEY ("bundleId") REFERENCES "BookBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
