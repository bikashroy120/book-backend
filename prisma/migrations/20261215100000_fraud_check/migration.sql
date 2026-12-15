-- CreateTable
CREATE TABLE "FraudCheckSettings" (
    "id" TEXT NOT NULL DEFAULT 'fraudbd',
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "sandbox" BOOLEAN NOT NULL DEFAULT false,
    "apiKey" TEXT,
    "cacheHours" INTEGER NOT NULL DEFAULT 24,
    "lastTestedAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestMessage" VARCHAR(300),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FraudCheckSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FraudCheckResult" (
    "phone" VARCHAR(11) NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "success" INTEGER NOT NULL DEFAULT 0,
    "cancel" INTEGER NOT NULL DEFAULT 0,
    "successRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "riskLevel" VARCHAR(10) NOT NULL,
    "sandbox" BOOLEAN NOT NULL DEFAULT false,
    "couriers" JSONB NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkedById" TEXT,

    CONSTRAINT "FraudCheckResult_pkey" PRIMARY KEY ("phone")
);

-- CreateIndex
CREATE INDEX "FraudCheckResult_checkedAt_idx" ON "FraudCheckResult"("checkedAt");

