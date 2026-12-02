import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DbService } from '../db.service';
import { AttendanceAi } from './attendance-ai';
import { unseal } from './crypto';
import { InvalidPhotoError, normalizePhoto } from './photo';
import { WhatsAppClient } from './whatsapp';

const jobInclude = {
  message: { include: { connection: true } },
  group: { select: { failed: true, attendanceEnabled: true, createdInCardi: true } },
} satisfies Prisma.AttendanceEventInclude;
type Job = Prisma.AttendanceEventGetPayload<{ include: typeof jobInclude }>;
type Outcome = Pick<Prisma.AttendanceEventUpdateManyMutationInput, 'intent' | 'status' | 'reason'>;

@Injectable()
export class AttendanceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: DbService,
    private readonly ai: AttendanceAi,
    private readonly whatsapp: WhatsAppClient,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.process().catch(() => this.logger.warn('Could not poll attendance jobs.'));
    }, 2_000).unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async process() {
    if (this.running || !process.env.VERTEX_ATTENDANCE_MODEL) return;
    this.running = true;
    try {
      const jobs = await this.db.attendanceEvent.findMany({
        where: { status: 'PENDING', availableAt: { lte: new Date() } },
        orderBy: { availableAt: 'asc' },
        take: 4,
        include: jobInclude,
      });
      await Promise.all(jobs.map((job) => this.runJob(job)));
    } finally {
      this.running = false;
    }
  }

  private async runJob(job: Job) {
    const version = job.attempts + 1;
    const claim = await this.db.attendanceEvent.updateMany({
      where: { id: job.id, status: 'PENDING', attempts: job.attempts, availableAt: { lte: new Date() } },
      data: { attempts: version, availableAt: new Date(Date.now() + 120_000) },
    });
    if (!claim.count) return;
    const where = { id: job.id, attempts: version, status: 'PENDING' as const };
    let outcome: Outcome;
    try {
      outcome = await this.evaluate(job);
    } catch {
      if (version < 4) {
        await this.db.attendanceEvent.updateMany({
          where, data: { availableAt: new Date(Date.now() + 15_000 * (2 ** version)) },
        });
        return;
      }
      this.logger.warn(`Attendance job ${job.id} exhausted its retries.`);
      outcome = { status: 'REVIEW', reason: 'PROVIDER_ERROR' };
    }
    await this.db.attendanceEvent.updateMany({ where, data: { ...outcome, mediaId: null } });
  }

  private async evaluate(job: Job): Promise<Outcome> {
    if (job.group.failed || !job.group.attendanceEnabled || !job.group.createdInCardi) {
      return { status: 'IGNORED' };
    }
    const text = job.message.body?.trim();
    if (!text) return { status: 'IGNORED', intent: 'OTHER' };
    const intent = await this.ai.classify(text);
    if (intent === 'OTHER' || intent === 'INVOICE') return { intent, status: 'IGNORED' };

    const member = job.memberId ? await this.db.attendanceMember.findFirst({
      where: { id: job.memberId, groupId: job.groupId },
      select: { phone: true, referencePhoto: true },
    }) : null;
    if (!member) return { intent, status: 'REVIEW', reason: 'MEMBER_NOT_LINKED' };
    if (intent === 'CLOCK_OUT') return { intent, status: 'VERIFIED' };
    if (!member.referencePhoto) return { intent, status: 'REVIEW', reason: 'REFERENCE_PHOTO_REQUIRED' };
    if (!job.mediaId) return { intent, status: 'REVIEW', reason: 'PHOTO_REQUIRED' };

    const connection = job.message.connection;
    if (!connection.accessToken || !process.env.FACE_MATCH_URL) throw new Error('Face verification is unavailable.');
    const token = unseal(connection.accessToken, connection.vendorId + ':' + connection.externalId).toString();
    const reference = unseal(member.referencePhoto, job.groupId + ':' + member.phone);
    try {
      const bytes = await this.whatsapp.downloadPhoto(connection.externalId, token, job.mediaId);
      const submitted = await normalizePhoto(bytes);
      const result = await this.ai.compare(reference, submitted);
      return result === 'MATCH' ? { intent, status: 'VERIFIED' }
        : { intent, status: 'REVIEW', reason: result === 'NO_MATCH' ? 'FACE_MISMATCH' : 'PHOTO_UNUSABLE' };
    } catch (error) {
      if (error instanceof InvalidPhotoError) return { intent, status: 'REVIEW', reason: 'PHOTO_UNUSABLE' };
      throw error;
    }
  }
}
