// Repeatable demo fixtures for an EXISTING vendor; incoming messages use signed HTTP webhooks.
const assert = require('node:assert/strict');
const { createHash, createHmac, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');

const fixtures = [
  { key: 'first-question', channel: 'WHATSAPP', sender: '6280000090101', name: 'Demo · Rina', text: 'Halo, apakah ada bola untuk latihan futsal sekolah?', stage: 'NEW_LEAD', status: 'BOT' },
  { key: 'instagram-club', channel: 'INSTAGRAM', sender: 'demo_klub_jakarta', name: 'Demo · Klub Jakarta', text: 'Kami klub futsal Jakarta. Ada katalog bola latihan untuk tim?', stage: 'CONTACTED', status: 'BOT' },
  { key: 'school-needs', channel: 'WHATSAPP', sender: '6280000090103', name: 'Demo · Pak Budi', text: 'Sekolah kami membutuhkan 10 bola sepak untuk kegiatan ekstrakurikuler. Budget Rp1.500.000.', stage: 'NEEDS_IDENTIFIED', status: 'BOT' },
  { key: 'shopee-proposal', channel: 'SHOPEE', sender: 'demo_tim_bandung', name: 'Demo · Tim Bandung', text: 'Bisa buatkan penawaran 8 bola futsal untuk tim kami di Bandung?', stage: 'PROPOSAL', status: 'HUMAN' },
  { key: 'price-discussion', channel: 'WHATSAPP', sender: '6280000090105', name: 'Demo · Sari', text: 'Saya ingin negosiasi pesanan 20 bola, boleh dibantu admin?', stage: 'NEGOTIATION', status: 'HUMAN' },
  { key: 'completed-sale', channel: 'SHOPEE', sender: 'demo_pelanggan_selesai', name: 'Demo · Andi', text: 'Terima kasih, barang sudah diterima. Percakapan ini boleh ditutup.', stage: 'WON', status: 'COMPLETED' },
  { key: 'not-continuing', channel: 'INSTAGRAM', sender: 'demo_tunda_pembelian', name: 'Demo · Maya', text: 'Terima kasih informasinya. Untuk sekarang kami belum jadi membeli.', stage: 'LOST', status: 'COMPLETED' },
  { key: 'invoice-purchase', channel: 'WHATSAPP', sender: '6280000090108', name: 'Demo · Supplier Bola', text: 'Saya supplier. INVOICE DEMO-BELI-001: pembelian toko Anda, 5 bola x Rp100000 = Rp500000. Ini tagihan supplier kepada toko Anda, belum dibayar.', stage: 'CONTACTED', status: 'HUMAN', invoice: 'OUTPUT' },
  { key: 'invoice-sales-photo', channel: 'WHATSAPP', sender: '6280000090109', name: 'Demo · SPG Dina', text: 'Saya SPG toko. Ini foto invoice penjualan toko kami kepada pelanggan: 3 bola sepak. Tolong catat sebagai pemasukan penjualan.', stage: 'WON', status: 'COMPLETED', invoice: 'INPUT', image: true },
];

function payloadFor(connection, fixture, image) {
  const id = `cardi_demo_v1_${fixture.key}`, now = Date.now(), profile = connection.simulationProfile;
  const payload = connection.channel === 'WHATSAPP' ? {
    object: 'whatsapp_business_account', entry: [{ id: profile.businessId, changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: connection.externalId, display_phone_number: profile.phoneNumber },
      contacts: [{ wa_id: fixture.sender, profile: { name: fixture.name } }],
      messages: [{ id, from: fixture.sender, timestamp: String(Math.floor(now / 1000)), type: 'text', text: { body: fixture.text }, ...(fixture.groupId ? { group_id: fixture.groupId } : {}) }],
    } }] }],
  } : connection.channel === 'INSTAGRAM' ? {
    object: 'instagram', entry: [{ id: connection.externalId, messaging: [{ sender: { id: fixture.sender }, recipient: { id: connection.externalId }, timestamp: now, message: { mid: id, text: fixture.text } }] }],
  } : { event: 'simulation.shopee.message', shop_id: connection.externalId, message: { id, buyer_id: fixture.sender, timestamp: now, text: fixture.text } };
  return { ...payload, simulation_contact_name: fixture.name, ...(image ? { simulation_image: { data: image.toString('base64'), mimeType: 'image/png' } } : {}) };
}

