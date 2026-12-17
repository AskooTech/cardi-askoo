import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode,
  Post, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { DbService } from './db.service';
import { hashToken, sessionCookie, sessionToken, VendorGuard, VendorRequest } from './session';

const deriveKey = promisify(scrypt);
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
function credentials(body: unknown) {
  const input = body as Record<string, unknown> | null;
  const username = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
  const password = input?.password;
  if (!/^[a-z0-9_.-]{3,40}$/.test(username) || typeof password !== 'string' ||
      password.length < 12 || password.length > 128) {
    throw new BadRequestException('Username 3–40 karakter dan password 12–128 karakter diperlukan.');
  }
  return { username, password };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly db: DbService) {}

  private cookieOptions() {
    return { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' };
  }

  private async openSession(userId: string, response: Response) {
    const token = randomBytes(32).toString('hex');
    await this.db.session.create({
      data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + sessionDuration) },
    });
    response.cookie(sessionCookie, token, { ...this.cookieOptions(), maxAge: sessionDuration });
  }

  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const { username, password } = credentials(body);
    const vendorName = (body as { vendorName?: unknown }).vendorName;
    if (typeof vendorName !== 'string' || vendorName.trim().length < 2 || vendorName.trim().length > 100) {
      throw new BadRequestException('Nama vendor harus terdiri dari 2–100 karakter.');
    }
    const input = body as Record<string, unknown>;
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const address = typeof input.address === 'string' ? input.address.trim() : '';
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!description || description.length > 2000 || !address || address.length > 1000 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Jualannya apa, alamat, dan email valid wajib diisi.');
    }
    const salt = randomBytes(16).toString('hex');
    const key = (await deriveKey(password, salt, 64)) as Buffer;
    const user = await this.db.user.create({
      data: { username, passwordHash: `${salt}:${key.toString('hex')}`, vendor: { create: { name: vendorName.trim(), description, address, email, onboardingCompleted: false } } },
      select: { id: true },
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Username sudah digunakan.');
      }
      throw error;
    });
    await this.openSession(user.id, response);
    return { username };
  }

  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const { username, password } = credentials(body);
    const user = await this.db.user.findUnique({ where: { username } });
    const [salt, expected] = user?.passwordHash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const key = (await deriveKey(password, salt, 64)) as Buffer;
    if (!timingSafeEqual(key, Buffer.from(expected, 'hex')) || !user) {
      throw new UnauthorizedException('Username atau password salah.');
    }
    await this.openSession(user.id, response);
    return { username };
  }

  @Get('me')
  async me(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const token = sessionToken(request);
    if (!token) throw new UnauthorizedException();
    const session = await this.db.session.findUnique({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
      select: { user: { select: { username: true, vendor: { select: { name: true, description: true, address: true, email: true, onboardingCompleted: true } } } } },
    });
    if (!session) throw new UnauthorizedException();
    return session.user;
  }

  @Post('onboarding/complete')
  @UseGuards(VendorGuard)
  async completeOnboarding(@Req() request: VendorRequest) {
    await this.db.vendor.update({ where: { id: request.vendorId }, data: { onboardingCompleted: true } });
    return { completed: true };
  }

  @HttpCode(204)
  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = sessionToken(request);
    if (token) {
      await this.db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
    }
    response.clearCookie(sessionCookie, this.cookieOptions());
  }
}
