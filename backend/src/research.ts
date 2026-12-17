import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { DbService } from './db.service';
import { WorkspaceAi } from './workspace-ai';
import { Realtime } from './realtime';
import { VendorGuard, VendorRequest } from './session';
import { text } from './simulation/payload';
import { assessedSources, assessmentSchema, groundedSources, leadTypes, planSchema, searchPlan } from './research-sources';
const platforms = ['THREADS', 'INSTAGRAM', 'FACEBOOK'];
const statuses = ['NOT_PROGRESSED', 'IN_PROGRESS', 'DONE'];
export { platformForUrl } from './research-sources';
export function researchFields(input: Record<string, unknown>) {
  const title = text(input.title, 'nama objektif', 120);
  const goal = typeof input.goal === 'string' ? input.goal.trim() : '';
  const region = typeof input.region === 'string' ? input.region.trim() : '';
  const products = typeof input.products === 'string' ? input.products.trim() : '';
  const keywords = input.keywords ?? [];
  if (products.length > 2000 || !Array.isArray(keywords) || keywords.length > 20 || keywords.some((k) => typeof k !== 'string' || !k.trim() || k.length > 100)) throw new BadRequestException('Produk atau keyword tidak valid.');
  const hashtags = input.hashtags, selected = input.platforms, intervalHours = Number(input.intervalHours);
  if (goal.length > 3000 || region.length > 200 || !Array.isArray(hashtags) || hashtags.length > 20 || hashtags.some((h) => typeof h !== 'string' || !h.trim() || h.length > 80) || !Array.isArray(selected) || selected.length > 3 || selected.some((p) => !platforms.includes(p)) || !Number.isSafeInteger(intervalHours) || intervalHours < 1 || intervalHours > 720 || typeof input.enabled !== 'boolean') throw new BadRequestException('Form objektif tidak valid. Interval 1–720 jam.');
  if (input.enabled && (!goal || !region || !selected.length)) throw new BadRequestException('Lengkapi goal, region, dan platform sebelum mengaktifkan jadwal.');
  return { title, goal, region, products, keywords: [...new Set(keywords.map((k: string) => k.trim()))], hashtags: [...new Set(hashtags.map((h) => h.trim()))] as string[], platforms: [...new Set(selected)] as string[], intervalHours, enabled: input.enabled };
}

