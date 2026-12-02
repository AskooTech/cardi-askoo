CREATE TYPE "ChatStatus" AS ENUM ('BOT', 'HUMAN', 'COMPLETED');
CREATE TYPE "PipelineStage" AS ENUM ('NEW_LEAD', 'CONTACTED', 'NEEDS_IDENTIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');
CREATE TABLE "Conversation" (
  "id" TEXT PRIMARY KEY,
  "connectionId" TEXT NOT NULL REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "externalId" TEXT NOT NULL,
  "isGroup" BOOLEAN NOT NULL DEFAULT false,
  "chatStatus" "ChatStatus" NOT NULL DEFAULT 'BOT',
  "pipelineStage" "PipelineStage" NOT NULL DEFAULT 'NEW_LEAD',
  "pipelineReason" TEXT,
  "pipelineUpdatedAt" TIMESTAMP(3),
  "handoffReason" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "lastMessageId" TEXT,
  "lastMessagePreview" TEXT,
  "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Conversation_connectionId_externalId_key" ON "Conversation"("connectionId", "externalId");
CREATE INDEX "Conversation_connectionId_chatStatus_lastMessageAt_idx" ON "Conversation"("connectionId", "chatStatus", "lastMessageAt");
ALTER TABLE "Message" ADD COLUMN "threadId" TEXT REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "authorType" TEXT NOT NULL DEFAULT 'CUSTOMER', ADD COLUMN "authorName" TEXT;
CREATE INDEX "Message_threadId_sentAt_id_idx" ON "Message"("threadId", "sentAt", "id");
INSERT INTO "Conversation" ("id", "connectionId", "externalId", "chatStatus", "isGroup", "lastMessageId", "lastMessagePreview", "lastMessageAt", "createdAt")
SELECT md5(m."connectionId" || ':' || m."conversationId"), m."connectionId", m."conversationId",
  CASE WHEN c."isSimulation" THEN 'BOT'::"ChatStatus" ELSE 'HUMAN'::"ChatStatus" END,
  EXISTS (SELECT 1 FROM "WhatsAppGroup" g WHERE g."connectionId"=m."connectionId" AND g."externalId"=m."conversationId"),
  m."id", left(m."body", 200), m."sentAt", first_message."sentAt"
FROM (SELECT DISTINCT ON ("connectionId", "conversationId") * FROM "Message" ORDER BY "connectionId", "conversationId", "sentAt" DESC, "id" DESC) m
JOIN "Connection" c ON c."id"=m."connectionId"
JOIN (SELECT "connectionId", "conversationId", min("sentAt") AS "sentAt" FROM "Message" GROUP BY "connectionId", "conversationId") first_message
  ON first_message."connectionId"=m."connectionId" AND first_message."conversationId"=m."conversationId";
UPDATE "Message" m SET "threadId"=c."id", "authorType"=CASE WHEN m."direction"='OUTBOUND' THEN 'BOT' ELSE 'CUSTOMER' END
FROM "Conversation" c WHERE c."connectionId"=m."connectionId" AND c."externalId"=m."conversationId";
