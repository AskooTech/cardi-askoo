import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'postman');
mkdirSync(resolve(output, 'callbacks'), { recursive: true });
const event = (listen, code) => ({ listen, script: { type: 'text/javascript', exec: code.trim().split('\n') } });
const check = 'pm.test("Request succeeded", () => pm.expect(pm.response.code).to.be.within(200, 299)); if (pm.response.code >= 300) pm.execution.setNextRequest(null);';
function request(name, method, path, body, after = check, before = '') {
  return { name, request: {
    method, header: [{ key: 'Origin', value: '{{origin}}' }, { key: 'Content-Type', value: 'application/json' }, { key: 'ngrok-skip-browser-warning', value: 'true' }],
    url: '{{base_url}}' + path,
    ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } } } : {}),
  }, event: [event('test', after), ...(before ? [event('prerequest', before)] : [])] };
}
const signature = `
const cardiCrypto = require('crypto-js');
const secret = pm.environment.get('simulation_secret');
if (!secret) throw new Error('Import and select Cardi.local.postman_environment.json first.');
const raw = pm.variables.replaceIn(pm.request.body.raw);
pm.request.body.update(raw);
pm.request.headers.upsert({key:'X-Hub-Signature-256', value:'sha256=' + cardiCrypto.HmacSHA256(raw, secret).toString(cardiCrypto.enc.Hex)});
`;
const prepare = `
pm.variables.set('event_id', pm.variables.replaceIn('{{$guid}}'));
pm.variables.set('timestamp_seconds', String(Math.floor(Date.now() / 1000)));
pm.variables.set('timestamp_ms', String(Date.now()));
`;
const wa = { object: 'whatsapp_business_account', entry: [{ id: '{{business_id}}', changes: [{ field: 'messages', value: {
  messaging_product: 'whatsapp', metadata: { display_phone_number: '{{business_phone}}', phone_number_id: '{{whatsapp_account_id}}' },
  contacts: [{ profile: { name: '{{customer_name}}' }, wa_id: '{{customer_phone}}' }],
  messages: [{ from: '{{customer_phone}}', id: 'wamid.{{event_id}}', timestamp: '{{timestamp_seconds}}', type: 'text', text: { body: 'Halo, kopi susu harganya berapa? Bisa kirim ke Jakarta?' } }],
} }] }] };
const ig = { object: 'instagram', entry: [{ id: '{{instagram_account_id}}', messaging: [{
  sender: { id: '{{instagram_customer_id}}' }, recipient: { id: '{{instagram_account_id}}' },
  timestamp: '{{timestamp_ms}}', message: { mid: 'ig.{{event_id}}', text: 'Halo kak, tokonya buka jam berapa? Ada americano?' },
}] }] };
const shopee = { event: 'simulation.shopee.message', shop_id: '{{shopee_account_id}}', message: {
  id: 'shop.{{event_id}}', buyer_id: '{{shopee_customer_id}}', timestamp: '{{timestamp_ms}}', text: 'Kak, ongkir Jakarta berapa untuk kopi susu?',
} };
// The timestamp must be numeric after Postman's variable substitution.
function numericTimestamp(item) { item.request.body.raw = item.request.body.raw.replace('"{{timestamp_ms}}"', '{{timestamp_ms}}'); return item; }
const saved = (prefix) => `${check}\nif (pm.response.code < 300) { pm.environment.set('callback_id', pm.response.json().callback.id); pm.environment.set('${prefix}_callback_id', pm.response.json().callback.id); pm.environment.set('poll_count', '0'); }`;
function poll(label) {
  return request(`Wait for Vertex reply · ${label}`, 'GET', '/simulation/callbacks/{{callback_id}}', null, `
${check}
const result = pm.response.json();
const count = Number(pm.environment.get('poll_count') || '0') + 1;
pm.environment.set('poll_count', String(count));
if (result.status === 'REPLIED') {
  pm.test('Vertex generated a reply', () => pm.expect(result.reply).to.be.a('string').and.not.empty);
  pm.environment.set('last_bot_reply', result.reply);
} else if (['PAUSED', 'SUPERSEDED'].includes(result.status)) {
  pm.environment.set('last_callback_status', result.status);
  console.log('Bot reply paused or superseded. Open Chat to review or return to bot mode.');
} else if (result.status === 'FAILED' || !['PENDING', 'PROCESSING', 'REPLIED'].includes(result.status) || count >= 60 || pm.response.code >= 300) {
  pm.test('Vertex reply available', () => { throw new Error(result.error || 'Reply timed out; inspect callback and Google credentials.'); });
  pm.execution.setNextRequest(null);
} else {
  pm.execution.setNextRequest(pm.info.requestId);
  setTimeout(() => {}, 2000);
}
`);
}
const callbackRequests = [
  request('WhatsApp · customer texts business phone', 'POST', '/simulation/webhooks/whatsapp', wa, saved('whatsapp'), prepare + signature + "\npm.environment.set('last_whatsapp_raw', raw);"),
  poll('WhatsApp'),
  numericTimestamp(request('Instagram · customer sends DM', 'POST', '/simulation/webhooks/instagram', ig, saved('instagram'), prepare + signature)),
  poll('Instagram'),
  numericTimestamp(request('Shopee · buyer sends chat (local contract)', 'POST', '/simulation/webhooks/shopee', shopee, saved('shopee'), prepare + signature)),
  poll('Shopee'),
  request('WhatsApp · replay same callback (deduplicated)', 'POST', '/simulation/webhooks/whatsapp', wa,
    `${check}\npm.test('Retry reused the existing callback', () => { pm.expect(pm.response.json().duplicate).to.eql(true); pm.expect(pm.response.json().callback.id).to.eql(pm.environment.get('whatsapp_callback_id')); });`,
    "const previous = pm.environment.get('last_whatsapp_raw'); if (!previous) throw new Error('Send the WhatsApp customer callback first.'); pm.request.body.update(previous);\n" + signature),
];
const attendance = structuredClone(wa);
attendance.entry[0].changes[0].value.messages[0].group_id = '{{group_external_id}}';
attendance.entry[0].changes[0].value.messages[0].text.body = 'Saya sudah tiba dan mulai kerja sekarang, izin absen masuk.';
const collection = {
  info: { name: 'Cardi · Local customer simulation', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', description:
    'Run npm run dev:simulation, import the generated local environment and run folders in order. Local onboarding simulates successful provider authorization. WhatsApp/Instagram bodies resemble text webhooks; Shopee is a Cardi-local contract. Every callback is HMAC signed with a simulation secret and scoped to the logged-in vendor. Vertex AI is real; replies are stored locally, never sent to a provider. Wait requests automatically poll in Collection Runner; with Send, repeat until REPLIED. This collection needs the Postman desktop app/agent.' },
  event: [event('prerequest', `
const token = pm.environment.get('session_token');
if (token && !['/auth/register', '/auth/login'].some(path => pm.request.url.toString().endsWith(path))) pm.request.headers.upsert({key:'Cookie', value:'cardi_session=' + token});
`)],
  item: [
    { name: '00 · Vendor session', item: [
      request('Register fake vendor (safe to repeat)', 'POST', '/auth/register', { username: '{{username}}', password: '{{password}}', vendorName: '{{business_name}}', description: 'Kedai kopi demo', address: 'Jakarta, Indonesia', email: 'demo@example.test' }, 'pm.test("Vendor registered or already exists", () => pm.expect(pm.response.code).to.be.oneOf([201,409]));'),
      request('Login vendor', 'POST', '/auth/login', { username: '{{username}}', password: '{{password}}' }, `${check}\nconst cookie = pm.response.headers.get('Set-Cookie') || ''; const match = cookie.match(/cardi_session=([a-f0-9]{64})/); if (!match) throw new Error('Login did not return a session cookie.'); pm.environment.set('session_token', match[1]);`),
      request('Current vendor', 'GET', '/auth/me'),
    ] },
    { name: '01 · Successful account integrations', item: ['whatsapp', 'instagram', 'shopee'].map((provider) => request(
      `${provider} · successful simulated authorization`, 'POST', `/simulation/integrations/${provider}`,
      { externalId: `{{${provider}_account_id}}`, businessName: '{{business_name}}', businessId: '{{business_id}}', phoneNumber: '{{business_phone}}', username: `kopi_cardi_${provider}_demo`, knowledge: '{{business_knowledge}}' },
      `${check}\nif (pm.response.code < 300) pm.environment.set('${provider}_connection_id', pm.response.json().connection.id);`,
    )) },
    { name: '02 · Customer message callbacks', item: callbackRequests },
    { name: '03 · WhatsApp attendance and invite enrollment', item: [
      request('Create simulated attendance group', 'POST', '/simulation/groups', { connectionId: '{{whatsapp_connection_id}}', name: 'Tim Kopi Cardi · Simulasi' }, `${check}\nconst group = pm.response.json(); if (pm.response.code < 300) { pm.environment.set('group_id', group.id); pm.environment.set('group_external_id', group.externalId); pm.environment.set('invite_token', group.inviteToken); pm.environment.set('invite_url', group.inviteUrl); }`),
      request('Preview invite (or open invite_url in browser)', 'GET', '/simulation/invites/{{invite_token}}'),
      request('Confirm name, phone and consent (same as invite form)', 'POST', '/simulation/invites/{{invite_token}}/join', { name: '{{customer_name}}', phone: '{{customer_phone}}', consent: true }),
      request('Enrolled person sends attendance text', 'POST', '/simulation/webhooks/whatsapp', attendance, saved('attendance'), prepare + signature),
      poll('Attendance'),
      request('Today attendance (simulated records require review)', 'GET', '/attendance/groups/{{group_id}}/today'),
    ] },
    { name: '04 · Inspect inbox and callback log', item: [
      request('Inbox · customers and Vertex replies', 'GET', '/inbox'),
      request('Callback log · payload, status, reply, errors', 'GET', '/simulation/callbacks'),
      request('Latest callback', 'GET', '/simulation/callbacks/{{callback_id}}'),
    ] },
  ],
};
writeFileSync(resolve(output, 'Cardi.simulation.postman_collection.json'), JSON.stringify(collection, null, 2) + '\n');
for (const [name, body] of Object.entries({ whatsapp: wa, instagram: ig, shopee, attendance })) {
  writeFileSync(resolve(output, `callbacks/${name}.json`), JSON.stringify(body, null, 2) + '\n');
}
const retry = { info: { name: 'Cardi · Retry a failed Vertex reply', schema: collection.info.schema, description: 'Optional: run after fixing Google credentials or configuration. Uses callback_id from the selected local environment. Only FAILED callbacks may be retried.' }, event: collection.event, item: [request('Retry failed callback', 'POST', '/simulation/callbacks/{{callback_id}}/retry', {}, check + "\npm.environment.set('poll_count','0');"), poll('Retry')] };
writeFileSync(resolve(output, 'Cardi.retry.postman_collection.json'), JSON.stringify(retry, null, 2) + '\n');
console.log('Postman collections and callback fixtures generated.');
