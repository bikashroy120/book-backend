-- Records when a user confirmed their email address.
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- Staff accounts are created by an admin, who vouches for the address.
-- Customers and authors signed up themselves and are asked to verify.
UPDATE "User"
SET "emailVerifiedAt" = "createdAt"
WHERE "role" IN ('SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'WORKER');
