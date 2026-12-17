const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { InstagramWebhookController } = require('../dist/instagram-webhook.controller.js');

test('requires a valid signature and stores only inbound DMs for the linked account', async () => {
  process.env.INSTAGRAM_APP_SECRET = 'test-signing-secret';
  const saved = [];
  const seen = new Set();
  let recorded = 0;
  const db = {
    connection: {
      findUnique: async ({ where }) => where.id ? { channel: 'INSTAGRAM' } : where.channel_externalId.externalId === '12345' ? { id: 'connection' } : null,
    },
    message: { createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      if (seen.has(data.externalId)) return { count: 0 };
      seen.add(data.externalId);
      saved.push(data);
      return { count: 1 };
    }, findUniqueOrThrow: async () => ({ id: 'stored-message', ...saved.at(-1) }), update: async () => {} },
    conversation: { upsert: async ({ create }) => { recorded++; return { id: 'thread', ...create }; } },
  };
  db.$transaction = async (action) => action(db);
  const controller = new InstagramWebhookController(db);
  const dm = {
    sender: { id: 'sender' }, recipient: { id: '12345' }, timestamp: 1_700_000_000_000,
    message: { mid: 'message', text: 'Hello' },
  };
  const payload = { object: 'instagram', entry: [
    { id: '12345', messaging: [
      dm,
      { ...dm, message: { mid: 'echo', is_echo: true } },
      { ...dm, recipient: { id: 'other-account' } },
    ] },
    { id: '23456', messaging: [dm] },
  ] };
  const request = { rawBody: Buffer.from(JSON.stringify(payload)) };
  await assert.rejects(controller.receive(request, 'invalid', payload), { status: 403 });
  const signature = 'sha256=' + createHmac('sha256', process.env.INSTAGRAM_APP_SECRET).update(request.rawBody).digest('hex');
  await controller.receive(request, signature, payload);
  await controller.receive(request, signature, payload);
  assert.equal(recorded, 1, 'a retry must not change the conversation');
  assert.deepEqual(saved, [{
    connectionId: 'connection', externalId: 'message', senderId: 'sender', conversationId: 'sender',
    sentAt: new Date(dm.timestamp), body: 'Hello',
  }]);
});
