import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { DbService } from './db.service';

export const sessionCookie = 'cardi_session';

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionToken(request: Request) {
  const token: unknown = request.cookies?.[sessionCookie];
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}

export type VendorRequest = Request & { vendorId: string; username: string };

@Injectable()
export class VendorGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<VendorRequest>();
    const token = sessionToken(request);
    if (!token) throw new UnauthorizedException();
    const session = await this.db.session.findUnique({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
      select: { user: { select: { vendorId: true, username: true } } },
    });
    if (!session) throw new UnauthorizedException();
    request.vendorId = session.user.vendorId;
    request.username = session.user.username;
    return true;
  }
}
