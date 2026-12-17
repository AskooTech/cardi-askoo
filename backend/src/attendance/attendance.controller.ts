import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode,
  NotFoundException, Param, Post, Req, ServiceUnavailableException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { DbService } from '../db.service';
import { VendorGuard, type VendorRequest } from '../session';
import { seal, unseal } from './crypto';
import { normalizePhoto, photoLimit } from './photo';
import { WhatsAppClient } from './whatsapp';

const groupFields = {
  id: true, name: true, externalId: true, inviteUrl: true, attendanceEnabled: true, failed: true,
} satisfies Prisma.WhatsAppGroupSelect;

export const attendanceTimezone = 'Asia/Jakarta';
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: attendanceTimezone });

@Controller('attendance')
@UseGuards(VendorGuard)
export class AttendanceController {
  constructor(private readonly db: DbService, private readonly whatsapp: WhatsAppClient) {}

  @Get('whatsapp')
  async connections(@Req() request: VendorRequest) {
    return this.db.connection.findMany({
      where: { vendorId: request.vendorId, channel: 'WHATSAPP' },
      select: { id: true, externalId: true, isSimulation: true },
    });
  }

  @Post('whatsapp/embedded-signup')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async connectEmbeddedSignup(@Req() request: VendorRequest, @Body() body: Record<string, unknown>) {
    const { code, phoneId, wabaId } = body ?? {};
    if (typeof code !== 'string' || !/^[a-zA-Z0-9._-]{20,4096}$/.test(code) ||
        typeof phoneId !== 'string' || !/^\d{5,30}$/.test(phoneId) ||
        typeof wabaId !== 'string' || !/^\d{5,30}$/.test(wabaId)) {
      throw new BadRequestException('Data onboarding WhatsApp dari Meta tidak valid.');
    }
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;
    const version = process.env.META_GRAPH_VERSION ?? 'v27.0';
    if (!appId || !appSecret || !/^v\d+\.0$/.test(version)) {
      throw new ServiceUnavailableException('Onboarding Meta belum dikonfigurasi.');
    }

    let accessToken: string;
    try {
      const params = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
      const response = await fetch(`https://graph.facebook.com/${version}/oauth/access_token?${params}`, {
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error();
      const result = await response.json() as { access_token?: unknown };
      if (typeof result.access_token !== 'string' || result.access_token.length < 20 || result.access_token.length > 4096) {
        throw new Error();
      }
      accessToken = result.access_token;
    } catch {
      throw new BadRequestException('Meta tidak dapat memverifikasi sesi onboarding. Silakan coba lagi.');
    }

    await this.whatsapp.checkPhone(phoneId, accessToken);
    await this.whatsapp.connectWaba(wabaId, phoneId, accessToken);
    const token = seal(Buffer.from(accessToken), request.vendorId + ':' + phoneId);
    try {
      return await this.db.connection.upsert({
        where: { channel_externalId: { channel: 'WHATSAPP', externalId: phoneId }, vendorId: request.vendorId },
        create: { channel: 'WHATSAPP', externalId: phoneId, vendorId: request.vendorId, accessToken: token },
        update: { accessToken: token },
        select: { id: true, externalId: true, isSimulation: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Nomor bisnis ini sudah terhubung.');
      }
      throw error;
    }
  }

  @Get('groups')
  listGroups(@Req() request: VendorRequest) {
    return this.db.whatsAppGroup.findMany({
      where: { connection: { vendorId: request.vendorId }, createdInCardi: true },
      select: groupFields,
      orderBy: { name: 'asc' },
    });
  }

  @Post('groups')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async createGroup(@Req() request: VendorRequest, @Body() body: Record<string, unknown>) {
    const { connectionId, name, attendanceEnabled } = body ?? {};
    if (typeof connectionId !== 'string' || typeof name !== 'string' ||
        !name.trim() || name.trim().length > 64 || typeof attendanceEnabled !== 'boolean') {
      throw new BadRequestException('Masukkan akun WhatsApp dan nama grup (maks. 64 karakter).');
    }
    const connection = await this.db.connection.findFirst({
      where: { id: connectionId, vendorId: request.vendorId, channel: 'WHATSAPP' },
    });
    if (!connection?.accessToken) throw new NotFoundException('Akun WhatsApp belum terhubung.');
    const token = unseal(connection.accessToken, connection.vendorId + ':' + connection.externalId).toString();
    const requestId = await this.whatsapp.createGroup(connection.externalId, token, name.trim());
    // A lifecycle callback can arrive before this request finishes.
    return this.db.whatsAppGroup.upsert({
      where: { connectionId_requestId: { connectionId, requestId } },
      create: { connectionId, requestId, name: name.trim(), attendanceEnabled, createdInCardi: true },
      update: { name: name.trim(), attendanceEnabled, createdInCardi: true },
      select: groupFields,
    });
  }

  private async findGroup(vendorId: string, id: string) {
    const group = await this.db.whatsAppGroup.findFirst({
      where: { id, connection: { vendorId }, attendanceEnabled: true, createdInCardi: true },
      select: groupFields,
    });
    if (!group) throw new NotFoundException('Grup absensi tidak ditemukan.');
    return group;
  }

  @Post('groups/:groupId/members')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('photo', {
    limits: { fileSize: photoLimit, files: 1, fields: 3, fieldSize: 256 },
  }))
  async enroll(
    @Req() request: VendorRequest,
    @Param('groupId') groupId: string,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    const group = await this.findGroup(request.vendorId, groupId);
    if (group.failed || !group.externalId) throw new BadRequestException('Grup WhatsApp belum aktif.');
    const { name, phone, consent } = body ?? {};
    const number = typeof phone === 'string' ? phone.trim().replace(/^\+/, '') : '';
    if (!/^[1-9]\d{6,14}$/.test(number) || typeof name !== 'string' ||
        !name.trim() || name.trim().length > 100 || !file || consent !== 'true') {
      throw new BadRequestException('Isi nama, nomor internasional, foto referensi, dan konfirmasi persetujuan member.');
    }
    const photo = await normalizePhoto(file.buffer).catch(() => {
      throw new BadRequestException('Gunakan foto JPEG/PNG yang valid.');
    });
    const referencePhoto = seal(photo, groupId + ':' + number);
    try {
      return await this.db.attendanceMember.create({
        data: { groupId, name: name.trim(), phone: number, referencePhoto },
        select: { id: true, name: true, phone: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Nomor WhatsApp sudah terdaftar di grup ini.');
      }
      throw error;
    }
  }

  @Delete('groups/:groupId/members/:memberId')
  @HttpCode(204)
  async remove(@Req() request: VendorRequest, @Param('groupId') groupId: string, @Param('memberId') memberId: string) {
    await this.findGroup(request.vendorId, groupId);
    const result = await this.db.attendanceMember.deleteMany({ where: { id: memberId, groupId } });
    if (!result.count) throw new NotFoundException('Member tidak ditemukan.');
  }

  @Get('groups/:groupId/today')
  async today(@Req() request: VendorRequest, @Param('groupId') groupId: string) {
    await this.findGroup(request.vendorId, groupId);
    const date = dayFormat.format(new Date());
    const start = new Date(`${date}T00:00:00+07:00`);
    const end = new Date(start.getTime() + 86_400_000);
    const members = await this.db.attendanceMember.findMany({
      where: { groupId }, select: { id: true, name: true, phone: true },
      orderBy: { name: 'asc' },
    });
    const events = await this.db.attendanceEvent.findMany({
      where: { groupId, status: { in: ['VERIFIED', 'REVIEW', 'PENDING'] }, message: { sentAt: { gte: start, lt: end } } },
      select: {
        id: true, intent: true, status: true, memberId: true, reason: true,
        message: { select: { sentAt: true } },
      },
      orderBy: { message: { sentAt: 'asc' } },
    });
    return {
      date,
      members: members.map((member) => {
        const verified = events.filter((event) => event.memberId === member.id && event.status === 'VERIFIED');
        const clockIn = verified.find((event) => event.intent === 'CLOCK_IN')?.message.sentAt ?? null;
        const clockOut = clockIn
          ? verified.findLast((event) => event.intent === 'CLOCK_OUT' && event.message.sentAt > clockIn)?.message.sentAt ?? null
          : null;
        return { ...member, clockIn, clockOut };
      }),
      review: events.filter((event) => event.status === 'REVIEW'),
      pending: events.filter((event) => event.status === 'PENDING').length,
    };
  }
}
