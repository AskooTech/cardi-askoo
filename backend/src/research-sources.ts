export type Grounding = {
  groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
  groundingSupports?: Array<{ segment?: { text?: string }; groundingChunkIndices?: number[] }>;
  searchEntryPoint?: { renderedContent?: string };
  webSearchQueries?: string[];
};
export type ResearchSource = { url: string; title: string; excerpt: string; platform: string; kind: string; query: string };
export const leadTypes = ['POTENTIAL_BUYER', 'COMMUNITY', 'SELLER', 'UNCLEAR', 'IRRELEVANT'];

export function platformForUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return;
    const host = url.hostname;
    if (['threads.net', 'threads.com'].some((domain) => host === domain || host === 'www.' + domain)) return 'THREADS';
    if (['instagram.com', 'www.instagram.com'].includes(host)) return 'INSTAGRAM';
    if (['facebook.com', 'www.facebook.com', 'm.facebook.com', 'mbasic.facebook.com', 'web.facebook.com'].includes(host)) return 'FACEBOOK';
  } catch { return; }
}

// Only concrete posts are lead evidence. Profiles, hashtag feeds and group landing pages are not posts.
export function postUrl(value: string) {
  const platform = platformForUrl(value);
  if (!platform) return;
  const url = new URL(value), path = url.pathname;
  let kind = 'POST';
  if (platform === 'INSTAGRAM' && !/^\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(path)) return;
  if (platform === 'THREADS') {
    if (!/^\/@[A-Za-z0-9_.]+\/post\/[A-Za-z0-9_-]+\/?$/.test(path)) return;
    kind = 'THREAD';
  }
  if (platform === 'FACEBOOK') {
    const post = /^\/(?:[A-Za-z0-9_.-]+\/)?posts\/[A-Za-z0-9]+\/?$/.test(path);
    const groupPost = /^\/groups\/[A-Za-z0-9_.-]+\/(posts|permalink)\/[A-Za-z0-9]+\/?$/.test(path);
    const video = /^\/(?:[A-Za-z0-9_.-]+\/videos\/|reel\/)[A-Za-z0-9]+\/?$/.test(path);
    const story = ['/story.php', '/permalink.php'].includes(path) && /^[A-Za-z0-9]+$/.test(url.searchParams.get('story_fbid') || '') && /^\d+$/.test(url.searchParams.get('id') || '');
    const photo = ['/photo.php', '/photo', '/photo/'].includes(path) && /^\d+$/.test(url.searchParams.get('fbid') || '');
    if (!post && !groupPost && !video && !story && !photo) return;
    if (groupPost) kind = 'GROUP_POST';
  }
  url.hostname = platform === 'THREADS' ? 'www.threads.com' : platform === 'INSTAGRAM' ? 'www.instagram.com' : 'www.facebook.com';
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (!['id', 'story_fbid', 'fbid'].includes(key)) url.searchParams.delete(key);
  if (!url.pathname.endsWith('/') && !url.pathname.endsWith('.php')) url.pathname += '/';
  return { url: url.href, platform, kind };
}

