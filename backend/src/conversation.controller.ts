import { BadRequestException, Body, ConflictException, Controller, Get, Header, NotFoundException, Param, Post, Query, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Channel, ChatStatus, PipelineStage, Prisma } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { DbService } from './db.service';
import { VendorGuard, VendorRequest } from './session';
import { simulationEnabled } from './simulation/simulation.controller';

const connectionSelect = { channel: true, externalId: true, isSimulation: true } as const;
// Media is served from its own cacheable route; a thread of 50 messages must not carry base64 images.
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
function revision(body: Record<string, unknown>) {
  if (!Number.isSafeInteger(body?.revision) || Number(body.revision) < 0) throw new BadRequestException('Revision diperlukan. Muat ulang percakapan.');
  return Number(body.revision);
}
function enumValue<T extends string>(value: string | undefined, values: T[]): T | undefined {
  if (!value) return undefined;
  if (!values.includes(value as T)) throw new BadRequestException('Filter tidak valid.');
  return value as T;
}
// "NEW_LEAD:0,PROPOSAL:50" — one board request carries the offset each column is on,
// so paging a single column still costs one request instead of one request per column.
function boardOffsets(value: string | undefined) {
  const offsets = Object.fromEntries(Object.values(PipelineStage).map((stage) => [stage, 0])) as Record<PipelineStage, number>;
  for (const pair of (value ?? '').split(',').filter(Boolean)) {
    const [stage, raw] = pair.split(':');
    const skip = Number(raw);
    if (!Object.values(PipelineStage).includes(stage as PipelineStage) || !Number.isSafeInteger(skip) || skip < 0 || skip > 100_000) {
      throw new BadRequestException('Halaman pipeline tidak valid.');
    }
    offsets[stage as PipelineStage] = skip;
  }
  return offsets;
}

@Controller('inbox/conversations')
@UseGuards(VendorGuard)
export class ConversationController {
  constructor(private readonly db: DbService) {}

