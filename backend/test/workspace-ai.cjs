const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WorkspaceAi } = require('../dist/workspace-ai');

test('Vertex errors become actionable 503 responses without leaking SDK request details', async () => {
  process.env.GOOGLE_CLOUD_PROJECT = 'test-project';
  process.env.VERTEX_WORKSPACE_MODEL = 'test-model';
  const ai = new WorkspaceAi();
  for (const status of [429, 403]) {
    ai.auth = { getClient: async () => ({ request: async () => { throw { response: { status }, config: { authorization: 'private-test-token' } }; } }) };
    await assert.rejects(ai.generate('test', {}), error => {
      assert.equal(error.getStatus(), 503);
      assert.ok(!JSON.stringify(error).includes('private-test-token'));
      if (status === 429) assert.match(error.message, /sedang sibuk/);
      return true;
    });
  }
});
