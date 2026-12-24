const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const cookieParser = require('cookie-parser');
const { ConversationController } = require('../dist/conversation.controller');
const { DbService } = require('../dist/db.service');
const { VendorGuard, hashToken } = require('../dist/session');

// Message media is served from its own route, scoped to the owning vendor and thread.
test('thread detail omits media bytes and the attachment route stays vendor and thread scoped', { timeout: 15000 }, async (t) => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAj0AAAAASUVORK5CYII=';
  const tokens = ['a'.repeat(64), 'b'.repeat(64)];
  const sessions = new Map(tokens.map((token, i) => [hashToken(token), { user: { vendorId: `vendor${i}`, username: `user${i}` } }]));
  const threads = [
    { id: 'thread0', vendorId: 'vendor0', externalId: '6280000000202', isGroup: false, revision: 0, connection: { channel: 'WHATSAPP', externalId: 'sim_WHATSAPP', isSimulation: true } },
    { id: 'thread1', vendorId: 'vendor1', externalId: '6280000000303', isGroup: false, revision: 0, connection: { channel: 'WHATSAPP', externalId: 'sim_WHATSAPP_other', isSimulation: true } },
  ];
  const rows = [
    { id: 'm0', threadId: 'thread0', body: 'nota belanja', sentAt: new Date(), direction: 'INBOUND', authorType: 'CUSTOMER', authorName: null, senderId: '6280000000202', attachmentData: png, attachmentMimeType: 'image/png' },
    { id: 'm1', threadId: 'thread0', body: 'tanpa lampiran', sentAt: new Date(), direction: 'INBOUND', authorType: 'CUSTOMER', authorName: null, senderId: '6280000000202', attachmentData: null, attachmentMimeType: null },
    { id: 'm2', threadId: 'thread1', body: 'vendor lain', sentAt: new Date(), direction: 'INBOUND', authorType: 'CUSTOMER', authorName: null, senderId: '6280000000303', attachmentData: png, attachmentMimeType: 'image/png' },
  ];
  // Prisma returns only the selected columns; the double must do the same or it hides a leak.
  const project = (row, select) => row && Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key]]));
  const db = {
    session: { findUnique: async ({ where }) => sessions.get(where.tokenHash) },
    conversation: { findFirst: async ({ where }) => threads.find((thread) => thread.id === where.id && thread.vendorId === where.connection.vendorId) },
    message: {
      findFirst: async ({ where, select }) => project(rows.find((row) => row.id === where.id && row.threadId === where.threadId), select) ?? null,
      findMany: async ({ where, select }) => rows.filter((row) => row.threadId === where.threadId).map((row) => project(row, select)),
    },
  };
  class TestModule {}
  Module({ controllers: [ConversationController], providers: [VendorGuard, { provide: DbService, useValue: db }] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  app.use(cookieParser());
  await app.listen(0, '127.0.0.1');
  t.after(async () => { app.getHttpServer().closeAllConnections(); await app.close(); });
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const get = (path, token) => fetch(base + path, { headers: token ? { Cookie: `cardi_session=${token}` } : {} });

  const detail = await get('/inbox/conversations/thread0', tokens[0]);
  assert.equal(detail.status, 200);
  const body = await detail.json();
  assert.equal(body.messages.length, 2);
  for (const message of body.messages) assert.equal('attachmentData' in message, false, 'thread detail must not ship base64 media');
  assert.equal(body.messages.find((message) => message.id === 'm0').attachmentMimeType, 'image/png');

  const media = await get('/inbox/conversations/thread0/messages/m0/attachment', tokens[0]);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('x-content-type-options'), 'nosniff');
  assert.match(media.headers.get('cache-control'), /private.*immutable/);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), Buffer.from(png, 'base64'));

  assert.equal((await get('/inbox/conversations/thread0/messages/m0/attachment')).status, 401, 'media needs a session');
  assert.equal((await get('/inbox/conversations/thread0/messages/m0/attachment', tokens[1])).status, 404, 'another vendor must not read this thread');
  assert.equal((await get('/inbox/conversations/thread1/messages/m2/attachment', tokens[0])).status, 404, 'a vendor must not read another vendor thread');
  assert.equal((await get('/inbox/conversations/thread0/messages/m2/attachment', tokens[0])).status, 404, 'a message of another thread must not leak through an owned thread');
  assert.equal((await get('/inbox/conversations/thread0/messages/m1/attachment', tokens[0])).status, 404, 'a message without media has nothing to serve');
});
