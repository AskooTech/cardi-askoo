-- AlterTable
ALTER TABLE "ResearchObjective" ADD COLUMN     "runRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "searchEvidence" JSONB;

