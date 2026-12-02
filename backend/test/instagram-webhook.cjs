const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { InstagramWebhookController } = require('../dist/instagram-webhook.controller.js');

test('requires a valid signature and stores only inbound DMs for the linked account', async () => {
  process.env.INSTAGRAM_APP_SECRET = 'test-signing-secret';
  const saved = [];
  const controller = new InstagramWebhookController({
    connection: {
      findUnique: async ({ where }) => where.channel_externalId.externalId === '12345' ? { id: 'connection' } : null,
    },
    message: { createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      saved.push(data);
    } },
  });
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
  assert.deepEqual(saved, [{
    connectionId: 'connection', externalId: 'message', senderId: 'sender', conversationId: 'sender',
    sentAt: new Date(dm.timestamp), body: 'Hello',
  }]);
});
