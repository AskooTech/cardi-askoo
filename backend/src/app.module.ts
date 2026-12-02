import { ConversationController } from './conversation.controller';
import { SimulationController, SimulationGuard } from './simulation/simulation.controller';
import { SimulationWorker } from './simulation/simulation.worker';
import { Controller, Get, Module } from '@nestjs/common';

import { APP_GUARD } from '@nestjs/core';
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
    ConversationController, SimulationController, HealthController, AuthController, AttendanceController, InboxController,
    WhatsAppWebhookController, InstagramWebhookController,
  ],
  providers: [
    SimulationGuard, SimulationWorker, DbService, VendorGuard, AttendanceWorker, AttendanceAi, WhatsAppClient,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
