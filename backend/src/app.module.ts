import { ResearchController, ResearchWorker } from './research';
import { WorkspaceAi } from './workspace-ai';
import { SummaryController, SummaryWorker } from './summary';
import { ConversationController } from './conversation.controller';
import { SimulationController, SimulationGuard } from './simulation/simulation.controller';
import { SimulationWorker } from './simulation/simulation.worker';
import { Controller, Get, Module } from '@nestjs/common';

import { Realtime, RealtimeInterceptor } from './realtime';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth.controller';
import { DbService } from './db.service';
import { InboxController } from './inbox.controller';
import { InstagramWebhookController } from './instagram-webhook.controller';
import { VendorGuard } from './session';
import { AttendanceController } from './attendance/attendance.controller';
import { WhatsAppWebhookController } from './attendance/whatsapp-webhook.controller';
import { AttendanceWorker } from './attendance/attendance.worker';
import { AttendanceAi } from './attendance/attendance-ai';
import { WhatsAppClient } from './attendance/whatsapp';

@Controller('health')
class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ limit: 120, ttl: 60_000 }])],
  controllers: [
    ResearchController, SummaryController, ConversationController, SimulationController, HealthController, AuthController, AttendanceController, InboxController,
    WhatsAppWebhookController, InstagramWebhookController,
  ],
  providers: [
    ResearchWorker, WorkspaceAi, SummaryWorker, Realtime, { provide: APP_INTERCEPTOR, useClass: RealtimeInterceptor }, SimulationGuard, SimulationWorker, DbService, VendorGuard, AttendanceWorker, AttendanceAi, WhatsAppClient,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
