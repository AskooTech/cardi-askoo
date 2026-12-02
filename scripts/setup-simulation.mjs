import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backendPath = resolve(root, 'backend/.env');
const askooPath = resolve(root, process.env.ASKOO_ENV_FILE || '../botbio/.env.local');
const askoo = parseEnv(readFileSync(askooPath, 'utf8'));
const backend = existsSync(backendPath) ? parseEnv(readFileSync(backendPath, 'utf8')) : {};
const local = resolve(root, '.local/simulation.env');
mkdirSync(dirname(local), { recursive: true, mode: 0o700 });
const previous = existsSync(local) ? parseEnv(readFileSync(local, 'utf8')) : {};
const config = {
  username: previous.username || `sim_${randomBytes(5).toString('hex')}`,
  password: previous.password || randomBytes(24).toString('hex'),
  simulation_secret: previous.simulation_secret || randomBytes(32).toString('hex'),
  origin: process.env.CARDI_SIMULATION_ORIGIN || previous.origin || 'http://localhost:3000',
};
const origin = new URL(config.origin);
if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== config.origin) throw new Error('Use an HTTP(S) origin without a trailing slash.');
if (!askoo.GOOGLE_CLOUD_PROJECT || !askoo.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('Askoo must configure GOOGLE_CLOUD_PROJECT and GOOGLE_APPLICATION_CREDENTIALS.');
const sourceCredential = resolve(dirname(askooPath), askoo.GOOGLE_APPLICATION_CREDENTIALS);
const credential = resolve(root, '.local/askoo-google-credentials.json');
copyFileSync(sourceCredential, credential);
chmodSync(credential, 0o600);
const updates = {
  DATABASE_URL: backend.DATABASE_URL || 'postgresql://cardi:cardi@127.0.0.1:55432/cardi',
  PORT: backend.PORT || '3001',
  APP_ORIGIN: [...new Set([...(backend.APP_ORIGIN || '').split(',').filter(Boolean), config.origin, 'http://localhost:3000', 'http://127.0.0.1:3000'])].join(','),
  CARDI_SIMULATION_ENABLED: 'true', CARDI_SIMULATION_SECRET: config.simulation_secret,
  CARDI_SIMULATION_ORIGIN: config.origin,
  GOOGLE_CLOUD_PROJECT: askoo.GOOGLE_CLOUD_PROJECT,
  GOOGLE_CLOUD_LOCATION: askoo.GOOGLE_VERTEX_LOCATION || askoo.GOOGLE_CLOUD_LOCATION || 'global',
  GOOGLE_APPLICATION_CREDENTIALS: credential,
  VERTEX_SIMULATION_MODEL: backend.VERTEX_SIMULATION_MODEL || 'gemini-2.5-flash-lite',
};
let content = existsSync(backendPath) ? readFileSync(backendPath, 'utf8') : '';
for (const [key, value] of Object.entries(updates)) {
  const line = `${key}=${JSON.stringify(value)}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  content = pattern.test(content) ? content.replace(pattern, () => line) : content.trimEnd() + '\n' + line + '\n';
}
writeFileSync(backendPath, content, { mode: 0o600 }); chmodSync(backendPath, 0o600);
writeFileSync(local, Object.entries(config).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600 });
const values = {
  base_url: config.origin + '/api', origin: config.origin,
  username: config.username, password: config.password, simulation_secret: config.simulation_secret,
  session_token: '', business_name: 'Kopi Cardi Demo', business_id: `sim_business_${config.username}`,
  business_phone: '6280000000101', customer_phone: '6280000000202', customer_name: 'Dina Demo',
  whatsapp_account_id: `sim_wa_${config.username}`, instagram_account_id: `sim_ig_${config.username}`,
  instagram_customer_id: 'sim_ig_customer_dina', shopee_account_id: `sim_shop_${config.username}`, shopee_customer_id: 'sim_buyer_dina',
  business_knowledge: 'Kopi Cardi Demo adalah bisnis fiktif. Kopi susu Rp25000, americano Rp18000. Buka setiap hari 08:00–18:00 WIB. Pengiriman simulasi Jakarta Rp10000. Tidak menerima pembayaran nyata.',
  whatsapp_connection_id: '', instagram_connection_id: '', shopee_connection_id: '', callback_id: '', group_id: '', group_external_id: '', invite_token: '', invite_url: '',
};
mkdirSync(resolve(root, 'postman'), { recursive: true });
writeFileSync(resolve(root, 'postman/Cardi.local.postman_environment.json'), JSON.stringify({
  name: 'Cardi · Local simulation', _postman_variable_scope: 'environment',
  values: Object.entries(values).map(([key, value]) => ({ key, value, enabled: true, type: ['password', 'simulation_secret', 'session_token', 'invite_token'].includes(key) ? 'secret' : 'default' })),
}, null, 2) + '\n', { mode: 0o600 });
console.log('Simulation configured. Askoo Google credentials copied into ignored .local storage.');
console.log('Postman: import postman/Cardi.simulation.postman_collection.json and postman/Cardi.local.postman_environment.json');
console.log('Local credentials: .local/simulation.env (also filled in the Postman environment).');
console.log(`Application: ${config.origin}`);
