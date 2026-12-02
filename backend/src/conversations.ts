import { ChatStatus, Message, Prisma } from '@prisma/client';

// Called in the same transaction as a new inbound message, never on a delivery retry.
export async function recordIncoming(db: Prisma.TransactionClient, message: Message, simulation: boolean, isGroup = false) {
  const initialStatus: ChatStatus = simulation ? 'BOT' : 'HUMAN';
  const thread = await db.conversation.upsert({
    where: { connectionId_externalId: { connectionId: message.connectionId, externalId: message.conversationId } },
    create: {
      connectionId: message.connectionId, externalId: message.conversationId, isGroup,
      chatStatus: initialStatus, lastMessageId: message.id, lastMessagePreview: message.body?.slice(0, 200),
      lastMessageAt: new Date(),
    },
    update: { lastMessageId: message.id, lastMessagePreview: message.body?.slice(0, 200) ?? null, lastMessageAt: new Date(), revision: { increment: 1 } },
  });
  await db.message.update({ where: { id: message.id }, data: { threadId: thread.id } });
  if (thread.chatStatus === 'COMPLETED') {
    return db.conversation.update({ where: { id: thread.id }, data: { chatStatus: initialStatus, handoffReason: null } });
  }
  return thread;
}
