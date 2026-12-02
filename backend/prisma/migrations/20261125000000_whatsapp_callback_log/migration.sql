CREATE TABLE "WhatsAppCallback" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "phoneNumber" TEXT,
    "recipientNumber" TEXT,
    "businessId" TEXT,
    "callback" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppCallback_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WhatsAppCallback_connectionId_externalId_key" ON "WhatsAppCallback"("connectionId", "externalId");
CREATE INDEX "WhatsAppCallback_connectionId_createdAt_idx" ON "WhatsAppCallback"("connectionId", "createdAt");
CREATE INDEX "WhatsAppCallback_businessId_createdAt_idx" ON "WhatsAppCallback"("businessId", "createdAt");

ALTER TABLE "WhatsAppCallback" ADD CONSTRAINT "WhatsAppCallback_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
