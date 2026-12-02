import { recordIncoming } from './conversations';
import { Body, Controller, Get, Headers, HttpCode, Logger, Post, Query, RawBodyRequest, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { DbService } from './db.service';
import { verifyMetaChallenge, verifyMetaSignature } from './meta-webhook';

type InstagramEvent = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean };
};

type InstagramPayload = {
  object?: string;
  entry?: Array<{ id?: string; messaging?: InstagramEvent[] }>;
};

@SkipThrottle()
@Controller('webhooks/instagram')
export class InstagramWebhookController {
  private readonly logger = new Logger(InstagramWebhookController.name);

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
    @Body() payload: InstagramPayload,
  ) {
    this.logger.log('Callback request received; checking signature');
    verifyMetaSignature(request.rawBody, signature, process.env.INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET);
    if (payload?.object !== 'instagram' || !Array.isArray(payload.entry)) return { received: true };

    const messageCount = payload.entry.reduce((count, entry) => count + (entry.messaging?.length ?? 0), 0);
    this.logger.log(`Callback received: ${messageCount} message event(s)`);

    for (const entry of payload.entry) {
      if (typeof entry?.id !== 'string' || !Array.isArray(entry.messaging)) continue;
      const connection = await this.db.connection.findUnique({
        where: { channel_externalId: { channel: 'INSTAGRAM', externalId: entry.id }, isSimulation: false },
        select: { id: true },
      });
      if (!connection) continue;

      for (const event of entry.messaging) {
        const message = event?.message;
        const senderId = event?.sender?.id;
        const timestamp = event?.timestamp;
        if (!message || message.is_echo || typeof message.mid !== 'string' || !message.mid ||
            typeof senderId !== 'string' || !senderId || senderId === entry.id || event.recipient?.id !== entry.id ||
            typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
            timestamp > 8_640_000_000_000_000) continue;

        const key = { connectionId: connection.id, externalId: message.mid };
        const body = !message.is_deleted && typeof message.text === 'string' ? message.text.slice(0, 4096) : null;
        await this.db.$transaction(async (db) => {
          const created = await db.message.createMany({
            data: { ...key, senderId, conversationId: senderId, body, sentAt: new Date(timestamp) }, skipDuplicates: true,
          });
          if (created.count) {
            const stored = await db.message.findUniqueOrThrow({ where: { connectionId_externalId: key } });
            await recordIncoming(db, stored, false);
          }
        });
        if (message.is_deleted) await this.db.message.updateMany({ where: key, data: { body: null } });
      }
    }
    return { received: true };
  }
}
