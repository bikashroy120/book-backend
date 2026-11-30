CREATE TYPE "FollowUpStatus" AS ENUM (
  'PENDING',
  'CALLBACK_REQUESTED',
  'INTERESTED',
  'HOT_LEAD',
  'PLACED_ORDER'
);

CREATE TYPE "BookSubmissionStatus" AS ENUM (
  'PENDING',
  'REVISION_REQUESTED',
  'APPROVED',
  'REJECTED'
);

ALTER TABLE "User"
  ADD COLUMN "jobTitle" TEXT,
  ADD COLUMN "department" TEXT,
  ADD COLUMN "joinedAt" DATE,
  ADD COLUMN "shiftStart" TEXT,
  ADD COLUMN "shiftEnd" TEXT,
  ADD COLUMN "monthlySalary" DECIMAL(12,2);

CREATE TABLE "EmployeeAttendance" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "workDate" DATE NOT NULL,
  "checkInAt" TIMESTAMP(3) NOT NULL,
  "checkOutAt" TIMESTAMP(3),
  "checkInNote" VARCHAR(500),
  "checkOutNote" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeAttendance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeActivity" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FollowUp" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "assignedToId" TEXT,
  "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
  "nextFollowUpAt" TIMESTAMP(3),
  "latestNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FollowUpLog" (
  "id" TEXT NOT NULL,
  "followUpId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "status" "FollowUpStatus",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FollowUpLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookSubmission" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "reviewerId" TEXT,
  "title" TEXT NOT NULL,
  "submittedData" JSONB NOT NULL,
  "status" "BookSubmissionStatus" NOT NULL DEFAULT 'PENDING',
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookSubmission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeAttendance_employeeId_workDate_key"
  ON "EmployeeAttendance"("employeeId", "workDate");
CREATE INDEX "EmployeeAttendance_workDate_idx"
  ON "EmployeeAttendance"("workDate");
CREATE INDEX "EmployeeActivity_employeeId_createdAt_idx"
  ON "EmployeeActivity"("employeeId", "createdAt");
CREATE UNIQUE INDEX "FollowUp_customerId_key" ON "FollowUp"("customerId");
CREATE INDEX "FollowUp_assignedToId_status_updatedAt_idx"
  ON "FollowUp"("assignedToId", "status", "updatedAt");
CREATE INDEX "FollowUp_status_updatedAt_idx"
  ON "FollowUp"("status", "updatedAt");
CREATE INDEX "FollowUpLog_followUpId_createdAt_idx"
  ON "FollowUpLog"("followUpId", "createdAt");
CREATE INDEX "BookSubmission_authorId_status_createdAt_idx"
  ON "BookSubmission"("authorId", "status", "createdAt");
CREATE INDEX "BookSubmission_status_createdAt_idx"
  ON "BookSubmission"("status", "createdAt");

ALTER TABLE "EmployeeAttendance"
  ADD CONSTRAINT "EmployeeAttendance_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeActivity"
  ADD CONSTRAINT "EmployeeActivity_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUp"
  ADD CONSTRAINT "FollowUp_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUp"
  ADD CONSTRAINT "FollowUp_assignedToId_fkey"
  FOREIGN KEY ("assignedToId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FollowUpLog"
  ADD CONSTRAINT "FollowUpLog_followUpId_fkey"
  FOREIGN KEY ("followUpId") REFERENCES "FollowUp"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUpLog"
  ADD CONSTRAINT "FollowUpLog_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookSubmission"
  ADD CONSTRAINT "BookSubmission_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "AuthorProfile"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookSubmission"
  ADD CONSTRAINT "BookSubmission_reviewerId_fkey"
  FOREIGN KEY ("reviewerId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
