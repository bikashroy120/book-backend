CREATE TYPE "FulfillmentType" AS ENUM ('STANDARD', 'PRE_ORDER');
CREATE TYPE "FulfillmentStatus" AS ENUM (
    'WAITING_FOR_STOCK',
    'READY_TO_SHIP',
    'IN_TRANSIT',
    'DELIVERED',
    'FAILED',
    'RETURNED',
    'CANCELLED'
);

ALTER TYPE "DeliveryStatus"
ADD VALUE 'PARTIALLY_DELIVERED';

ALTER TABLE "Book"
ADD COLUMN "preOrderReleaseDate" TIMESTAMP(3);

CREATE TABLE "OrderFulfillment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" "FulfillmentType" NOT NULL,
    "status" "FulfillmentStatus" NOT NULL,
    "releaseDate" TIMESTAMP(3),
    "deliveryCharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "stockReserved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderFulfillment_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OrderItem"
ADD COLUMN "fulfillmentId" TEXT;

ALTER TABLE "Shipment"
ADD COLUMN "fulfillmentId" TEXT;

INSERT INTO "OrderFulfillment" (
    "id",
    "orderId",
    "type",
    "status",
    "deliveryCharge",
    "stockReserved",
    "createdAt",
    "updatedAt"
)
SELECT
    'legacy-' || o."id",
    o."id",
    'STANDARD'::"FulfillmentType",
    CASE
        WHEN o."status" = 'CANCELLED' THEN 'CANCELLED'::"FulfillmentStatus"
        WHEN o."status" = 'RETURNED' OR o."deliveryStatus" = 'RETURNED'
            THEN 'RETURNED'::"FulfillmentStatus"
        WHEN o."status" = 'COMPLETED'
            OR o."deliveryStatus" IN ('DELIVERED', 'COUNTER_HANDOVER')
            THEN 'DELIVERED'::"FulfillmentStatus"
        WHEN o."deliveryStatus" = 'IN_TRANSIT'
            THEN 'IN_TRANSIT'::"FulfillmentStatus"
        WHEN o."deliveryStatus" = 'FAILED'
            THEN 'FAILED'::"FulfillmentStatus"
        ELSE 'READY_TO_SHIP'::"FulfillmentStatus"
    END,
    o."deliveryCharge",
    o."status" NOT IN ('CANCELLED', 'RETURNED')
        AND o."deliveryStatus" <> 'RETURNED',
    o."createdAt",
    o."updatedAt"
FROM "Order" o;

UPDATE "OrderItem" oi
SET "fulfillmentId" = 'legacy-' || oi."orderId";

UPDATE "Shipment" s
SET "fulfillmentId" = 'legacy-' || s."orderId";

ALTER TABLE "OrderItem"
ALTER COLUMN "fulfillmentId" SET NOT NULL;

ALTER TABLE "Shipment"
ALTER COLUMN "fulfillmentId" SET NOT NULL;

CREATE UNIQUE INDEX "OrderFulfillment_orderId_type_key"
ON "OrderFulfillment"("orderId", "type");

CREATE INDEX "OrderFulfillment_type_status_releaseDate_idx"
ON "OrderFulfillment"("type", "status", "releaseDate");

CREATE INDEX "OrderItem_fulfillmentId_idx"
ON "OrderItem"("fulfillmentId");

CREATE INDEX "Shipment_fulfillmentId_idx"
ON "Shipment"("fulfillmentId");

ALTER TABLE "OrderFulfillment"
ADD CONSTRAINT "OrderFulfillment_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderItem"
ADD CONSTRAINT "OrderItem_fulfillmentId_fkey"
FOREIGN KEY ("fulfillmentId") REFERENCES "OrderFulfillment"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Shipment"
ADD CONSTRAINT "Shipment_fulfillmentId_fkey"
FOREIGN KEY ("fulfillmentId") REFERENCES "OrderFulfillment"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
