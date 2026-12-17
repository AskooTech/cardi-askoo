// Exercise the population command twice against a disposable vendor, including real Vertex calls.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
Object.assign(process.env, { ...parseEnv(readFileSync('backend/.env', 'utf8')), ...process.env });
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const username = 'populate_check_' + randomBytes(4).toString('hex');
const base = process.env.CARDI_POPULATE_BASE || 'http://127.0.0.1:3001';
let vendorId;
async function populate() {
  const child = spawn(process.execPath, ['scripts/populate-simulation.cjs'], { env: { ...process.env, CARDI_POPULATE_USER: username }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; process.stdout.write(chunk); });
  child.stderr.on('data', chunk => { output += chunk; process.stderr.write(chunk); });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  assert.ok(code === 0 || (code === 1 && /Needs attention:/.test(output)), 'population failed before recording an explicit AI warning');
}
async function counts() {
  return Promise.all([
    db.connection.count({ where: { vendorId } }),
    db.message.count({ where: { connection: { vendorId } } }),
    db.conversation.count({ where: { connection: { vendorId } } }),
    db.whatsAppGroup.count({ where: { connection: { vendorId } } }),
    db.session.count({ where: { user: { vendorId } } }),
  ]);
}
(async () => {
  const response = await fetch(base + '/auth/register', { method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: randomBytes(24).toString('hex'), vendorName: 'Populate test vendor', description: 'Disposable fixture test', address: 'Jakarta', email: 'demo@example.test' }) });
  assert.equal(response.status, 201);
  const user = await db.user.findUniqueOrThrow({ where: { username } });
  vendorId = user.vendorId;
  await populate();
  const before = await counts();
  assert.equal(before[0], 3); assert.equal(before[2], 10); assert.equal(before[3], 1); assert.equal(before[4], 1);
  const thread = await db.conversation.findFirstOrThrow({ where: { connection: { vendorId }, contactName: 'Demo · Rina' } });
  await db.conversation.update({ where: { id: thread.id }, data: { pipelineStage: 'WON', chatStatus: 'HUMAN', pipelineManual: true } });
  await populate();
  assert.deepEqual(await counts(), before, 'reruns must not duplicate data or leave temporary sessions');
  const preserved = await db.conversation.findUniqueOrThrow({ where: { id: thread.id } });
  assert.equal(preserved.pipelineStage, 'WON'); assert.equal(preserved.chatStatus, 'HUMAN');
  assert.equal(await db.researchResult.count({ where: { objective: { vendorId } } }), 0, 'do not manufacture research leads');
  const invoiceReviews = await db.transactionReview.findMany({
    where: { message: { externalId: { in: ['cardi_demo_v1_invoice-purchase', 'cardi_demo_v1_invoice-sales-photo'] }, connection: { vendorId } } },
    include: { message: { select: { externalId: true } } },
  });
  assert.equal(invoiceReviews.length, 2);
  for (const row of invoiceReviews) {
    const expected = row.message.externalId.endsWith('invoice-purchase') ? 'OUTPUT' : 'INPUT';
    assert.ok(row.status === 'READY' ? row.direction === expected : row.status === 'FAILED' && /429|Vertex/i.test(row.reason || ''), 'Invoice must be correctly classified or visibly retryable after a Vertex error.');
  }
  console.log('PASS webhook population, rerun idempotence, preserved manual edits, attendance membership, expected invoice directions when AI is available, and session cleanup.');
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (vendorId) await db.vendor.delete({ where: { id: vendorId } });
  await db.$disconnect();
});
