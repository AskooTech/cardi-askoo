-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "address" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "onboardingCompleted" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "mediaId" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "pipelineManual" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ResearchObjective" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "hashtags" TEXT[],
    "region" TEXT NOT NULL,
    "platforms" TEXT[],
    "intervalHours" INTEGER NOT NULL DEFAULT 24,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchObjective_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchMessage" (
    "id" TEXT NOT NULL,
    "objectiveId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchResult" (
    "id" TEXT NOT NULL,
    "objectiveId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'POST',
    "status" TEXT NOT NULL DEFAULT 'NOT_PROGRESSED',
    "template" TEXT,
    "vendorFeedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionReview" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "direction" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "items" JSONB,
    "amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'IDR',
    "occurredOn" TEXT,
    "invoiceNumber" TEXT,
    "reason" TEXT,
    "validation" TEXT NOT NULL DEFAULT 'UNREVIEWED',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResearchObjective_enabled_nextRunAt_idx" ON "ResearchObjective"("enabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "ResearchObjective_vendorId_createdAt_idx" ON "ResearchObjective"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchMessage_objectiveId_createdAt_idx" ON "ResearchMessage"("objectiveId", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchResult_objectiveId_status_idx" ON "ResearchResult"("objectiveId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchResult_objectiveId_url_key" ON "ResearchResult"("objectiveId", "url");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionReview_messageId_key" ON "TransactionReview"("messageId");

-- CreateIndex
CREATE INDEX "TransactionReview_status_availableAt_idx" ON "TransactionReview"("status", "availableAt");

-- AddForeignKey
ALTER TABLE "ResearchObjective" ADD CONSTRAINT "ResearchObjective_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchMessage" ADD CONSTRAINT "ResearchMessage_objectiveId_fkey" FOREIGN KEY ("objectiveId") REFERENCES "ResearchObjective"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchResult" ADD CONSTRAINT "ResearchResult_objectiveId_fkey" FOREIGN KEY ("objectiveId") REFERENCES "ResearchObjective"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionReview" ADD CONSTRAINT "TransactionReview_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

