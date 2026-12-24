// One-off cleanup for rows written before media stopped being archived twice.
//
// A simulation image used to be stored three times: on the message row, inside
// SimulationCallback.payload, and inside WhatsAppCallback.callback. New webhooks keep
// only the message copy. This rewrites the archives of existing rows to match.
//
// A row is only rewritten when its message row still holds the bytes, so the cleanup
// can never be the step that loses an image. Reruns are safe: a redacted row no longer
// carries simulation_image and is skipped.
//
//   node scripts/redact-archived-media.cjs            # report what would change
//   node scripts/redact-archived-media.cjs --apply    # rewrite the archives
const apply = process.argv.includes('--apply');
const batchSize = 20;
let db;

function redact(payload, attachmentData, attachmentMimeType) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !payload.simulation_image) return null;
  const { simulation_image: _omitted, ...rest } = payload;
  return { ...rest, simulation_image_omitted: {
    mimeType: attachmentMimeType, bytes: Buffer.byteLength(attachmentData, 'base64'), storedOn: 'message.attachmentData',
  } };
}

// Payloads can be megabytes each, so walk them in small batches keyed by id instead of loading all.
// writeEnabled is a parameter, not module state, so a dry run is the default everywhere.
async function sweep(label, findBatch, messageFor, rewrite, writeEnabled = false) {
  let cursor = '', scanned = 0, redacted = 0, skipped = 0, freed = 0;
  for (;;) {
    const batch = await findBatch(cursor);
    if (!batch.length) break;
    cursor = batch[batch.length - 1].id;
    for (const row of batch) {
      scanned++;
      const payload = row.payload ?? row.callback;
      if (!payload || typeof payload !== 'object' || !payload.simulation_image) continue;
      const message = await messageFor(row);
      if (!message?.attachmentData) {
        skipped++;
        console.warn(`  ! ${label} ${row.id}: message row no longer holds the media; archive left untouched.`);
        continue;
      }
      const next = redact(payload, message.attachmentData, message.attachmentMimeType);
      if (!next) continue;
      freed += Buffer.byteLength(String(payload.simulation_image.data ?? ''), 'utf8');
      if (writeEnabled) await rewrite(row.id, next);
      redacted++;
    }
  }
  return { label, scanned, redacted, skipped, freed };
}

async function main() {
  const { readFileSync } = require('node:fs');
  const { parseEnv } = require('node:util');
  Object.assign(process.env, { ...parseEnv(readFileSync('backend/.env', 'utf8')), ...process.env });
  const { PrismaClient } = require('@prisma/client');
  db = new PrismaClient();
  const host = (process.env.DATABASE_URL || '').replace(/\/\/[^@]*@/, '//');
  console.log(`${apply ? 'Rewriting' : 'Inspecting'} archived media on ${host || 'the configured database'}.`);
  const results = [];
  results.push(await sweep('SimulationCallback',
    (cursor) => db.simulationCallback.findMany({
      where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: 'asc' }, take: batchSize,
      select: { id: true, payload: true, messageId: true },
    }),
    (row) => db.message.findUnique({ where: { id: row.messageId }, select: { attachmentData: true, attachmentMimeType: true } }),
    (id, payload) => db.simulationCallback.update({ where: { id }, data: { payload } }), apply,
  ));
  results.push(await sweep('WhatsAppCallback',
    (cursor) => db.whatsAppCallback.findMany({
      where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: 'asc' }, take: batchSize,
      select: { id: true, callback: true, connectionId: true, externalId: true },
    }),
    // WhatsAppCallback has no message relation; its unique pair maps onto the message.
    (row) => db.message.findUnique({
      where: { connectionId_externalId: { connectionId: row.connectionId, externalId: row.externalId } },
      select: { attachmentData: true, attachmentMimeType: true },
    }),
    (id, callback) => db.whatsAppCallback.update({ where: { id }, data: { callback } }), apply,
  ));
  let total = 0;
  for (const result of results) {
    total += result.redacted;
    console.log(`${result.label}: scanned ${result.scanned}, ${apply ? 'redacted' : 'would redact'} ${result.redacted}, skipped ${result.skipped}, ~${(result.freed / 1048576).toFixed(2)} MB of duplicated base64.`);
  }
  if (!apply && total) console.log('\nNothing was written. Rerun with --apply to rewrite these archives.');
  if (results.some((result) => result.skipped)) {
    console.log('\nSkipped rows kept their archived image because it is the only copy left. Review them before deleting anything.');
  }
}

module.exports = { redact, sweep };

if (require.main === module) {
  main()
    .catch((error) => { console.error(error); process.exitCode = 1; })
    .finally(() => db?.$disconnect());
}
