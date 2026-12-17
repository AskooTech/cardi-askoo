import { CallHandler, ExecutionContext, Injectable, NestInterceptor, OnModuleDestroy } from '@nestjs/common';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { tap } from 'rxjs';
import { DbService } from './db.service';
import { hashToken, sessionCookie, VendorRequest } from './session';

@Injectable()
export class Realtime implements OnModuleDestroy {
  private io?: Server;
  constructor(private readonly db: DbService) {}

  attach(server: HttpServer, origins: Set<string>) {
    this.io = new Server(server, {
      path: '/realtime', addTrailingSlash: false, maxHttpBufferSize: 16_384,
      allowRequest: (request, done) => done(null, origins.has(request.headers.origin ?? '')),
    });
    this.io.use(async (socket, next) => {
      try {
        const token = socket.request.headers.cookie?.split(';').map((value) => value.trim())
          .find((value) => value.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
        if (!token || !/^[a-f0-9]{64}$/.test(token)) return next(new Error('Unauthorized'));
        const tokenHash = hashToken(token);
        const session = await this.db.session.findUnique({ where: { tokenHash, expiresAt: { gt: new Date() } },
          select: { user: { select: { vendorId: true } } } });
        if (!session) return next(new Error('Unauthorized'));
        socket.data.vendorId = session.user.vendorId;
        socket.data.tokenHash = tokenHash;
        next();
      } catch { next(new Error('Session unavailable')); }
    });
  }

  // Revalidate before each notification so logout and session expiry stop delivery.
  async changed(vendorId: string) {
    if (!this.io) return;
    const sockets = [...this.io.sockets.sockets.values()].filter((socket) => socket.data.vendorId === vendorId);
    await Promise.all(sockets.map(async (socket) => {
      try {
        const session = await this.db.session.findUnique({ where: { tokenHash: socket.data.tokenHash, expiresAt: { gt: new Date() } }, select: { tokenHash: true } });
        if (!session) { socket.disconnect(true); return; }
        socket.emit('workspace.changed');
      } catch { socket.disconnect(true); }
    }));
  }
  onModuleDestroy() { this.io?.close(); }
}

@Injectable()
export class RealtimeInterceptor implements NestInterceptor {
  constructor(private readonly realtime: Realtime) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<VendorRequest>();
    return next.handle().pipe(tap(() => {
      if (request.vendorId && ['POST', 'DELETE', 'PATCH'].includes(request.method)) void this.realtime.changed(request.vendorId);
    }));
  }
}