export async function groundedSources(grounding: Grounding | undefined, platform: string, query: string, fetcher: typeof fetch = fetch): Promise<ResearchSource[]> {
  const chunks = (grounding?.groundingChunks ?? []).slice(0, 12);
  const results = await Promise.all(chunks.map(async (chunk, index) => {
    try {
      let value = chunk.web?.uri;
      if (!value) return;
      if (!platformForUrl(value)) {
        const redirect = new URL(value);
        if (redirect.protocol !== 'https:' || redirect.hostname !== 'vertexaisearch.cloud.google.com' || !redirect.pathname.startsWith('/grounding-api-redirect/') || redirect.port || redirect.username || redirect.password) return;
        const response = await fetcher(redirect, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
        value = response.headers.get('location') ?? undefined;
        await response.body?.cancel();
      }
      const source = value && postUrl(value);
      if (!source || source.platform !== platform) return;
      // A segment citing multiple posts cannot safely be attributed to one author.
      const excerpt = (grounding?.groundingSupports ?? [])
        .filter((support) => support.groundingChunkIndices?.length === 1 && support.groundingChunkIndices[0] === index)
        .map((support) => support.segment?.text?.trim()).filter(Boolean).join('\n').slice(0, 2500);
      if (!excerpt) return;
      return { ...source, title: (chunk.web?.title || source.url).slice(0, 300), excerpt, query };
    } catch { return; }
  }));
  return [...new Map(results.filter((r): r is ResearchSource => !!r).map((r) => [r.url, r])).values()];
}

export const planSchema = {
  type: 'OBJECT', required: ['productSummary', 'targetCustomers', 'expandedKeywords', 'searches'], properties: {
    productSummary: { type: 'STRING' }, targetCustomers: { type: 'ARRAY', maxItems: 8, items: { type: 'STRING' } },
    expandedKeywords: { type: 'ARRAY', maxItems: 20, items: { type: 'STRING' } },
    searches: { type: 'ARRAY', minItems: 3, maxItems: 3, items: { type: 'OBJECT', required: ['angle', 'query'], properties: { angle: { type: 'STRING' }, query: { type: 'STRING' } } } },
  },
};
export function searchPlan(value: Record<string, unknown>) {
  const strings = (list: unknown, max: number) => {
    if (!Array.isArray(list) || !list.length || list.length > 50 || list.some((s) => typeof s !== 'string' || !s.trim() || s.length > 200)) throw new Error('Keyword AI tidak valid.');
    return [...new Set(list.map((s: string) => s.trim()))].slice(0, max);
  };
  if (typeof value.productSummary !== 'string' || !value.productSummary.trim() || value.productSummary.length > 1500 || !Array.isArray(value.searches) || value.searches.length < 2 || value.searches.length > 3) throw new Error('Rencana riset tidak valid.');
  const searches = value.searches.map((s) => {
    if (!s || typeof s.angle !== 'string' || !s.angle.trim() || s.angle.length > 200 || typeof s.query !== 'string' || !s.query.trim() || s.query.length > 300 || /(?:site:|https?:\/\/)/i.test(s.query)) throw new Error('Query AI tidak valid.');
    return { angle: s.angle.trim(), query: s.query.trim() };
  });
  return { productSummary: value.productSummary, targetCustomers: strings(value.targetCustomers, 8), expandedKeywords: strings(value.expandedKeywords, 20), searches };
}
export const assessmentSchema = {
  type: 'OBJECT', required: ['results'], properties: { results: { type: 'ARRAY', items: {
    type: 'OBJECT', required: ['sourceIndex', 'leadType', 'score', 'intent', 'evidence', 'reason', 'approach', 'uncertainty'], properties: {
      sourceIndex: { type: 'INTEGER' }, leadType: { type: 'STRING', enum: leadTypes }, score: { type: 'INTEGER' },
      intent: { type: 'STRING', enum: ['EXPLICIT_NEED', 'RELEVANT_ACTIVITY', 'SELLING', 'UNCLEAR'] },
      evidence: { type: 'STRING' }, reason: { type: 'STRING' }, approach: { type: 'STRING' }, uncertainty: { type: 'STRING' },
    },
  } } },
};
export function assessedSources(value: Record<string, unknown>, sources: ResearchSource[]) {
  if (!Array.isArray(value.results)) throw new Error('Penilaian AI tidak valid.');
  const seen = new Set<number>();
  return value.results.map((row) => {
    const source = sources[row?.sourceIndex];
    if (!source || !Number.isSafeInteger(row.sourceIndex) || seen.has(row.sourceIndex) || !leadTypes.includes(row.leadType) || !Number.isInteger(row.score) || row.score < 0 || row.score > 100 || !['EXPLICIT_NEED','RELEVANT_ACTIVITY','SELLING','UNCLEAR'].includes(row.intent)) throw new Error('Penilaian sumber tidak valid.');
    seen.add(row.sourceIndex);
    for (const key of ['evidence', 'reason', 'approach', 'uncertainty']) if (typeof row[key] !== 'string' || row[key].length > 2000) throw new Error('Bukti AI tidak valid.');
    if (!row.evidence.trim() || !source.excerpt.includes(row.evidence)) throw new Error('Bukti tidak cocok dengan sumber.');
    const leadType = row.intent === 'SELLING' ? 'SELLER' : row.intent === 'UNCLEAR' ? 'UNCLEAR' : row.leadType;
    const cap = ['SELLER', 'IRRELEVANT', 'UNCLEAR'].includes(leadType) ? 20 : row.intent === 'EXPLICIT_NEED' ? 100 : 60;
    return { source, leadType, leadScore: Math.min(row.score, cap), assessment: {
      intent: row.intent, evidence: row.evidence, reason: row.reason, approach: row.approach, uncertainty: row.uncertainty,
    } };
  });
}
