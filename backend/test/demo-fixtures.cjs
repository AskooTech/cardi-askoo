const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixtures, payloadFor } = require('../../scripts/populate-simulation.cjs');
const { parseCallback } = require('../dist/simulation/payload');

test('demo fixtures cover each chat status, pipeline stage, channel and both invoice directions', () => {
  assert.equal(new Set(fixtures.map(f => f.key)).size, fixtures.length);
  assert.equal(new Set(fixtures.map(f => f.stage)).size, 7);
  assert.deepEqual([...new Set(fixtures.map(f => f.status))].sort(), ['BOT', 'COMPLETED', 'HUMAN']);
  assert.deepEqual([...new Set(fixtures.map(f => f.channel))].sort(), ['INSTAGRAM', 'SHOPEE', 'WHATSAPP']);
  assert.equal(fixtures.filter(f => f.invoice).length, 2);
  for (const fixture of fixtures) {
    const connection = { channel: fixture.channel, externalId: 'sim_fixture', simulationProfile: { businessId: 'sim_business', phoneNumber: '6280000090001' } };
    const payload = payloadFor(connection, fixture);
    const parsed = parseCallback(connection.channel, payload);
    assert.equal(parsed.body, fixture.text);
    assert.equal(parsed.contactName, fixture.name);
    assert.equal(parsed.sender, fixture.sender);
    assert.equal(parsed.externalId, 'cardi_demo_v1_' + fixture.key);
    assert.equal(parseCallback(connection.channel, payloadFor(connection, fixture)).externalId, parsed.externalId);
  }
});