@Injectable()
export class ResearchWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(ResearchWorker.name);
  constructor(private readonly db: DbService, private readonly ai: WorkspaceAi, private readonly realtime: Realtime) {}
  onModuleInit() { this.timer = setInterval(() => { void this.tick().catch(() => this.logger.warn('Antrean riset belum tersedia.')); }, 5000).unref(); }
  onModuleDestroy() { clearInterval(this.timer); }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const objectives = await this.db.researchObjective.findMany({ where: { AND: [{ OR: [{ runRequested: true }, { enabled: true, nextRunAt: { lte: new Date() } }, { leaseUntil: { lte: new Date() } }] }, { OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] }] }, take: 1, orderBy: { nextRunAt: 'asc' } });
      for (const objective of objectives) await this.run(objective.id);
    } finally { this.running = false; }
  }
  async run(id: string) {
    const leaseUntil = new Date(Date.now() + 30 * 60000);
    const claimed = await this.db.researchObjective.updateMany({
      where: { id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] },
      data: { leaseUntil, lastError: null, runRequested: false, runProgress: 'Memahami produk dan memperluas keyword…' },
    });
    if (!claimed.count) return;
    const objective = await this.db.researchObjective.findUniqueOrThrow({ where: { id }, include: { vendor: { select: { name: true, description: true, address: true } } } });
    const context = { vendor: objective.vendor, products: objective.products || objective.vendor.description,
      goal: objective.goal, keywords: objective.keywords, hashtags: objective.hashtags, region: objective.region };
    const failures: string[] = [];
    const searchEvidence: Array<{ platform: string; query: string; summary: string; searchHtml: string; queries: string[] }> = [];
    let saved = 0, completed = 0;
    const progress = async (runProgress: string) => {
      const current = await this.db.researchObjective.updateMany({ where: { id, leaseUntil }, data: { runProgress } });
      if (!current.count) throw new Error('Research lease changed.');
      await this.realtime.changed(objective.vendorId);
    };
    try {
      await progress('Memahami produk dan memperluas keyword…');
      const generated = await this.ai.generate(
        'Create an in-depth prospect discovery search plan in Indonesian from the actual vendor products, seed keywords, goal and region. Do not invent vendor offerings. Expand to 6–15 useful product synonyms, local language/slang, adjacent needs, use cases and potential customer segments. Return exactly 3 searches with different angles: explicit need/recommendation requests, relevant customer activities/use cases, and organizational/community purchase needs. Each query is a short natural search phrase (3–8 words), not an entire goal or all hashtags combined. Use the region appropriately, avoid over-constraining every query. No URLs/site operators. These are hypotheses, not discovered customers. If product details are missing, use the explicit goal only and state the uncertainty in productSummary.',
        context, planSchema,
      );
      const plan = searchPlan(generated.json!);
      await this.db.researchObjective.updateMany({ where: { id, leaseUntil }, data: { searchPlan: plan } });
      const total = objective.platforms.length * plan.searches.length;
      for (const platform of objective.platforms) {
        const domain = platform === 'THREADS' ? '(site:threads.com OR site:threads.net)' : platform === 'INSTAGRAM' ? 'site:instagram.com' : 'site:facebook.com';
        const found = new Set<string>();
        for (const search of plan.searches) {
          const query = `${domain} ${search.query}`;
          try {
            await progress(`${completed + 1}/${total} · ${platform}: ${search.angle}`);
            const result = await this.ai.generate(
              'Use live Google Search to find up to 6 actual individual public posts/threads for the requested platform and query. Seek potential customers for the vendor products. Consider requests for recommendations, unmet needs, relevant activities and community purchasing. Distinguish customers from competing sellers. Include plausible relevant activities even without explicit purchase intent; explain the weaker signal. Prefer recent posts but do not invent dates. Each post MUST have its own short paragraph with a citation to only that post, describing the specific supported content, need and region evidence. Cite concrete permalink URLs, never profiles, hashtag feeds, group landing pages, login pages or other websites. Do not claim results outside the target region match it; state location unknown if absent. Do not invent names, contact details, quotations or intent. When no posts are found, say so. Indonesian output.',
              { ...context, platform, query, angle: search.angle, targetCustomers: plan.targetCustomers },
              undefined, undefined, true,
            );
            searchEvidence.push({ platform, query, summary: result.text.slice(0,12000), searchHtml: result.grounding?.searchEntryPoint?.renderedContent || '', queries: result.grounding?.webSearchQueries || [] });
            const sources = (await groundedSources(result.grounding, platform, query)).filter((source) => !found.has(source.url)).slice(0,6);
            if (sources.length) {
              await progress(`${completed + 1}/${total} · Menilai ${sources.length} posting ${platform}…`);
              const evaluated = await this.ai.generate(
                'Evaluate each supplied source separately against the vendor products and goal. Return one result per sourceIndex (zero-based). Only use that source excerpt/title; never transfer facts between posts. evidence must be an EXACT nonempty substring copied from that source excerpt. This excerpt is a grounded search summary, not a verbatim quote of the original post. leadType: POTENTIAL_BUYER for evidenced relevant need/activity; COMMUNITY for relevant community activity; SELLER for someone promoting/selling the product; IRRELEVANT for unrelated/wrong-region posts; UNCLEAR if insufficient evidence. intent: EXPLICIT_NEED, RELEVANT_ACTIVITY, SELLING or UNCLEAR. Score 0–100 measures fit, NOT probability of purchase. Interest/activity without a request is at most 60. Sellers/unclear/unrelated at most 20. Explain product fit in reason, and a respectful helpful response in approach. uncertainty must state what is not verified, including location, recency, whether buying and source completeness. Never infer private traits or invent phone numbers/names. Indonesian output.',
                { ...context, sources }, assessmentSchema,
              );
              for (const row of assessedSources(evaluated.json!, sources)) {
                const { source, ...assessment } = row;
                const data = { title: source.title, excerpt: source.excerpt, kind: source.kind, ...assessment, matchedQuery: source.query, discoveredAt: new Date() };
                await this.db.$transaction(async (db) => {
                  // Fence writes against an expired/replaced run, including during server restarts.
                  const owner = await db.researchObjective.updateMany({ where: { id, leaseUntil }, data: { runProgress: `Menyimpan hasil ${platform}…` } });
                  if (!owner.count) throw new Error('Research lease changed.');
                  await db.researchResult.upsert({ where: { objectiveId_url: { objectiveId: id, url: source.url } },
                    create: { objectiveId: id, platform, url: source.url, ...data }, update: data });
                });
                found.add(source.url); saved++;
              }
            }
          } catch (error) {
            const code = (error as { response?: { status?: number } }).response?.status;
            failures.push(`${platform} / ${search.angle}: pencarian atau penilaian gagal${code ? ` (Vertex HTTP ${code})` : ''}.`);
          } finally { completed++; }
        }
        if (!found.size) failures.push(`${platform}: tidak ada posting dengan bukti spesifik yang dapat disimpan. Coba keyword atau region lebih luas; konten privat/tidak terindeks tidak tercakup.`);
      }
    } catch (error) {
      const code = (error as { response?: { status?: number } }).response?.status;
      failures.push(`Rencana riset belum berhasil${code ? ` (Vertex HTTP ${code})` : ''}. Periksa model, kredensial Vertex, dan konfigurasi produk.`);
    } finally {
      await this.db.researchObjective.updateMany({ where: { id, leaseUntil }, data: {
        leaseUntil: null, searchEvidence, lastRunAt: new Date(), lastError: failures.join(' ').slice(0,4000) || null,
        runProgress: `${saved} posting dinilai · ${completed} pencarian selesai${failures.length ? ' · lihat catatan' : ''}`,
        nextRunAt: new Date(Date.now() + objective.intervalHours * 3600000),
      } });
      await this.realtime.changed(objective.vendorId);
    }
  }
}