async function main() {
  Object.assign(process.env, { ...parseEnv(readFileSync(resolve(__dirname, '../backend/.env'), 'utf8')), ...process.env });
  const base = new URL(process.env.CARDI_POPULATE_BASE || 'http://127.0.0.1:3001');
  const database = new URL(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === 'production' || process.env.CARDI_SIMULATION_ENABLED !== 'true') throw new Error('Enable local simulation before populating demo data.');
  if (![base, database].every(url => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('Demo population requires a local API and local database.');
  if (!process.env.CARDI_SIMULATION_SECRET) throw new Error('Missing CARDI_SIMULATION_SECRET. Run npm run simulation:setup first.');
  const username = process.env.CARDI_POPULATE_USER || 'kenniskiu';
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  let tokenHash;
  const warnings = [];
  try {
    const user = await db.user.findUnique({ where: { username }, include: { vendor: true } });
    if (!user) throw new Error(`Existing user ${username} was not found. Register that account first; this script never resets passwords.`);
    const token = randomBytes(32).toString('hex');
    tokenHash = createHash('sha256').update(token).digest('hex');
    await db.session.create({ data: { tokenHash, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
    const origin = process.env.CARDI_POPULATE_ORIGIN || 'http://localhost:3000';
    async function call(path, body, signed = false, authenticated = true) {
      const raw = body === undefined ? undefined : JSON.stringify(body);
      const response = await fetch(new URL(path, base), { method: raw ? 'POST' : 'GET', signal: AbortSignal.timeout(60000),
        headers: { Origin: origin, 'Content-Type': 'application/json', ...(authenticated ? { Cookie: `cardi_session=${token}` } : {}),
          ...(signed ? { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', process.env.CARDI_SIMULATION_SECRET).update(raw).digest('hex') } : {}) }, body: raw });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}: ${result?.message || 'request failed'}`);
      return result;
    }
    // This also ensures the API is connected to the same database as the seed script.
    const me = await call('/auth/me');
    assert.equal(me.username, user.username);
    console.log(`Preparing labeled demo data for ${username} in ${user.vendor.name}. Existing data is preserved.`);
    const accounts = {};
    for (const channel of ['WHATSAPP', 'INSTAGRAM', 'SHOPEE']) {
      const externalId = `sim_poc_v1_${channel.toLowerCase()}_${user.vendorId}`;
      const existing = await db.connection.findFirst({ where: { externalId, channel, vendorId: user.vendorId, isSimulation: true } });
      accounts[channel] = existing || (await call(`/simulation/integrations/${channel.toLowerCase()}`, {
        externalId, businessName: 'Demo · Toko Bola Cardi', businessId: `sim_poc_v1_${user.vendorId}`, phoneNumber: '6280000090001', username: 'demo_toko_bola_cardi',
        knowledge: 'Akun POC toko bola. Bola sepak Rp150000/buah, bola futsal Rp180000/buah. Menjual kepada sekolah dan klub. Lokasi Jakarta, buka 09.00–17.00 WIB. Jangan mengarang stok, diskon, ongkir, atau mengklaim pembayaran terverifikasi. Teruskan negosiasi ke admin.',
      })).connection;
    }
    const sharp = require('sharp');
    const invoice = await sharp(Buffer.from('<svg width="850" height="390" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="sans-serif" font-size="26"><text x="30" y="50">DEMO - TOKO BOLA CARDI</text><text x="30" y="105">INVOICE PENJUALAN DEMO-JUAL-001</text><text x="30" y="165">Pelanggan: Tim Futsal Demo</text><text x="30" y="220">3 Bola sepak x Rp150000 = Rp450000</text><text x="30" y="280">TOTAL IDR 450000</text><text x="30" y="335">Penjualan toko kepada pelanggan</text></g></svg>')).png().toBuffer();
    async function waitFor(label, read, done) {
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        const row = await read();
        if (done(row)) return row;
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      throw new Error(`Timed out waiting for ${label}. Check backend/Vertex logs; rerunning preserves existing records.`);
    }
    async function deliver(connection, fixture) {
      const key = { connectionId: connection.id, externalId: `cardi_demo_v1_${fixture.key}` };
      const existing = await db.message.findUnique({ where: { connectionId_externalId: key }, include: { simulationCallback: true } });
      let result;
      if (existing) {
        result = { threadId: existing.threadId, callback: existing.simulationCallback };
        if (result.callback?.status === 'FAILED') warnings.push(`${fixture.key}: callback FAILED; rerun will preserve it. Use the callback retry control after Vertex is available.`);
      } else result = await call(`/simulation/webhooks/${connection.channel.toLowerCase()}`, payloadFor(connection, fixture, fixture.image ? invoice : null), true);
      if (!result.callback) throw new Error('Demo message exists without its callback. Inspect it before retrying.');
      const callback = await waitFor(fixture.key, () => db.simulationCallback.findUnique({ where: { id: result.callback.id } }), row => row && ['REPLIED', 'PAUSED', 'SUPERSEDED', 'FAILED'].includes(row.status));
      if (callback.status !== 'REPLIED' && !((fixture.groupId || fixture.status === 'HUMAN') && callback.status === 'PAUSED')) warnings.push(`${fixture.key}: callback ${callback.status}${callback.error ? ` (${callback.error})` : ''}`);
      // Preserve any manual edits when rerunning fixtures that are already present.
      if (!existing && fixture.stage) {
        let thread = await call(`/inbox/conversations/${result.threadId}`);
        await call(`/inbox/conversations/${thread.id}/stage`, { revision: thread.revision, pipelineStage: fixture.stage, manual: true });
        thread = await call(`/inbox/conversations/${thread.id}`);
        if (fixture.status !== thread.chatStatus) await call(`/inbox/conversations/${thread.id}/status`, { revision: thread.revision, chatStatus: fixture.status });
      }
      if (fixture.invoice) {
        const review = await waitFor('invoice ' + fixture.key, () => db.transactionReview.findUnique({ where: { messageId: callback.messageId } }), row => row && ['READY', 'IGNORED', 'FAILED'].includes(row.status));
        if (review.status !== 'READY' || review.direction !== fixture.invoice) warnings.push(`${fixture.key}: invoice ${review.status}/${review.direction}; needs review.`);
      }
      console.log(`${existing ? 'Preserved' : 'Created'} ${fixture.name}: ${callback.status}`);
    }
    for (const fixture of fixtures) await deliver(accounts[fixture.channel], fixture);

    const wa = accounts.WHATSAPP, groupName = 'Demo · Absensi Tim Cardi';
    let group = await db.whatsAppGroup.findFirst({ where: { connectionId: wa.id, name: groupName, createdInCardi: true } });
    group ||= await call('/simulation/groups', { connectionId: wa.id, name: groupName });
    const inviteToken = new URL(group.inviteUrl).pathname.split('/').at(-1);
    for (const [index, name] of ['Demo · Dina Tim', 'Demo · Budi Tim'].entries()) {
      const phone = `628000009020${index + 1}`;
      const member = await db.attendanceMember.findUnique({ where: { groupId_phone: { groupId: group.id, phone } } });
      if (!member) await call(`/simulation/invites/${inviteToken}/join`, { name, phone, consent: true }, false, false);
      await deliver(wa, { key: `attendance-${index}`, sender: phone, name, text: 'Saya hadir dan mulai bekerja hari ini.', groupId: group.externalId });
    }
    const title = 'Demo · Calon pelanggan bola sekolah dan klub';
    let objective = await db.researchObjective.findFirst({ where: { vendorId: user.vendorId, title } });
    if (!objective) {
      objective = await call('/research/objectives', { title });
      await call(`/research/objectives/${objective.id}`, { title, products: 'Bola sepak dan futsal untuk sekolah, klub, dan tim amatir.', keywords: ['bola futsal', 'perlengkapan latihan', 'ekstrakurikuler sepak bola'], goal: 'Temukan posting nyata dari klub dan sekolah yang berpotensi memerlukan bola latihan.', hashtags: ['futsal', 'sepakbola'], region: 'Indonesia', platforms: ['INSTAGRAM', 'FACEBOOK', 'THREADS'], intervalHours: 24, enabled: false });
    }
    console.log('Ready: 3 demo accounts, 9 customer threads, 2 invoice examples, 1 attendance group with 2 members, and a research objective.');
    console.log('Attendance remains REVIEW (no face verification). Research is configured but not run; use Mulai riset for real discovery. No fake research leads or Blast outcomes are inserted.');
    if (warnings.length) { console.error('Needs attention:\n- ' + warnings.join('\n- ')); process.exitCode = 1; }
  } finally {
    if (tokenHash) await db.session.deleteMany({ where: { tokenHash } });
    await db.$disconnect();
  }
}

module.exports = { fixtures, payloadFor };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
