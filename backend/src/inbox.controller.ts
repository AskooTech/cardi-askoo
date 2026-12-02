import {
  BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Header,
  Post, Req, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { DbService } from './db.service';
import { VendorGuard, type VendorRequest } from './session';
import { seal } from './attendance/crypto';

@Controller('inbox')
@UseGuards(VendorGuard)
export class InboxController {
  constructor(private readonly db: DbService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  messages(@Req() request: VendorRequest) {
    return this.db.message.findMany({
      where: { connection: { vendorId: request.vendorId } },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true, senderId: true, conversationId: true, body: true, sentAt: true, direction: true,
        connection: { select: { channel: true, isSimulation: true } },
        attendanceEvent: { select: { intent: true } },
      },
    });
  }

  @Get('instagram')
  @Header('Cache-Control', 'no-store')
  instagram(@Req() request: VendorRequest) {
    return this.db.connection.findMany({
      where: { vendorId: request.vendorId, channel: 'INSTAGRAM' },
      select: { id: true, externalId: true },
      orderBy: { externalId: 'asc' },
    });
  }

  @Post('instagram')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async connectInstagram(@Req() request: VendorRequest, @Body() body: Record<string, unknown>) {
    const code = body?.code;
    if (typeof code !== 'string' || !/^[a-zA-Z0-9._-]{20,4096}$/.test(code)) {
      throw new BadRequestException('Kode login Instagram dari Meta tidak valid.');
    }
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET;
    const version = process.env.META_GRAPH_VERSION ?? 'v27.0';
    const origin = request.get('Origin') ?? '';
    const allowedOrigins = new Set((process.env.APP_ORIGIN ?? 'http://localhost:3000,http://127.0.0.1:3000')
      .split(',').map((value) => value.trim()).filter(Boolean));
    if (!appId || !appSecret || !/^v\d+\.0$/.test(version)) {
      throw new ServiceUnavailableException('Login Instagram belum dikonfigurasi.');
    }
    if (!allowedOrigins.has(origin)) throw new BadRequestException('Origin callback Instagram tidak diizinkan.');

    let accessToken: string;
    try {
      const params = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        code,
        redirect_uri: new URL('/meta/instagram/callback', origin).toString(),
      });
      const response = await fetch(`https://graph.facebook.com/${version}/oauth/access_token?${params}`, {
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error();
      const result = await response.json() as { access_token?: unknown };
      if (typeof result.access_token !== 'string' || result.access_token.length < 20 || result.access_token.length > 4096) throw new Error();
      accessToken = result.access_token;
    } catch {
      throw new BadRequestException('Meta tidak dapat memverifikasi login Instagram. Silakan coba lagi.');
    }

    let externalId: unknown;
    try {
      const response = await fetch(`https://graph.facebook.com/${version}/me?fields=id,username`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error();
      const account = await response.json() as { id?: unknown };
      externalId = account.id;
    } catch {
      throw new BadGatewayException('Meta tidak mengembalikan akun Instagram profesional yang valid.');
    }
    if (typeof externalId === 'number' && Number.isSafeInteger(externalId)) externalId = String(externalId);
    if (typeof externalId !== 'string' || !/^\d{5,30}$/.test(externalId)) {
      throw new BadGatewayException('Meta tidak mengembalikan ID Instagram yang valid.');
    }
    const encryptedToken = seal(Buffer.from(accessToken), request.vendorId + ':' + externalId);
    try {
      return await this.db.connection.upsert({
        where: { channel_externalId: { channel: 'INSTAGRAM', externalId }, vendorId: request.vendorId },
        create: { vendorId: request.vendorId, channel: 'INSTAGRAM', externalId, accessToken: encryptedToken },
        update: { accessToken: encryptedToken },
        select: { id: true, externalId: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Akun Instagram ini sudah terhubung.');
      }
      throw error;
    }
  }
}
