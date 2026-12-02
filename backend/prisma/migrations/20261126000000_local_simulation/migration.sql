ALTER TABLE "Connection" ADD COLUMN "isSimulation" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "simulationProfile" JSONB;
ALTER TABLE "Message" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'INBOUND';
ALTER TABLE "WhatsAppGroup" ADD COLUMN "simulationInviteHash" TEXT, ADD COLUMN "simulationInviteExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "WhatsAppGroup_simulationInviteHash_key" ON "WhatsAppGroup"("simulationInviteHash");
ALTER TABLE "AttendanceMember" ALTER COLUMN "referencePhoto" DROP NOT NULL;
CREATE TABLE "SimulationCallback" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "messageId" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reply" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SimulationCallback_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SimulationCallback_messageId_key" ON "SimulationCallback"("messageId");
CREATE INDEX "SimulationCallback_status_availableAt_idx" ON "SimulationCallback"("status", "availableAt");
