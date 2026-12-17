// Uses temporary vendors and real Vertex calls. Never sends messages to providers.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
Object.assign(process.env, { ...parseEnv(readFileSync('backend/.env', 'utf8')), ...process.env });
const { PrismaClient } = require('@prisma/client');
const { io } = require('socket.io-client');
const sharp = require('sharp');
const db = new PrismaClient();
const base = process.env.CARDI_CHECK_BASE || 'http://127.0.0.1:3001';
const origin = 'http://localhost:3000';
const usernames = [], sockets = [];
const pause = ms => new Promise(r => setTimeout(r, ms));
async function call(path, body, cookie = '', expected = 200) {
  const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const data = await r.json().catch(() => null);
  assert.equal(r.status, expected, path + ': ' + JSON.stringify(data));
  return { data, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
async function vendor() {
  const username = 'workspace_check_' + randomBytes(4).toString('hex'); usernames.push(username);
  const profile = { username, password: randomBytes(16).toString('hex'), vendorName: 'Toko Bola POC', description: 'Menjual bola sepak dan futsal kepada sekolah, klub dan tim. Bola sepak Rp150000 per buah. Jakarta.', address: 'Jakarta', email: 'poc@example.test' };
  await call('/auth/register', { username, password: profile.password, vendorName: profile.vendorName }, '', 400);
  const { cookie } = await call('/auth/register', profile, '', 201);
  assert.equal((await call('/auth/me', undefined, cookie)).data.vendor.onboardingCompleted, false);
  await call('/auth/onboarding/complete', {}, cookie, 201);
  assert.equal((await call('/auth/me', undefined, cookie)).data.vendor.onboardingCompleted, true);
  return cookie;
}
async function until(label, query, predicate, duration = 180000) {
  const deadline = Date.now() + duration;
  while (Date.now() < deadline) { const result = await query(); if (predicate(result)) return result; await pause(1500); }
  throw new Error('Timeout: ' + label);
}
(async () => {
  const owner = await vendor(), other = await vendor();
  const socket = io(base, { path: '/realtime', addTrailingSlash: false, transports: ['websocket'], reconnection: false, extraHeaders: { Cookie: owner, Origin: origin } }); sockets.push(socket);
  await new Promise((resolve,reject) => { socket.once('connect',resolve); socket.once('connect_error',reject); });
  let events = 0; socket.on('workspace.changed', () => events++);
  const accounts = (await call('/simulation/setup', { businessName: 'Toko Bola POC', phoneNumber: '6280000000701', knowledge: 'Jual bola sepak Rp150000 per buah dan bola futsal. Jakarta.' }, owner, 201)).data;
  assert.equal(accounts.length, 3);
  const repeated = (await call('/simulation/setup', { businessName: 'Toko Bola POC', phoneNumber: '6280000000701', knowledge: 'Jual bola sepak Rp150000 per buah dan bola futsal. Jakarta.' }, owner, 201)).data;
  assert.deepEqual(repeated.map(c => c.id).sort(), accounts.map(c => c.id).sort());
  console.log('PASS registration, optional onboarding, webhook onboarding idempotence, socket authentication.');
  let thread;
  for (const account of accounts) {
    const sent = (await call('/simulation/messages/' + account.channel.toLowerCase(), { connectionId: account.id, sender: '6280000000702', contactName: 'Dina POC', text: 'Berapa harga satu bola sepak?' }, owner, 202)).data;
    if (account.channel === 'WHATSAPP') {
      thread = (await call('/inbox/conversations/' + sent.threadId, undefined, owner)).data;
      await call('/inbox/conversations/' + thread.id + '/stage', { revision: thread.revision, pipelineStage: 'NEGOTIATION', manual: true }, owner, 201);
    }
    await until('Vertex ' + account.channel, async () => (await call('/simulation/callbacks/' + sent.callbackId,undefined,owner)).data, j => { if(j.status==='FAILED') throw new Error(j.error); return j.status==='REPLIED'; });
    const detail = (await call('/inbox/conversations/' + sent.threadId, undefined, owner)).data;
    assert.equal(detail.contactName,'Dina POC'); assert.equal(detail.messages.filter(m => m.authorType==='BOT').length,1);
    if(account.channel==='WHATSAPP') { thread=detail; assert.equal(thread.pipelineManual,true); assert.equal(thread.pipelineStage,'NEGOTIATION'); }
  }
  await call('/inbox/conversations/'+thread.id,undefined,other,404);
  await call('/inbox/conversations/'+thread.id+'/stage',{revision:0,pipelineStage:'WON',manual:true},owner,409);
  thread=(await call('/inbox/conversations/'+thread.id+'/status',{revision:thread.revision,chatStatus:'HUMAN'},owner,201)).data;
  const wa=accounts.find(c=>c.channel==='WHATSAPP');
  const paused=(await call('/simulation/messages/whatsapp',{connectionId:wa.id,sender:thread.externalId,text:'Boleh dibantu admin?'},owner,202)).data;
  assert.equal(paused.status,'PAUSED');
  thread=(await call('/inbox/conversations/'+thread.id,undefined,owner)).data;
  const reply={revision:thread.revision,text:'Tentu, saya admin akan membantu.',requestId:randomUUID()};
  await call('/inbox/conversations/'+thread.id+'/reply',reply,owner,201);
  thread=(await call('/inbox/conversations/'+thread.id+'/reply',reply,owner,201)).data;
  assert.equal(thread.messages.filter(m=>m.authorType==='ADMIN').length,1);
  thread=(await call('/inbox/conversations/'+thread.id+'/status',{revision:thread.revision,chatStatus:'COMPLETED'},owner,201)).data;
  assert.equal(thread.chatStatus,'COMPLETED');
  thread=(await call('/inbox/conversations/'+thread.id+'/status',{revision:thread.revision,chatStatus:'BOT'},owner,201)).data;
  await call('/inbox/conversations/'+thread.id+'/stage',{revision:thread.revision,manual:false},owner,201);
  const listing=(await call('/inbox/conversations?status=BOT&search=Dina',undefined,owner)).data;
  assert.equal(listing.total,3); assert.equal((await call('/inbox/conversations',undefined,other)).data.total,0);
  console.log('PASS three real Vertex channel replies, manual pipeline preservation, filters, takeover, reply deduplication, completion, return to bot, vendor isolation.');
  thread=(await call('/inbox/conversations/'+thread.id,undefined,owner)).data;
  await call('/inbox/conversations/'+thread.id+'/status',{revision:thread.revision,chatStatus:'HUMAN'},owner,201);
  const svg='<svg width="800" height="400" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="sans-serif" font-size="26"><text x="30" y="50">TOKO BOLA POC - INVOICE PENJUALAN</text><text x="30" y="100">Invoice SALES-POC-001</text><text x="30" y="150">Pelanggan: Tim Futsal Demo</text><text x="30" y="200">3 Bola sepak x Rp150.000 = Rp450.000</text><text x="30" y="260">TOTAL: IDR 450000</text><text x="30" y="310">Penjualan toko kepada pelanggan</text></g></svg>';
  const photo=await sharp(Buffer.from(svg)).png().toBuffer();
  for(const [sender,text,image,direction,amount] of [
    [thread.externalId,'Saya supplier. Invoice pembelian toko Anda: 5 bola x Rp100000 = Rp500000. Tagihan supplier kepada toko Anda, belum dibayar.',null,'OUTPUT','500000'],
    ['6280000000704','Saya SPG toko. Ini foto invoice penjualan toko kami kepada pelanggan.',photo,'INPUT','450000'],
  ]) {
    const sent=(await call('/simulation/messages/whatsapp',{connectionId:wa.id,sender,text,...(image?{attachmentData:image.toString('base64'),attachmentMimeType:'image/png'}:{})},owner,202)).data;
    if(direction==='OUTPUT')assert.equal(sent.status,'PAUSED');
    const review=await until('invoice '+direction,()=>db.transactionReview.findUnique({where:{messageId:sent.messageId}}),r=>{if(r?.status==='FAILED')throw new Error(r.reason);return r?.status==='READY';});
    assert.equal(review.direction,direction);assert.equal(review.amount.toString(),amount);
    await call('/summary/'+review.id+'/review',{revision:review.revision,validation:'CORRECT'},other,404);
    await call('/summary/'+review.id+'/review',{revision:review.revision,validation:'CORRECT'},owner,201);
    await call('/summary/'+review.id+'/review',{revision:review.revision,validation:'INCORRECT'},owner,409);
  }
  const summary=(await call('/summary?validation=CORRECT',undefined,owner)).data;
  assert.equal(summary.total,2);assert.ok(summary.items.every(r=>r.message.threadId));
  console.log('PASS actual Vertex invoice extraction from text and image, income/expense, exact totals, review ownership/revision, summary chat links.');
  const objective=(await call('/research/objectives',{title:'POC football customers'},owner,201)).data;
  const config={title:objective.title,products:'Bola sepak dan bola futsal untuk klub amatir dan sekolah',keywords:['futsal','sepak bola'],goal:'Menemukan tim dan sekolah yang beraktivitas futsal dan berpotensi membutuhkan bola',hashtags:[],region:'Indonesia',platforms:['INSTAGRAM','FACEBOOK','THREADS'],intervalHours:24,enabled:false};
  await call('/research/objectives/'+objective.id,config,owner,201);
  await call('/research/objectives/'+objective.id,undefined,other,404);
  const chat=(await call('/research/objectives/'+objective.id+'/chat',{text:'Kami menjual bola sepak dan futsal. Bagaimana memperluas keyword untuk calon pelanggan sekolah dan klub?'},owner,201)).data;
  assert.ok(chat.reply.length>20);
  let done = null;
  if (process.env.CARDI_CHECK_RESEARCH_LIVE !== 'false') {
  await call('/research/objectives/'+objective.id+'/run',{},owner,201);
  await call('/research/objectives/'+objective.id+'/run',{},owner,409);
  console.log('RUN real research on Instagram, Facebook and Threads; expanded keywords and individual source scoring.');
  let lastProgress='';
  done=await until('research',async()=>{
    const r=(await call('/research/objectives/'+objective.id,undefined,owner)).data;
    if(r.runProgress!==lastProgress){console.log('RESEARCH',r.runProgress);lastProgress=r.runProgress;}return r;
  },r=>!r.runRequested&&!r.leaseUntil&&r.lastRunAt,1200000);
  assert.ok(done.searchPlan?.expandedKeywords.length>=2);
  assert.match(done.runProgress,/9 pencarian selesai/);
  assert.ok((done.searchEvidence?.length ?? 0) <= 9);
  // Google may return no grounded posts, or Vertex may throttle some searches.
  // The objective must finish with an honest note instead of invented prospects.
  } else console.log('SKIP live source discovery (run scripts/check-research-live.cjs separately).');
  const found=(await call('/research/results?objective='+objective.id,undefined,owner)).data;
  console.log('RESEARCH RESULTS',JSON.stringify({count:found.total,notes:done?.lastError,platforms:found.items.map(r=>r.platform),queries:done?.searchEvidence?.length || 0}));
  for(const row of found.items){assert.ok(row.assessment);assert.ok(row.excerpt.includes(row.assessment.evidence));assert.ok(require('../backend/dist/research-sources').postUrl(row.url));}
  // Explicit fixture for Blast if the real public search has no indexed results.
  const target=found.items[0]||await db.researchResult.create({data:{objectiveId:objective.id,url:'https://www.instagram.com/p/POCfixture/',title:'Fixture: school football practice',excerpt:'Synthetic fixture: school football practice; not a real lead.',platform:'INSTAGRAM',kind:'POST'}});
  let templateText='Draft manual vendor untuk demonstrasi; belum dipublikasikan.';
  const draft=await fetch(base+'/research/results/'+target.id+'/template',{method:'POST',headers:{Origin:origin,Cookie:owner,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(60000)});
  const draftBody=await draft.json();
  if(draft.status===201){assert.ok(draftBody.template.length>20);templateText=draftBody.template;}
  else {assert.equal(draft.status,503,JSON.stringify(draftBody));assert.match(draftBody.message,/Vertex AI sedang sibuk|Vertex AI belum dapat/);console.log('PASS Blast reports Vertex capacity errors safely; using a vendor-authored draft for the completion control check.');}
  await call('/research/results/'+target.id,{status:'IN_PROGRESS',template:templateText,vendorFeedback:''},owner,201);
  await call('/research/results/'+target.id,{status:'DONE',template:templateText,vendorFeedback:''},owner,400);
  await call('/research/results/'+target.id,{status:'DONE',template:templateText,vendorFeedback:'POC check only, nothing published.'},owner,201);
  assert.equal((await call('/research/results?objective='+objective.id+'&status=DONE',undefined,owner)).data.total,1);
  assert.ok(events>0); await call('/auth/logout',{},owner,204);await call('/auth/me',undefined,owner,401);
  console.log('PASS research discussion and result access, Blast draft and completion feedback, socket updates and logout.');
})().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  sockets.forEach(s=>s.disconnect());
  const users=await db.user.findMany({where:{username:{in:usernames}},select:{vendorId:true}});
  await db.vendor.deleteMany({where:{id:{in:users.map(u=>u.vendorId)}}});await db.$disconnect();
});
