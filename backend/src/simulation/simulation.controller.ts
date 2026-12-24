import { recordIncoming } from '../conversations';
import {
  BadRequestException, Body, CanActivate, ConflictException, Controller, Get,
  Headers, HttpCode, HttpException, Injectable, Logger, ServiceUnavailableException, NotFoundException, Param, Post, RawBodyRequest, Req, UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Realtime } from '../realtime';
import { DbService } from '../db.service';
import { verifyMetaSignature } from '../meta-webhook';
import { hashToken, VendorGuard, type VendorRequest } from '../session';
import { channel, parseCallback, text } from './payload';

export function simulationEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.CARDI_SIMULATION_ENABLED === 'true';
}
@Injectable()
export class SimulationGuard implements CanActivate {
  canActivate() {
    if (!simulationEnabled()) throw new NotFoundException();
    return true;
  }
}

@Controller('simulation')
@UseGuards(SimulationGuard)
export class SimulationController {
  private readonly logger = new Logger(SimulationController.name);
  constructor(private readonly db: DbService, private readonly realtime: Realtime) {}

  @Get('connections')
  @UseGuards(VendorGuard)
  async connections(@Req() req: VendorRequest) {
    return this.db.connection.findMany({ where: { vendorId: req.vendorId, isSimulation: true },
      select: { id: true, channel: true, externalId: true, simulationProfile: true }, orderBy: { channel: 'asc' } });
  }

  @Post('setup')
  @UseGuards(VendorGuard)
  async setup(@Req() req: VendorRequest, @Body() body: Record<string, unknown>) {
    const businessName = text(body?.businessName ?? 'Cardi Demo', 'business name', 100);
    const phoneNumber = text(body?.phoneNumber ?? '6280000000001', 'business phone', 16);
    const knowledge = text(body?.knowledge ?? 'Bisnis demo untuk mencoba chat Cardi.', 'business information', 4000);
    if (!/^[1-9]\d{6,14}$/.test(phoneNumber)) throw new BadRequestException('Gunakan nomor internasional tanpa tanda +.');
    const providers = body.channel ? [channel(String(body.channel))] : ['WHATSAPP', 'INSTAGRAM', 'SHOPEE'];
    return Promise.all(providers.map(async (provider) => {
      const result = await this.connect(req, provider, {
        externalId: `sim_ui_${provider.toLowerCase()}_${req.vendorId}`, businessName,
        businessId: `sim_biz_${req.vendorId}`, phoneNumber, username: `${businessName} demo`.slice(0, 100), knowledge,
      });
      return result.connection;
    }));
  }

