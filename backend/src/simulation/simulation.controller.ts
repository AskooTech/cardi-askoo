import { recordIncoming } from '../conversations';
import {
  BadRequestException, Body, CanActivate, ConflictException, Controller, Get,
  Headers, HttpCode, Injectable, NotFoundException, Param, Post, RawBodyRequest, Req, UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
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
  constructor(private readonly db: DbService) {}

  @Post('integrations/:channel')
  @UseGuards(VendorGuard)
  async connect(@Req() req: VendorRequest, @Param('channel') value: string, @Body() input: Record<string, unknown>) {
    const provider = channel(value);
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
    try {
      const result = await this.db.$transaction(async (db) => {
        const existing = await db.message.findUnique({ where: key, include: { simulationCallback: true } });
        if (existing) {
          if (existing.body !== message.body || existing.senderId !== message.sender || existing.conversationId !== (message.groupId ?? message.sender)) {
            throw new ConflictException('Message ID was already used for another message.');
          }
          return { duplicate: true, callback: existing.simulationCallback };
        }
        const stored = await db.message.create({
          data: {
            connectionId: connection.id, externalId: message.externalId, senderId: message.sender,
            conversationId: message.groupId ?? message.sender, body: message.body, sentAt: message.sentAt,
            simulationCallback: { create: { payload: payload as Prisma.InputJsonValue } },
            attendanceEvent: group ? { create: {
              groupId: group.id, memberId: member!.id, status: 'REVIEW', reason: 'SIMULATION_NO_FACE_VERIFICATION',
            } } : undefined,
          }, include: { simulationCallback: true },
        });
        const thread = await recordIncoming(db, stored, true, !!group);
        if (thread.chatStatus === 'HUMAN') stored.simulationCallback = await db.simulationCallback.update({
          where: { messageId: stored.id }, data: { status: 'PAUSED' },
        });
        if (provider === 'WHATSAPP') await db.whatsAppCallback.create({ data: {
          connectionId: connection.id, externalId: message.externalId, phoneNumber: message.sender,
          recipientNumber: message.recipient, businessId: message.businessId, callback: payload as Prisma.InputJsonValue,
        } });
        return { duplicate: false, callback: stored.simulationCallback };
      });
      return { received: true, ...result };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.db.message.findUnique({ where: key, include: { simulationCallback: true } });
        if (existing?.body === message.body && existing.senderId === message.sender && existing.conversationId === (message.groupId ?? message.sender)) {
          return { received: true, duplicate: true, callback: existing.simulationCallback };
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
    return { enrolled: true, memberId: member.id, groupName: group.name, simulation: true };
  }
}
