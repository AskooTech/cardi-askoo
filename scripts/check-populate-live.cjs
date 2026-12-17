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
  const child = spawn(process.execPath, ['scripts/populate-simulation.cjs'], { env: { ...process.env, CARDI_POPULATE_USER: username }, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  assert.equal(code, 0, 'population must finish without hidden AI errors');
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
  assert.equal(await db.transactionReview.count({ where: { message: { connection: { vendorId } }, status: 'READY' } }), 2);
  console.log('PASS population through webhooks, real Vertex replies/invoices, rerun idempotence, preserved manual edits, attendance membership and session cleanup.');
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (vendorId) await db.vendor.delete({ where: { id: vendorId } });
  await db.$disconnect();
});
