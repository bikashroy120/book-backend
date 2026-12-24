-- Readers may sign up with an email address, a phone number or both.
-- Postgres unique indexes allow many NULLs, so "User_email_key" stays.
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
