const assert = require('node:assert/strict');
const { test } = require('node:test');
const { redact, sweep } = require('../../scripts/redact-archived-media.cjs');

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAj0AAAAASUVORK5CYII=';

test('archive redaction drops the duplicated image and keeps every other field', () => {
  const payload = { object: 'whatsapp_business_account', entry: [{ id: 'sim_business' }], simulation_image: { data: png, mimeType: 'image/png' } };
  const result = redact(payload, png, 'image/png');
  assert.equal(result.simulation_image, undefined);
  assert.deepEqual(result.entry, payload.entry, 'the provider envelope is preserved');
  assert.equal(result.object, 'whatsapp_business_account');
  assert.deepEqual(result.simulation_image_omitted, { mimeType: 'image/png', bytes: Buffer.from(png, 'base64').length, storedOn: 'message.attachmentData' });
  // Rerunning finds nothing left to redact.
  assert.equal(redact(result, png, 'image/png'), null);
});

test('redaction ignores payloads that carry no image', () => {
  assert.equal(redact({ object: 'instagram' }, png, 'image/png'), null);
  assert.equal(redact(null, png, 'image/png'), null);
  assert.equal(redact('not an object', png, 'image/png'), null);
  assert.equal(redact([{ simulation_image: {} }], png, 'image/png'), null);
});

test('a row is never redacted while its message row no longer holds the media', async () => {
  const rows = [
    { id: 'r1', payload: { object: 'whatsapp_business_account', simulation_image: { data: png, mimeType: 'image/png' } }, messageId: 'kept' },
    { id: 'r2', payload: { object: 'whatsapp_business_account', simulation_image: { data: png, mimeType: 'image/png' } }, messageId: 'lost' },
    { id: 'r3', payload: { object: 'instagram' }, messageId: 'kept' },
  ];
  const messages = { kept: { attachmentData: png, attachmentMimeType: 'image/png' }, lost: { attachmentData: null, attachmentMimeType: null } };
  const written = [];
  const run = (writeEnabled) => sweep('SimulationCallback',
    (cursor) => Promise.resolve(rows.filter((row) => row.id > cursor).slice(0, 2)),
    (row) => Promise.resolve(messages[row.messageId]),
    (id, payload) => { written.push({ id, payload }); return Promise.resolve(); },
    writeEnabled,
  );

  const preview = await run(false);
  assert.equal(preview.scanned, 3, 'batching walks every row exactly once');
  assert.equal(preview.redacted, 1, 'the dry run still reports what it would change');
  assert.equal(preview.skipped, 1, 'the row whose image is the last copy is left alone');
  assert.ok(preview.freed > 0);
  assert.deepEqual(written, [], 'a dry run must write nothing');

  const applied = await run(true);
  assert.deepEqual(applied, preview, 'applying changes nothing about what was counted');
  assert.deepEqual(written.map((row) => row.id), ['r1'], 'only the safe row is rewritten');
  assert.equal(written[0].payload.simulation_image, undefined);
  assert.equal(written[0].payload.object, 'whatsapp_business_account');
});
