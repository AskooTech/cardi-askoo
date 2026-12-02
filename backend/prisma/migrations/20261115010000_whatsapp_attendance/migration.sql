-- CreateEnum
CREATE TYPE "AttendanceIntent" AS ENUM ('CLOCK_IN', 'CLOCK_OUT', 'INVOICE', 'OTHER');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PENDING', 'IGNORED', 'VERIFIED', 'REVIEW');

-- AlterTable
ALTER TABLE "Connection" ADD COLUMN     "accessToken" BYTEA;

-- CreateTable
CREATE TABLE "WhatsAppGroup" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "externalId" TEXT,
    "name" TEXT NOT NULL,
    "inviteUrl" TEXT,
    "failed" BOOLEAN NOT NULL DEFAULT false,
    "attendanceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdInCardi" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "WhatsAppGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceMember" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "whatsappUserId" TEXT,
    "referencePhoto" BYTEA NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceEvent" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "memberId" TEXT,
    "mediaId" TEXT,
    "intent" "AttendanceIntent",
    "status" "AttendanceStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppGroup_connectionId_requestId_key" ON "WhatsAppGroup"("connectionId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppGroup_connectionId_externalId_key" ON "WhatsAppGroup"("connectionId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceMember_groupId_phone_key" ON "AttendanceMember"("groupId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceMember_groupId_whatsappUserId_key" ON "AttendanceMember"("groupId", "whatsappUserId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceEvent_messageId_key" ON "AttendanceEvent"("messageId");

-- CreateIndex
CREATE INDEX "AttendanceEvent_status_availableAt_idx" ON "AttendanceEvent"("status", "availableAt");

-- CreateIndex
CREATE INDEX "AttendanceEvent_groupId_status_idx" ON "AttendanceEvent"("groupId", "status");

-- AddForeignKey
ALTER TABLE "WhatsAppGroup" ADD CONSTRAINT "WhatsAppGroup_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceMember" ADD CONSTRAINT "AttendanceMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "WhatsAppGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "WhatsAppGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