@Controller('research')
@UseGuards(VendorGuard)
export class ResearchController {
  constructor(private readonly db: DbService, private readonly ai: WorkspaceAi) {}
  private async owned(vendorId: string, id: string) {
    const objective = await this.db.researchObjective.findFirst({ where: { id, vendorId } });
    if (!objective) throw new NotFoundException(); return objective;
  }
  @Get('objectives')
  list(@Req() req: VendorRequest) { return this.db.researchObjective.findMany({ where: { vendorId: req.vendorId }, include: { _count: { select: { results: true } } }, orderBy: { createdAt: 'desc' } }); }
  @Post('objectives')
  async create(@Req() req: VendorRequest, @Body() body: Record<string, unknown>) {
    const vendor = await this.db.vendor.findUniqueOrThrow({ where: { id: req.vendorId }, select: { description: true } });
    return this.db.researchObjective.create({ data: { vendorId: req.vendorId, title: text(body.title, 'nama objektif', 120), products: vendor.description || '', goal: '', region: '', hashtags: [], platforms: [], messages: { create: { role: 'assistant', text: 'Apa tujuan objektif ini? Ceritakan produk, calon pelanggan, dan hasil yang ingin dicapai. Lalu kita tentukan hashtag, region, dan platformnya.' } } } });
  }
  @Get('objectives/:id')
  async detail(@Req() req: VendorRequest, @Param('id') id: string) {
    await this.owned(req.vendorId, id);
    const result = await this.db.researchObjective.findUnique({ where: { id }, include: { messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 } } });
    return result ? { ...result, messages: result.messages.reverse() } : null;
  }
  @Post('objectives/:id')
  async save(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const current = await this.owned(req.vendorId, id);
    if (current.runRequested || (current.leaseUntil && current.leaseUntil > new Date())) throw new ConflictException('Tunggu riset selesai sebelum mengubah konfigurasi.');
    const updated = await this.db.researchObjective.updateMany({ where: { id, vendorId: req.vendorId, runRequested: false, OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] }, data: researchFields(body) });
    if (!updated.count) throw new ConflictException('Riset mulai berjalan. Tunggu sebelum mengubah konfigurasi.');
    return this.detail(req, id);
  }
  @Post('objectives/:id/chat')
  async chat(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const objective = await this.owned(req.vendorId, id), message = text(body.text, 'pesan', 3000);
    const history = await this.db.researchMessage.findMany({ where: { objectiveId: id }, orderBy: { createdAt: 'desc' }, take: 16, select: { role: true, text: true } });
    const result = await this.ai.generate('You help an Indonesian vendor define a market research objective. Ask at most two concrete questions at a time about missing products, seed keywords, goal, hashtags, region and platforms (Threads, Instagram, Facebook). Use the supplied objective and previous messages. Never claim a search ran or results exist. Explain that schedule is configured in the adjacent form. Return a concise Indonesian reply.', { objective, vendor: await this.db.vendor.findUnique({ where: { id: req.vendorId }, select: { name: true, description: true } }), history: history.reverse(), message });
    const now = Date.now();
    await this.db.researchMessage.createMany({ data: [{ objectiveId: id, role: 'user', text: message, createdAt: new Date(now) }, { objectiveId: id, role: 'assistant', text: result.text.slice(0,6000), createdAt: new Date(now + 1) }] });
    return { reply: result.text };
  }
  @Post('objectives/:id/run')
  async run(@Req() req: VendorRequest, @Param('id') id: string) {
    const objective = await this.owned(req.vendorId,id);
    if (!objective.goal || !objective.region || !objective.platforms.length) throw new BadRequestException('Lengkapi dan simpan goal, region, dan platform dahulu.');
    if (objective.runRequested || (objective.leaseUntil && objective.leaseUntil > new Date())) throw new ConflictException('Penelusuran sedang berjalan.');
    const queued = await this.db.researchObjective.updateMany({ where: { id, vendorId: req.vendorId, runRequested: false, OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] }, data: { runRequested: true, lastError: null, runProgress: 'Menunggu giliran riset…' } });
    if (!queued.count) throw new ConflictException('Riset sudah masuk antrean.');
    return { queued: true };
  }
  @Get('results')
  async results(@Req() req: VendorRequest, @Query() query: Record<string,string>) {
    if (query.status && !statuses.includes(query.status)) throw new BadRequestException('Status tidak valid.');
    const skip = Number(query.skip ?? 0); if (!Number.isSafeInteger(skip)||skip<0) throw new BadRequestException('Halaman tidak valid.');
    if (query.platform && !platforms.includes(query.platform)) throw new BadRequestException('Platform tidak valid.');
    if (query.leadType && !leadTypes.includes(query.leadType)) throw new BadRequestException('Jenis prospek tidak valid.');
    const where = { objective: { vendorId: req.vendorId }, ...(query.platform ? { platform: query.platform } : {}), ...(query.leadType ? { leadType: query.leadType } : {}), ...(query.objective ? { objectiveId: query.objective } : {}), ...(query.status ? { status: query.status } : {}) };
    const [items,total] = await this.db.$transaction([this.db.researchResult.findMany({ where, include: { objective: { select: { title: true } } }, orderBy: [{ leadScore: 'desc' as const }, { discoveredAt: 'desc' as const }, { id: 'asc' as const }], take: 50, skip }),this.db.researchResult.count({where})]);
    return {items,total};
  }
  @Get('results/:id')
  async result(@Req() req: VendorRequest, @Param('id') id: string) {
    const result = await this.db.researchResult.findFirst({ where: { id, objective: { vendorId: req.vendorId } }, include: { objective: true } });
    if (!result) throw new NotFoundException(); return result;
  }
  @Post('results/:id/template')
  async template(@Req() req: VendorRequest, @Param('id') id: string) {
    const result = await this.result(req,id);
    const vendor = await this.db.vendor.findUniqueOrThrow({ where: { id: req.vendorId }, select: { name: true, description: true } });
    const generated = await this.ai.generate('Draft a short Indonesian social post suitable for this public research target. Use only supplied vendor facts. Do not invent promotions, claims, contacts or discounts. Be relevant and avoid pretending to be a member/customer. This is a draft for vendor review, never claim it has been published. Return plain text.', { vendor, goal: result.objective.goal, target: { title: result.title, url: result.url, excerpt: result.excerpt, assessment: result.assessment }, feedback: result.vendorFeedback });
    return this.db.researchResult.update({ where: { id }, data: { template: generated.text.slice(0,5000), status: 'IN_PROGRESS' } });
  }
  @Post('results/:id')
  async updateResult(@Req() req: VendorRequest, @Param('id') id: string, @Body() body: Record<string,unknown>) {
    await this.result(req,id);
    if (!statuses.includes(String(body.status)) || typeof body.template !== 'string' || body.template.length>5000 || typeof body.vendorFeedback !== 'string'||body.vendorFeedback.length>2000) throw new BadRequestException('Template atau status tidak valid.');
    if (body.status==='DONE' && (!body.template.trim() || !body.vendorFeedback.trim())) throw new BadRequestException('Isi template dan masukan vendor sebelum menandai selesai.');
    return this.db.researchResult.update({ where: { id }, data: { status:String(body.status),template:body.template.trim(),vendorFeedback:body.vendorFeedback.trim() } });
  }
}
