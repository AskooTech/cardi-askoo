const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { parseCallback } = require('../backend/dist/simulation/payload');
const { SimulationGuard } = require('../backend/dist/simulation/simulation.controller');
const { verifyMetaSignature } = require('../backend/dist/meta-webhook');
const templates = name => JSON.parse(readFileSync(`postman/callbacks/${name}.json`, 'utf8')
  .replaceAll('{{timestamp_seconds}}', String(Math.floor(Date.now()/1000)))
  .replaceAll('"{{timestamp_ms}}"', String(Date.now()))
  .replaceAll('{{customer_phone}}', '6280000000202'));
for (const name of ['whatsapp', 'instagram', 'shopee']) {
  const payload = templates(name);
  assert.ok(parseCallback(name.toUpperCase(), payload).body);
  assert.throws(() => parseCallback(name.toUpperCase(), {}));
}
const bad = templates('whatsapp');
bad.entry[0].changes[0].value.messages[0].timestamp = '0';
assert.throws(() => parseCallback('WHATSAPP', bad));
const echo = templates('instagram');
echo.entry[0].messaging[0].message.is_echo = true;
assert.throws(() => parseCallback('INSTAGRAM', echo));
const raw = Buffer.from('{"message":"hello"}'), secret='local-check';
const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
verifyMetaSignature(raw, signature, secret);
assert.throws(() => verifyMetaSignature(Buffer.from('{}'), signature, secret));
assert.throws(() => verifyMetaSignature(raw, undefined, secret));
process.env.CARDI_SIMULATION_ENABLED='true';process.env.NODE_ENV='production';
assert.throws(() => new SimulationGuard().canActivate());
process.env.NODE_ENV='development';assert.equal(new SimulationGuard().canActivate(),true);
process.env.CARDI_SIMULATION_ENABLED='false';assert.throws(() => new SimulationGuard().canActivate());
const collection=JSON.parse(readFileSync('postman/Cardi.simulation.postman_collection.json','utf8'));
assert.equal(collection.item.length,5);
for (const event of collection.event) new Function(event.script.exec.join("\n"));
for (const folder of collection.item) for (const item of folder.item) for (const event of item.event) new Function(event.script.exec.join('\n'));
console.log('Passed: channel payload validation, rejected echoes, signature tampering, production/disabled guards and Postman script syntax.');
