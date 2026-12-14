-- Additive only: lets expense profiles record transport costs.
ALTER TYPE "ProductionCostType" ADD VALUE IF NOT EXISTS 'TRANSPORT';