  @Get()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async list(@Req() req: VendorRequest, @Query() query: Record<string, string>) {
    if (Object.values(query).some((value) => typeof value !== 'string')) throw new BadRequestException('Filter tidak valid.');
    const channel = enumValue(query.channel, Object.values(Channel));
    const chatStatus = enumValue(query.status, Object.values(ChatStatus));
    const pipelineStage = enumValue(query.stage, Object.values(PipelineStage));
    const skip = Number(query.skip ?? 0);
    if (!Number.isSafeInteger(skip) || skip < 0) throw new BadRequestException('Halaman tidak valid.');
    const search = query.search?.trim().slice(0, 100);
    const base: Prisma.ConversationWhereInput = {
      connection: { vendorId: req.vendorId, channel }, isGroup: query.view === 'pipeline' ? false : undefined,
      OR: search ? [{ contactName: { contains: search, mode: 'insensitive' } }, { externalId: { contains: search, mode: 'insensitive' } }, { lastMessagePreview: { contains: search, mode: 'insensitive' } }] : undefined,
    };
    const where = { ...base, chatStatus, pipelineStage };
    const [items, total, summary, stages] = await this.db.$transaction([
      this.db.conversation.findMany({ where, include: { connection: { select: connectionSelect } }, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: 50, skip }),
      this.db.conversation.count({ where }),
      this.db.conversation.groupBy({ by: ['chatStatus'], orderBy: { chatStatus: 'asc' }, where: base, _count: true }),
      this.db.conversation.groupBy({ by: ['pipelineStage'], orderBy: { pipelineStage: 'asc' }, where: { ...base, chatStatus }, _count: true }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { items, total, summary: Object.fromEntries(summary.map((row) => [row.chatStatus, row._count])), stages: Object.fromEntries(stages.map((row) => [row.pipelineStage, row._count])) };
  }

  // Declared before @Get(':id') so that /board is a route and never read as a conversation id.
  // The whole pipeline board is one request: seven columns used to mean seven round trips,
  // seven session lookups and seven transactions on every realtime notification.
  @Get('board')
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async board(@Req() req: VendorRequest, @Query() query: Record<string, string>) {
    if (Object.values(query).some((value) => typeof value !== 'string')) throw new BadRequestException('Filter tidak valid.');
    const offsets = boardOffsets(query.skip);
    const channel = enumValue(query.channel, Object.values(Channel));
    const order = Object.values(PipelineStage);
    const base: Prisma.ConversationWhereInput = { connection: { vendorId: req.vendorId, channel }, isGroup: false };
    const [counts, ...columns] = await this.db.$transaction([
      this.db.conversation.groupBy({ by: ['pipelineStage'], orderBy: { pipelineStage: 'asc' }, where: base, _count: true }),
      ...order.map((stage) => this.db.conversation.findMany({
        where: { ...base, pipelineStage: stage }, include: { connection: { select: connectionSelect } },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: 50, skip: offsets[stage],
      })),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const totals = Object.fromEntries(counts.map((row) => [row.pipelineStage, row._count]));
    return { stages: Object.fromEntries(order.map((stage, index) => [stage, { items: columns[index], total: totals[stage] ?? 0, skip: offsets[stage] }])) };
  }

  private async thread(vendorId: string, id: string) {
    const thread = await this.db.conversation.findFirst({ where: { id, connection: { vendorId } }, include: { connection: { select: connectionSelect } } });
    if (!thread) throw new NotFoundException();
    return thread;
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(@Req() req: VendorRequest, @Param('id') id: string, @Query('before') before?: string) {
    const thread = await this.thread(req.vendorId, id);
    const cursor = before ? await this.db.message.findFirst({ where: { id: before, threadId: id }, select: { sentAt: true, id: true } }) : null;
    if (before && !cursor) throw new BadRequestException('Kursor tidak valid.');
    const messages = await this.db.message.findMany({
      where: { threadId: id, OR: cursor ? [{ sentAt: { lt: cursor.sentAt } }, { sentAt: cursor.sentAt, id: { lt: cursor.id } }] : undefined },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: 51,
      select: { id: true, body: true, sentAt: true, direction: true, authorType: true, authorName: true, senderId: true, attachmentMimeType: true },
    });
    const hasMore = messages.length > 50;
    return { ...thread, canReply: thread.connection.isSimulation && simulationEnabled(), messages: messages.slice(0, 50).reverse(), hasMore };
  }

  // Immutable: a stored message attachment never changes, so the browser refetches it only once.
  @Get(':id/messages/:messageId/attachment')
  async attachment(@Req() req: VendorRequest, @Param('id') id: string, @Param('messageId') messageId: string, @Res() response: Response) {
    await this.thread(req.vendorId, id);
    const message = await this.db.message.findFirst({ where: { id: messageId, threadId: id }, select: { attachmentData: true, attachmentMimeType: true } });
    if (!message?.attachmentData || !message.attachmentMimeType || !imageTypes.includes(message.attachmentMimeType)) throw new NotFoundException();
    response.setHeader('Content-Type', message.attachmentMimeType);
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    response.send(Buffer.from(message.attachmentData, 'base64'));
  }

  @Post(':id/stage')
  async stage(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const thread = await this.thread(req.vendorId, id);
    if (thread.isGroup) throw new BadRequestException('Grup tidak memiliki pipeline penjualan.');
    const expected = revision(body);
    if (typeof body.manual !== 'boolean') throw new BadRequestException('Mode pipeline diperlukan.');
    const stage = enumValue(String(body.pipelineStage ?? ''), Object.values(PipelineStage));
    if (body.manual && !stage) throw new BadRequestException('Tahap diperlukan.');
    const result = await this.db.conversation.updateMany({ where: { id, revision: expected }, data: {
      ...(body.manual ? { pipelineStage: stage, pipelineReason: `Diubah oleh ${req.username}.` } : { pipelineReason: 'AI akan memperbarui tahap pada pesan berikutnya.' }),
      pipelineManual: body.manual, pipelineUpdatedAt: new Date(), revision: { increment: 1 },
    } });
    if (!result.count) throw new ConflictException('Percakapan berubah. Muat ulang sebelum memindahkan.');
    return this.detail(req, id);
  }

  @Post(':id/status')
  async status(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const thread = await this.thread(req.vendorId, id);
    const expected = revision(body);
    const status = enumValue(String(body?.chatStatus ?? ''), Object.values(ChatStatus));
    if (!status) throw new BadRequestException('Status diperlukan.');
    if (status === 'BOT' && (!thread.connection.isSimulation || !simulationEnabled())) throw new ServiceUnavailableException('Bot saat ini tersedia untuk akun simulasi.');
    await this.db.$transaction(async (db) => {
      const updated = await db.conversation.updateMany({ where: { id, revision: expected }, data: { chatStatus: status, handoffReason: status === 'HUMAN' ? 'Diambil alih oleh admin.' : null, revision: { increment: 1 } } });
      if (!updated.count) throw new ConflictException('Percakapan berubah. Muat ulang sebelum melanjutkan.');
      await db.simulationCallback.updateMany({ where: { message: { threadId: id }, status: { in: ['PENDING', 'PROCESSING', 'PAUSED'] } }, data: { status: status === 'BOT' ? 'SUPERSEDED' : 'PAUSED' } });
      // Only the latest unanswered customer message is eligible when an admin resumes the bot.
      if (status === 'BOT' && thread.lastMessageId) await db.simulationCallback.updateMany({
        where: { messageId: thread.lastMessageId, status: { in: ['SUPERSEDED', 'FAILED'] }, message: { direction: 'INBOUND' } },
        data: { status: 'PENDING', attempts: 0, availableAt: new Date(), error: null },
      });
    });
    return this.detail(req, id);
  }

  @Post(':id/reply')
  async reply(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const thread = await this.thread(req.vendorId, id);
    if (!thread.connection.isSimulation || !simulationEnabled()) throw new ServiceUnavailableException('Balasan admin saat ini tersedia untuk akun simulasi; pengiriman ke provider belum diaktifkan.');
    const expected = revision(body);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 4096 || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId)) throw new BadRequestException('Teks atau ID permintaan tidak valid.');
    const key = { connectionId_externalId: { connectionId: thread.connectionId, externalId: `admin:${body.requestId}` } };
    await this.db.$transaction(async (db) => {
      const existing = await db.message.findUnique({ where: key });
      if (existing) {
        if (existing.threadId !== id || existing.body !== text) throw new ConflictException('ID permintaan sudah digunakan.');
        return;
      }
      const changed = await db.conversation.updateMany({ where: { id, revision: expected }, data: { chatStatus: 'HUMAN', handoffReason: 'Admin sedang membalas.', revision: { increment: 1 } } });
      if (!changed.count) throw new ConflictException('Percakapan berubah. Muat ulang dan periksa pesan terbaru.');
      const message = await db.message.create({ data: {
        ...key.connectionId_externalId, threadId: id, conversationId: thread.externalId, senderId: thread.connection.externalId,
        direction: 'OUTBOUND', authorType: 'ADMIN', authorName: req.username, body: text, sentAt: new Date(),
      } });
      await db.conversation.update({ where: { id }, data: { lastMessageId: message.id, lastMessagePreview: text.slice(0, 200), lastMessageAt: message.sentAt } });
      await db.simulationCallback.updateMany({ where: { message: { threadId: id }, status: { in: ['PENDING', 'PROCESSING', 'PAUSED', 'FAILED'] } }, data: { status: 'SUPERSEDED' } });
    });
    return this.detail(req, id);
  }
}
