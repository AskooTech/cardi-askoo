import { recordIncoming } from '../conversations';
import { Body, Controller, Get, Headers, HttpCode, Logger, Post, Query, RawBodyRequest, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { DbService } from '../db.service';
import { verifyMetaChallenge, verifyMetaSignature } from '../meta-webhook';

type WhatsAppMessage = {
  id?: string;
  timestamp?: string;
  from?: string;
  contactName?: string;
  from_user_id?: string;
  group_id?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; caption?: string };
};
type GroupUpdate = {
  type?: string;
  request_id?: string;
  group_id?: string;
  subject?: string;
  invite_link?: string;
  errors?: unknown[];
};
type Payload = {
  object?: string;
  entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: {
    metadata?: { phone_number_id?: string; display_phone_number?: string };
    contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
    messages?: WhatsAppMessage[];
    groups?: GroupUpdate[];
  } }> }>;
};

@SkipThrottle()
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(private readonly db: DbService) {}

  @Get()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    return verifyMetaChallenge(mode, token, challenge);
  }

  @Post()
  @HttpCode(200)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: Payload,
  ) {
    this.logger.log('Callback request received; checking signature');
    verifyMetaSignature(request.rawBody, signature, process.env.META_APP_SECRET);
    if (payload?.object !== 'whatsapp_business_account') return { received: true };

    const entries = payload.entry ?? [];
    const changes = entries.flatMap((entry) => entry.changes ?? []);
    const messageCount = changes.reduce((count, change) => count + (change.value?.messages?.length ?? 0), 0);
    const groupUpdateCount = changes.reduce((count, change) => count + (change.value?.groups?.length ?? 0), 0);
    this.logger.log(`Callback received: ${messageCount} message(s), ${groupUpdateCount} group update(s)`);

    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        const phoneId = change.value?.metadata?.phone_number_id;
        if (!phoneId) continue;
        const connection = await this.db.connection.findUnique({
          where: { channel_externalId: { channel: 'WHATSAPP', externalId: phoneId }, isSimulation: false },
          select: { id: true },
        });
        if (!connection) {
          this.logger.warn(`Ignoring ${change.field ?? 'unknown'} callback: no live WhatsApp connection for phone_number_id ${phoneId}`);
          continue;
        }
        if (change.field === 'group_lifecycle_update') {
          for (const group of change.value?.groups ?? []) await this.updateGroup(connection.id, group);
        }
        if (change.field === 'messages') {
          const messages = change.value?.messages ?? [];
          const callbackRows = messages
            .filter((message): message is WhatsAppMessage & { id: string } => typeof message.id === 'string' && !!message.id)
            .map((message) => ({
              connectionId: connection.id,
              externalId: message.id,
              phoneNumber: message.from ?? null,
              recipientNumber: change.value?.metadata?.display_phone_number ?? null,
              businessId: entry.id ?? null,
              callback: payload as Prisma.InputJsonValue,
            }));
          if (callbackRows.length) {
            const result = await this.db.whatsAppCallback.createMany({ data: callbackRows, skipDuplicates: true });
            this.logger.log(`Stored ${result.count}/${callbackRows.length} WhatsApp callback row(s); duplicates are skipped`);
          } else if (messages.length) {
            this.logger.warn(`Received ${messages.length} WhatsApp message(s) without message IDs; no callback rows stored`);
          }
          for (const message of messages) await this.saveMessage(connection.id, { ...message, contactName: change.value?.contacts?.find((contact) => contact.wa_id === message.from)?.profile?.name?.slice(0, 100) });
        }
      }
    }
    return { received: true };
  }

  private async updateGroup(connectionId: string, group: GroupUpdate) {
    if (group.type === 'group_delete' && group.group_id && !group.errors?.length) {
      await this.db.whatsAppGroup.updateMany({
        where: { connectionId, externalId: group.group_id }, data: { failed: true },
      });
      return;
    }
    if (group.type !== 'group_create' || !group.request_id) return;
    const failed = !group.group_id || Boolean(group.errors?.length);
    const inviteUrl = group.invite_link && /^https:\/\/chat\.whatsapp\.com\/[a-zA-Z0-9_-]+$/.test(group.invite_link)
      ? group.invite_link : null;
    const details = { externalId: failed ? null : group.group_id, inviteUrl: failed ? null : inviteUrl, failed };
    await this.db.whatsAppGroup.upsert({
      where: { connectionId_requestId: { connectionId, requestId: group.request_id } },
      create: { connectionId, requestId: group.request_id, name: group.subject ?? 'WhatsApp', ...details },
      update: details,
    });
  }

  private async saveMessage(connectionId: string, message: WhatsAppMessage) {
    if (!message.id || !message.timestamp || !/^\d{1,12}$/.test(message.timestamp)) return;
    const sentAt = new Date(Number(message.timestamp) * 1000);
    const phone = message.from && /^[1-9]\d{6,14}$/.test(message.from) ? message.from : undefined;
    const scopedId = typeof message.from_user_id === 'string' && message.from_user_id.length <= 128
      ? message.from_user_id : undefined;
    const senderId = phone ?? scopedId;
    if (!senderId) return;
    const body = message.type === 'text' ? message.text?.body : message.image?.caption;
    const group = message.group_id ? await this.db.whatsAppGroup.findUnique({
      where: { connectionId_externalId: { connectionId, externalId: message.group_id } },
      select: { id: true, failed: true, attendanceEnabled: true, createdInCardi: true },
    }) : null;
    const isAttendance = group && group.createdInCardi && group.attendanceEnabled && !group.failed &&
      (message.type === 'text' || message.type === 'image');
    const member = isAttendance ? await this.resolveMember(group.id, sentAt, phone, scopedId) : undefined;
    // Persist the message and its job together. Retried deliveries reuse the original job.
    await this.db.$transaction(async (db) => {
      const existing = await db.message.findUnique({ where: { connectionId_externalId: { connectionId, externalId: message.id! } } });
      if (existing) return;
      const stored = await db.message.create({
        data: {
          connectionId, externalId: message.id!, senderId,
          conversationId: message.group_id ?? senderId, body: body?.slice(0, 4096), sentAt, mediaId: message.type === 'image' ? message.image?.id : undefined,
          attendanceEvent: isAttendance ? { create: {
            groupId: group.id, memberId: member?.id, mediaId: message.type === 'image' ? message.image?.id : undefined,
          } } : undefined,
        },
      });
      const thread = await recordIncoming(db, stored, false, !!message.group_id);
      if (message.contactName) await db.conversation.update({ where: { id: thread.id }, data: { contactName: message.contactName } });
    }).catch((error: unknown) => {
      // Concurrent retries can race on the composite key when nested writes prevent a native upsert.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    });
  }

  private async resolveMember(groupId: string, sentAt: Date, phone?: string, scopedId?: string) {
    const enrolledAt = { lt: new Date(sentAt.getTime() + 1000) };
    if (!phone && !scopedId) return undefined;
    const member = await this.db.attendanceMember.findFirst({
      where: { groupId, enrolledAt, ...(phone ? { phone } : { whatsappUserId: scopedId }) },
      select: { id: true, whatsappUserId: true },
    });
    if (!member) return undefined;
    if (!scopedId) return member;
    if (member.whatsappUserId) return member.whatsappUserId === scopedId ? member : undefined;
    // Meta supplied both identifiers in this signed callback from the enrolled number.
    try {
      const linked = await this.db.attendanceMember.updateMany({
        where: { id: member.id, OR: [{ whatsappUserId: null }, { whatsappUserId: scopedId }] },
        data: { whatsappUserId: scopedId },
      });
      return linked.count ? member : undefined;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return undefined;
      throw error;
    }
  }
}
