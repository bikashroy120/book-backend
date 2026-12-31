-- Additive only: one amount for the whole book, without a type breakdown.
ALTER TYPE "ProductionCostType" ADD VALUE IF NOT EXISTS 'FULL';
