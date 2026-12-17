-- AlterTable
ALTER TABLE "ResearchObjective" ADD COLUMN     "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "products" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "runProgress" TEXT,
ADD COLUMN     "searchPlan" JSONB;

-- AlterTable
ALTER TABLE "ResearchResult" ADD COLUMN     "assessment" JSONB,
ADD COLUMN     "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "leadScore" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "leadType" TEXT NOT NULL DEFAULT 'UNCLEAR',
ADD COLUMN     "matchedQuery" TEXT;

