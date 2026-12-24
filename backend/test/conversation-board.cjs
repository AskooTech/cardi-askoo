const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const cookieParser = require('cookie-parser');
const { ConversationController } = require('../dist/conversation.controller');
const { DbService } = require('../dist/db.service');
const { VendorGuard, hashToken } = require('../dist/session');

const order = ['NEW_LEAD', 'CONTACTED', 'NEEDS_IDENTIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'];

// The pipeline board is one request for seven columns; /board must stay a route, not a conversation id.
test('board returns every pipeline column in one vendor-scoped request and validates per-column offsets', { timeout: 15000 }, async (t) => {
  const tokens = ['a'.repeat(64), 'b'.repeat(64)];
  const sessions = new Map(tokens.map((token, i) => [hashToken(token), { user: { vendorId: `vendor${i}`, username: `user${i}` } }]));
  const rows = [];
  // 60 PROPOSAL threads prove the second page; one group and one other vendor prove the filters.
  for (let i = 0; i < 60; i++) rows.push({ id: `p${i}`, vendorId: 'vendor0', pipelineStage: 'PROPOSAL', isGroup: false, externalId: `628000000${i}`, lastMessageAt: new Date(2026, 0, 1, 0, i), connection: { channel: 'WHATSAPP', externalId: 'sim', isSimulation: true } });
  rows.push({ id: 'won0', vendorId: 'vendor0', pipelineStage: 'WON', isGroup: false, externalId: '628111', lastMessageAt: new Date(), connection: { channel: 'WHATSAPP', externalId: 'sim', isSimulation: true } });
  rows.push({ id: 'group0', vendorId: 'vendor0', pipelineStage: 'NEW_LEAD', isGroup: true, externalId: '628222', lastMessageAt: new Date(), connection: { channel: 'WHATSAPP', externalId: 'sim', isSimulation: true } });
  rows.push({ id: 'other0', vendorId: 'vendor1', pipelineStage: 'NEW_LEAD', isGroup: false, externalId: '628333', lastMessageAt: new Date(), connection: { channel: 'WHATSAPP', externalId: 'sim2', isSimulation: true } });
  const match = (row, where) => row.vendorId === where.connection.vendorId && row.isGroup === where.isGroup
    && (where.connection.channel === undefined || row.connection.channel === where.connection.channel)
    && (where.pipelineStage === undefined || row.pipelineStage === where.pipelineStage);
  const db = {
    session: { findUnique: async ({ where }) => sessions.get(where.tokenHash) },
    conversation: {
      findFirst: async () => null,
      findMany: async ({ where, take, skip }) => rows.filter((row) => match(row, where))
        .sort((a, b) => b.lastMessageAt - a.lastMessageAt || b.id.localeCompare(a.id)).slice(skip ?? 0, (skip ?? 0) + take),
      groupBy: async ({ where }) => order.map((stage) => ({ pipelineStage: stage, _count: rows.filter((row) => match(row, where) && row.pipelineStage === stage).length })).filter((row) => row._count),
    },
    $transaction: async (operations) => Promise.all(operations),
  };
  class TestModule {}
  Module({ controllers: [ConversationController], providers: [VendorGuard, { provide: DbService, useValue: db }] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  app.use(cookieParser());
  await app.listen(0, '127.0.0.1');
  t.after(async () => { app.getHttpServer().closeAllConnections(); await app.close(); });
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const get = (path, token = tokens[0]) => fetch(base + path, { headers: token ? { Cookie: `cardi_session=${token}` } : {} });

  const response = await get('/inbox/conversations/board');
  assert.equal(response.status, 200, 'board must be its own route, not matched as a conversation id');
  const { stages } = await response.json();
  assert.deepEqual(Object.keys(stages), order, 'every column is present even when empty');
  assert.equal(stages.PROPOSAL.total, 60);
  assert.equal(stages.PROPOSAL.items.length, 50, 'a column returns at most one page');
  assert.equal(stages.PROPOSAL.skip, 0);
  assert.equal(stages.WON.total, 1);
  assert.deepEqual(stages.LOST, { items: [], total: 0, skip: 0 }, 'an empty column still reports a zero total');
  assert.equal(stages.NEW_LEAD.total, 0, 'attendance groups stay out of the sales pipeline');

  const paged = await (await get('/inbox/conversations/board?skip=' + encodeURIComponent('PROPOSAL:50'))).json();
  assert.equal(paged.stages.PROPOSAL.items.length, 10, 'the offset applies to that column');
  assert.equal(paged.stages.PROPOSAL.skip, 50);
  assert.equal(paged.stages.WON.items.length, 1, 'other columns keep their own offset');
  const firstPage = new Set(stages.PROPOSAL.items.map((item) => item.id));
  assert.ok(paged.stages.PROPOSAL.items.every((item) => !firstPage.has(item.id)), 'the second page must not repeat the first');

  const other = await (await get('/inbox/conversations/board', tokens[1])).json();
  assert.equal(other.stages.NEW_LEAD.total, 1, 'each vendor sees only its own board');
  assert.equal(other.stages.PROPOSAL.total, 0);

  assert.equal((await get('/inbox/conversations/board', null)).status, 401);
  for (const bad of ['NOPE:0', 'PROPOSAL:-1', 'PROPOSAL:abc', 'PROPOSAL', 'PROPOSAL:1.5']) {
    assert.equal((await get('/inbox/conversations/board?skip=' + encodeURIComponent(bad))).status, 400, `rejects skip=${bad}`);
  }
});
