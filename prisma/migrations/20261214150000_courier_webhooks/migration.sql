-- Courier webhooks: shared secret and last-received time. Additive only.
-- AlterTable
ALTER TABLE "CourierIntegration" ADD COLUMN     "lastWebhookAt" TIMESTAMP(3),
ADD COLUMN     "webhookSecret" TEXT;