  @Post('messages/:channel')
  @UseGuards(VendorGuard)
  @HttpCode(202)
  async sendMessage(@Req() req: VendorRequest, @Param('channel') value: string, @Body() input: Record<string, unknown>) {
    const provider = channel(value);
    const connectionId = text(input?.connectionId, 'connection ID');
    const sender = text(input?.sender, 'sender', 128);
    const body = typeof input?.text === 'string' ? input.text.trim() : '';
    const attachmentMimeType = input?.attachmentMimeType;
    const attachmentData = input?.attachmentData;
    if (!body && !attachmentData) throw new BadRequestException('Ketik pesan atau pilih foto.');
    if (body.length > 4096) throw new BadRequestException('Pesan terlalu panjang.');
    if (attachmentData !== undefined && (typeof attachmentData !== 'string' || attachmentData.length > 2_800_000 || typeof attachmentMimeType !== 'string' || !['image/jpeg', 'image/png', 'image/webp'].includes(attachmentMimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(attachmentData))) {
      throw new BadRequestException('Foto harus JPEG, PNG, atau WebP dan maksimal 2 MB.');
    }
    const connection = await this.db.connection.findFirst({ where: { id: connectionId, vendorId: req.vendorId, channel: provider, isSimulation: true } });
    if (!connection) throw new NotFoundException('Pilih akun simulasi milik vendor ini.');
    if (provider === 'WHATSAPP' && !/^[1-9]\d{6,14}$/.test(sender)) throw new BadRequestException('Nomor pelanggan tidak valid.');
    if (provider !== 'WHATSAPP' && !/^[A-Za-z0-9_.-]{1,128}$/.test(sender)) throw new BadRequestException('ID pelanggan tidak valid.');
    const secret = process.env.CARDI_SIMULATION_SECRET;
    if (!secret) throw new ServiceUnavailableException('Simulation webhook secret is not configured.');
    const id = `ui_${randomUUID()}`, now = Date.now();
    const profile = connection.simulationProfile as Record<string, string>;
    const content = body || '📷 Foto';
    const contactName = typeof input.contactName === 'string' ? input.contactName.trim().slice(0, 100) : '';
    const payload = provider === 'WHATSAPP' ? {
      object: 'whatsapp_business_account', entry: [{ id: profile.businessId, changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: connection.externalId, display_phone_number: profile.phoneNumber },
        ...(contactName ? { contacts: [{ wa_id: sender, profile: { name: contactName } }] } : {}),
        messages: [{ id, from: sender, timestamp: String(Math.floor(now / 1000)), type: 'text', text: { body: content } }],
      } }] }],
    } : provider === 'INSTAGRAM' ? {
      object: 'instagram', entry: [{ id: connection.externalId, messaging: [{ sender: { id: sender },
        recipient: { id: connection.externalId }, timestamp: now, message: { mid: id, text: content } }] }],
    } : { event: 'simulation.shopee.message', shop_id: connection.externalId,
      message: { id, buyer_id: sender, timestamp: now, text: content } };
    // Local simulation media extension: no provider media download or external delivery.
    const raw = JSON.stringify({ ...payload, ...(contactName ? { simulation_contact_name: contactName } : {}), ...(attachmentData ? { simulation_image: { data: attachmentData, mimeType: attachmentMimeType } } : {}) });
    const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? '3001'}/simulation/webhooks/${provider.toLowerCase()}`, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', Cookie: req.headers.cookie ?? '', Origin: req.get('Origin') ?? '',
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') }, body: raw,
    });
    const result = await response.json();
    if (!response.ok) throw new HttpException(result, response.status);
    return { received: true, messageId: result.callback.messageId, callbackId: result.callback.id,
      threadId: result.threadId, status: result.callback.status };
  }

  @Post('integrations/:channel')
  @UseGuards(VendorGuard)
  async connect(@Req() req: VendorRequest, @Param('channel') value: string, @Body() input: Record<string, unknown>) {
    const provider = channel(value);
    const secret = process.env.CARDI_SIMULATION_SECRET;
    if (!secret) throw new ServiceUnavailableException('Simulation webhook secret is not configured.');
    const raw = JSON.stringify({ event: 'simulation.integration.completed', account: input });
    const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? '3001'}/simulation/webhooks/integrations/${provider.toLowerCase()}`, {
      method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json',
        Cookie: req.headers.cookie ?? '', Origin: req.get('Origin') ?? '',
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') }, body: raw,
    });
    const result = await response.json();
    if (!response.ok) throw new HttpException(result, response.status);
    return result;
  }

  @Post('webhooks/integrations/:channel')
  @UseGuards(VendorGuard)
  async integrationCallback(@Req() req: RawBodyRequest<VendorRequest>, @Param('channel') value: string,
    @Headers('x-hub-signature-256') signature: string | undefined, @Body() payload: Record<string, unknown>) {
    verifyMetaSignature(req.rawBody, signature, process.env.CARDI_SIMULATION_SECRET);
    if (payload?.event !== 'simulation.integration.completed' || !payload.account || typeof payload.account !== 'object' || Array.isArray(payload.account)) throw new BadRequestException('Invalid integration webhook.');
    const input = payload.account as Record<string, unknown>;
    const provider = channel(value);
    this.logger.log(`Signed ${provider} integration webhook received`);
    const externalId = text(input?.externalId, 'account ID');
    if (!externalId.startsWith('sim_')) throw new BadRequestException('Fake account IDs must start with sim_.');
    const profile = {
      businessName: text(input?.businessName, 'business name', 100),
      businessId: text(input?.businessId, 'business ID'),
      phoneNumber: text(input?.phoneNumber, 'business phone', 16),
      username: text(input?.username, 'account username', 100),
      knowledge: text(input?.knowledge, 'business information', 4000),
    };
    if (!/^[1-9]\d{6,14}$/.test(profile.phoneNumber)) throw new BadRequestException('Invalid business phone.');
    try {
      const connection = await this.db.connection.upsert({
        where: { channel_externalId: { channel: provider, externalId }, vendorId: req.vendorId, isSimulation: true },
        create: { vendorId: req.vendorId, channel: provider, externalId, isSimulation: true, simulationProfile: profile },
        update: { simulationProfile: profile },
        select: { id: true, channel: true, externalId: true, simulationProfile: true },
      });
      return { event: 'simulation.integration.completed', connection };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(error.code)) {
        throw new ConflictException('Account ID belongs to another connection.');
      }
      throw error;
    }
  }

  @Post('webhooks/:channel')
  @UseGuards(VendorGuard)
  @HttpCode(202)
  async callback(
    @Req() req: RawBodyRequest<VendorRequest>, @Param('channel') value: string,
    @Headers('x-hub-signature-256') signature: string | undefined, @Body() payload: unknown,
  ) {
    verifyMetaSignature(req.rawBody, signature, process.env.CARDI_SIMULATION_SECRET);
    const provider = channel(value), message = parseCallback(provider, payload);
    this.logger.log(`Signed ${provider} simulation webhook received: ${message.externalId}`);
    const connection = await this.db.connection.findFirst({
      where: { vendorId: req.vendorId, channel: provider, externalId: message.accountId, isSimulation: true },
    });
    if (!connection) throw new NotFoundException('Complete simulation onboarding for this account first.');
    const profile = connection.simulationProfile as Record<string, string>;
    if (provider === 'WHATSAPP' && (profile.phoneNumber !== message.recipient || profile.businessId !== message.businessId)) {
      throw new BadRequestException('Business ID or recipient phone does not match the integrated account.');
    }
    const group = message.groupId ? await this.db.whatsAppGroup.findFirst({
      where: { connectionId: connection.id, externalId: message.groupId, createdInCardi: true, attendanceEnabled: true, failed: false },
    }) : null;
    if (message.groupId && !group) throw new NotFoundException('Unknown simulation group.');
    const member = group ? await this.db.attendanceMember.findUnique({
      where: { groupId_phone: { groupId: group.id, phone: message.sender } },
    }) : null;
    if (group && (!member || member.enrolledAt.getTime() >= message.sentAt.getTime() + 1000)) {
      throw new BadRequestException('Join this group before sending an attendance message.');
    }
    const key = { connectionId_externalId: { connectionId: connection.id, externalId: message.externalId } };
    // The message row owns the media. Archiving the raw payload too would store the same base64 image
    // a second time here and a third time in WhatsAppCallback, so the archives keep only its description.
    const archived = ((): Prisma.InputJsonValue => {
      if (!message.attachmentData) return payload as Prisma.InputJsonValue;
      const { simulation_image: _omitted, ...rest } = payload as Record<string, unknown>;
      return { ...rest, simulation_image_omitted: {
        mimeType: message.attachmentMimeType, bytes: Buffer.byteLength(message.attachmentData, 'base64'), storedOn: 'message.attachmentData',
      } } as Prisma.InputJsonValue;
    })();
    try {
      const result = await this.db.$transaction(async (db) => {
        const existing = await db.message.findUnique({ where: key, include: { simulationCallback: true } });
        if (existing) {
          if (existing.body !== message.body || existing.senderId !== message.sender || existing.conversationId !== (message.groupId ?? message.sender) || existing.attachmentData !== (message.attachmentData ?? null) || existing.attachmentMimeType !== (message.attachmentMimeType ?? null)) {
            throw new ConflictException('Message ID was already used for another message.');
          }
          return { duplicate: true, callback: existing.simulationCallback, threadId: existing.threadId };
        }
        const stored = await db.message.create({
          data: {
            connectionId: connection.id, externalId: message.externalId, senderId: message.sender,
            conversationId: message.groupId ?? message.sender, body: message.body, sentAt: message.sentAt,
            attachmentData: message.attachmentData, attachmentMimeType: message.attachmentMimeType,
            simulationCallback: { create: { payload: archived } },
            attendanceEvent: group ? { create: {
              groupId: group.id, memberId: member!.id, status: 'REVIEW', reason: 'SIMULATION_NO_FACE_VERIFICATION',
            } } : undefined,
          }, include: { simulationCallback: true },
        });
        const thread = await recordIncoming(db, stored, true, !!group);
        if (message.contactName) await db.conversation.update({ where: { id: thread.id }, data: { contactName: message.contactName } });
        if (thread.chatStatus !== 'BOT') stored.simulationCallback = await db.simulationCallback.update({
          where: { messageId: stored.id }, data: { status: 'PAUSED' },
        });
        if (provider === 'WHATSAPP') await db.whatsAppCallback.create({ data: {
          connectionId: connection.id, externalId: message.externalId, phoneNumber: message.sender,
          recipientNumber: message.recipient, businessId: message.businessId, callback: archived,
        } });
        return { duplicate: false, callback: stored.simulationCallback, threadId: thread.id };
      });
      this.logger.log(`Simulation webhook ${message.externalId}: ${result.duplicate ? 'duplicate' : 'stored'}`);
      return { received: true, ...result };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.db.message.findUnique({ where: key, include: { simulationCallback: true } });
        if (existing?.body === message.body && existing.senderId === message.sender && existing.conversationId === (message.groupId ?? message.sender) && existing.attachmentData === (message.attachmentData ?? null) && existing.attachmentMimeType === (message.attachmentMimeType ?? null)) {
          return { received: true, duplicate: true, callback: existing.simulationCallback, threadId: existing.threadId };
        }
        throw new ConflictException('Message ID was already used.');
      }
      throw error;
    }
  }

  @Get('callbacks')
  @UseGuards(VendorGuard)
  callbacks(@Req() req: VendorRequest) {
    return this.db.simulationCallback.findMany({
      where: { message: { connection: { vendorId: req.vendorId, isSimulation: true } } },
      include: { message: { select: { body: true, senderId: true, connection: { select: { channel: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
  }

  @Get('callbacks/:id')
  @UseGuards(VendorGuard)
  async detail(@Req() req: VendorRequest, @Param('id') id: string) {
    const callback = await this.db.simulationCallback.findFirst({
      where: { id, message: { connection: { vendorId: req.vendorId, isSimulation: true } } },
    });
    if (!callback) throw new NotFoundException();
    return callback;
  }

  @Post('callbacks/:id/retry')
  @UseGuards(VendorGuard)
  async retry(@Req() req: VendorRequest, @Param('id') id: string) {
    const callback = await this.db.simulationCallback.findFirst({
      where: { id, status: 'FAILED', message: { connection: { vendorId: req.vendorId, isSimulation: true } } },
      include: { message: { include: { thread: true } } },
    });
    const thread = callback?.message.thread;
    if (!callback || !thread || thread.lastMessageId !== callback.messageId) throw new BadRequestException('Only the latest unanswered failed callback can be retried.');
    if (thread.chatStatus !== 'BOT' && thread.handoffReason !== 'Bot tidak dapat menjawab. Admin perlu membantu.' && thread.handoffReason !== 'Bot terhenti. Admin perlu meninjau percakapan.') {
      throw new BadRequestException('Bot dijeda oleh admin. Gunakan Kembalikan ke bot di Chat.');
    }
    await this.db.$transaction(async (db) => {
      const changed = await db.conversation.updateMany({ where: { id: thread.id, revision: thread.revision }, data: { chatStatus: 'BOT', handoffReason: null, revision: { increment: 1 } } });
      if (!changed.count) throw new ConflictException('Conversation changed. Refresh before retrying.');
      const result = await db.simulationCallback.updateMany({
        where: { id, status: 'FAILED' }, data: { status: 'PENDING', availableAt: new Date(), attempts: 0, error: null },
      });
      if (!result.count) throw new ConflictException('Callback changed. Refresh before retrying.');
    });
    return { queued: true };
  }

  @Post('groups')
  @UseGuards(VendorGuard)
  async createGroup(@Req() req: VendorRequest, @Body() body: Record<string, unknown>) {
    const connectionId = text(body?.connectionId, 'connection ID'), name = text(body?.name, 'group name', 64);
    const connection = await this.db.connection.findFirst({
      where: { id: connectionId, vendorId: req.vendorId, isSimulation: true, channel: 'WHATSAPP' },
    });
    if (!connection) throw new NotFoundException('Select a simulated WhatsApp connection.');
    const token = randomBytes(32).toString('hex');
    const origin = process.env.CARDI_SIMULATION_ORIGIN ?? 'http://localhost:3000';
    const inviteUrl = new URL(`/simulation/join/${token}`, origin).href;
    const group = await this.db.whatsAppGroup.create({ data: {
      connectionId, name, requestId: `sim_${randomUUID()}`, externalId: `sim_group_${randomUUID()}`,
      createdInCardi: true, attendanceEnabled: true, inviteUrl, simulationInviteHash: hashToken(token),
      simulationInviteExpiresAt: new Date(Date.now() + 7 * 86400_000),
    }, select: { id: true, externalId: true, name: true, inviteUrl: true } });
    return { ...group, inviteToken: token };
  }

  private async invite(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException();
    const group = await this.db.whatsAppGroup.findFirst({ where: {
      simulationInviteHash: hashToken(token), simulationInviteExpiresAt: { gt: new Date() },
      failed: false, attendanceEnabled: true, createdInCardi: true, connection: { isSimulation: true },
    } });
    if (!group) throw new NotFoundException('Invite expired or unavailable.');
    return group;
  }

  @Get('invites/:token')
  async preview(@Param('token') token: string) {
    const group = await this.invite(token);
    return { name: group.name, simulation: true, expiresAt: group.simulationInviteExpiresAt };
  }

  @Post('invites/:token/join')
  async join(@Param('token') token: string, @Body() body: Record<string, unknown>) {
    const group = await this.invite(token);
    const name = text(body?.name, 'name', 100), phone = text(body?.phone, 'phone', 16).replace(/^\+/, '');
    if (body?.consent !== true || !/^[1-9]\d{6,14}$/.test(phone)) throw new BadRequestException('Confirm consent and an international phone number.');
    // The token grants enrollment only; reopening the invite never changes an existing member's identity.
    const member = await this.db.attendanceMember.upsert({
      where: { groupId_phone: { groupId: group.id, phone } },
      create: { groupId: group.id, name, phone }, update: {}, select: { id: true },
    });
    const connection = await this.db.connection.findUniqueOrThrow({ where: { id: group.connectionId }, select: { vendorId: true } });
    await this.realtime.changed(connection.vendorId);
    return { enrolled: true, memberId: member.id, groupName: group.name, simulation: true };
  }
}
