ALTER TABLE "AuthorApplication"
  ADD COLUMN "fullName" TEXT,
  ADD COLUMN "email" TEXT,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "writingSince" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "primaryGenre" TEXT,
  ADD COLUMN "shortBio" TEXT,
  ALTER COLUMN "introduction" DROP NOT NULL,
  ALTER COLUMN "motivation" DROP NOT NULL;
