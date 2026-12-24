const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHmac } = require('node:crypto');
const { once } = require('node:events');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const cookieParser = require('cookie-parser');
const { io } = require('socket.io-client');
const { SimulationController, SimulationGuard } = require('../dist/simulation/simulation.controller');
const { DbService } = require('../dist/db.service');
const { VendorGuard, hashToken } = require('../dist/session');
const { Realtime, RealtimeInterceptor } = require('../dist/realtime');

// Real HTTP/signature/socket transport with an in-memory persistence double; no provider calls.
test('UI dispatches signed webhooks; persists media, deduplicates, and isolates realtime by session/vendor', { timeout: 20000 }, async (t) => {
  process.env.CARDI_SIMULATION_ENABLED = 'true';
  process.env.NODE_ENV = 'test';
  process.env.CARDI_SIMULATION_SECRET = 'test-only-signing-key';
  const origin = 'http://localhost:3000';
  const tokens = ['a'.repeat(64), 'b'.repeat(64)];
  const sessions = new Map(tokens.map((token, i) => [hashToken(token), { tokenHash: hashToken(token), user: { vendorId: `vendor${i}`, username: `user${i}` } }]));
  const connections = ['WHATSAPP', 'INSTAGRAM', 'SHOPEE'].map((channel) => ({ id: channel, vendorId: 'vendor0', channel, externalId: `sim_${channel}`, isSimulation: true, simulationProfile: { businessId: 'sim_business', phoneNumber: '6280000000001' } }));
  const messages = [], callbacks = [], waCallbacks = [];
  const db = {
    session: {
      findUnique: async ({ where }) => sessions.get(where.tokenHash),
      findMany: async ({ where }) => where.tokenHash.in.map((hash) => sessions.get(hash)).filter(Boolean),
    },
    connection: {
      findFirst: async ({ where }) => connections.find((c) => Object.entries(where).every(([k,v]) => c[k] === v)),
      findUnique: async ({ where }) => connections.find((c) => c.id === where.id),
    },
    message: {
      findUnique: async ({ where }) => messages.find((m) => m.connectionId === where.connectionId_externalId.connectionId && m.externalId === where.connectionId_externalId.externalId),
      create: async ({ data }) => {
        const message = { ...data, id: `m${messages.length}`, attachmentData: data.attachmentData ?? null, attachmentMimeType: data.attachmentMimeType ?? null };
        message.simulationCallback = { id: `c${callbacks.length}`, messageId: message.id, status: 'PENDING', payload: data.simulationCallback.create.payload };
        callbacks.push(message.simulationCallback); messages.push(message); return message;
      },
      update: async ({ where, data }) => Object.assign(messages.find((m) => m.id === where.id), data),
    },
    conversation: {
      upsert: async ({ create }) => ({ ...create, id: 'thread', chatStatus: 'BOT' }),
      update: async ({ data }) => ({ id: 'thread', chatStatus: 'BOT', ...data }),
    },
    transactionReview: { upsert: async ({ create }) => create },
    whatsAppCallback: { create: async ({ data }) => waCallbacks.push(data) },
    $transaction: async (fn) => fn(db),
  };
  class TestModule {}
  Module({ controllers: [SimulationController], providers: [SimulationGuard, VendorGuard, Realtime, { provide: DbService, useValue: db }] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false, rawBody: true });
  app.useBodyParser('json', { limit: '3mb' });
  app.use(cookieParser());
  const realtime = app.get(Realtime);
  app.useGlobalInterceptors(new RealtimeInterceptor(realtime));
  realtime.attach(app.getHttpServer(), new Set([origin]));
  await app.listen(0, '127.0.0.1');
  process.env.PORT = String(app.getHttpServer().address().port);
  const base = `http://127.0.0.1:${process.env.PORT}`;
  const sockets = [];
  t.after(() => sockets.forEach((socket) => socket.disconnect()));
  let socketBase = base;
  if (process.env.CARDI_TEST_NEXT_PROXY === 'true') {
    const { spawn } = require('node:child_process');
    const { createServer } = require('node:net');
    const reservation = createServer(); await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
    const port = reservation.address().port; await new Promise((resolve) => reservation.close(resolve));
    const fs = require('node:fs'), path = require('node:path');
    const directory = fs.mkdtempSync('/tmp/cardi-socket-proxy-');
    fs.mkdirSync(path.join(directory, 'app'));
    fs.writeFileSync(path.join(directory, 'app/page.js'), 'export default function Page() { return null; }');
    fs.writeFileSync(path.join(directory, 'app/layout.js'), 'export default function Layout({children}) { return <html><body>{children}</body></html>; }');
    fs.writeFileSync(path.join(directory, 'package.json'), '{"private":true}');
    fs.symlinkSync(path.resolve(__dirname, '../../node_modules'), path.join(directory, 'node_modules'));
    const config = fs.readFileSync(path.resolve(__dirname, '../../frontend/next.config.ts'), 'utf8').replace(/import type[^\n]+\n/, '').replace(': NextConfig', '');
    fs.writeFileSync(path.join(directory, 'next.config.mjs'), config);
    const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--webpack', '-p', String(port)], { cwd: directory, env: { ...process.env, NODE_ENV: 'development', API_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    t.after(async () => {
      if (child.exitCode === null) {
        const exited = once(child, 'exit'); child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
        await exited; clearTimeout(timer);
      }
      fs.rmSync(directory, { recursive: true, force: true });
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Next.js did not start')), 12000);
      child.stdout.on('data', (chunk) => { if (chunk.toString().includes('Ready')) { clearTimeout(timer); resolve(); } });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error('Next.js exited: ' + code)); });
    });
    socketBase = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(socketBase + '/api/health', { signal: AbortSignal.timeout(5000) })).status, 404);
  }
  t.after(async () => { realtime.onModuleDestroy(); app.getHttpServer().closeAllConnections(); await app.close(); });
  function client(token, suppliedOrigin = origin) {
    const socket = io(socketBase, { path: '/realtime', addTrailingSlash: false, timeout: 5000, transports: ['websocket'], autoConnect: false, reconnection: false, extraHeaders: { Origin: suppliedOrigin, Cookie: `cardi_session=${token}` } });
    sockets.push(socket); return socket;
  }
  const a = client(tokens[0]), b = client(tokens[1]);
  await Promise.all([a,b].map(async (socket) => { const connected = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); }); socket.connect(); await connected; }));
  let otherEvents = 0; b.on('workspace.changed', () => otherEvents++);
  for (const socket of [client('invalid'), client(tokens[0], 'https://untrusted.invalid')]) {
    const rejected = once(socket, 'connect_error'); socket.connect(); await rejected; assert.equal(socket.connected, false);
  }
  const post = (path, payload, signature, token = tokens[0]) => fetch(base + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: origin, Cookie: `cardi_session=${token}`, ...(signature ? { 'x-hub-signature-256': signature } : {}),
  }, body: JSON.stringify(payload) });
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAj0AAAAASUVORK5CYII=';
  for (const connection of connections) {
    const notified = once(a, 'workspace.changed');
    const response = await post(`/simulation/messages/${connection.channel.toLowerCase()}`, { connectionId: connection.id, sender: '6280000000202', text: 'hello', attachmentData: png, attachmentMimeType: 'image/png' });
    assert.equal(response.status, 202, await response.clone().text());
    const result = await response.json(); assert.equal(result.threadId, 'thread'); assert.ok(result.callbackId);
    await notified;
    assert.equal(messages.at(-1).attachmentData, png);
    // The message row is the only copy of the media; the archived payload keeps a description of it.
    const archived = callbacks.at(-1).payload;
    assert.equal(archived.simulation_image, undefined);
    assert.equal(archived.simulation_image_omitted.mimeType, 'image/png');
    assert.equal(archived.simulation_image_omitted.bytes, Buffer.from(png, 'base64').length);
    // A provider delivery retry resends the original payload, media included.
    const payload = { ...archived, simulation_image: { data: png, mimeType: 'image/png' } };
    delete payload.simulation_image_omitted;
    const signature = 'sha256=' + createHmac('sha256', process.env.CARDI_SIMULATION_SECRET).update(JSON.stringify(payload)).digest('hex');
    const path = `/simulation/webhooks/${connection.channel.toLowerCase()}`;
    const duplicate = await post(path, payload, signature); assert.equal(duplicate.status, 202); assert.equal((await duplicate.json()).duplicate, true);
    assert.equal((await post(path, { ...payload, tampered: true }, signature)).status, 403);
    assert.equal((await post(path, payload, signature, tokens[1])).status, 404);
    assert.equal((await post(path, payload, signature, 'invalid')).status, 401);
    const badImage = { ...payload, simulation_image: { data: 'aGVsbG8=', mimeType: 'image/png' } };
    const badSignature = 'sha256=' + createHmac('sha256', process.env.CARDI_SIMULATION_SECRET).update(JSON.stringify(badImage)).digest('hex');
    assert.equal((await post(path, badImage, badSignature)).status, 400);
  }
  assert.equal(messages.length, 3); assert.equal(waCallbacks.length, 1); assert.equal(otherEvents, 0);
  const notified = once(a, 'workspace.changed'); await realtime.changed('vendor0'); await notified;
  sessions.delete(hashToken(tokens[0]));
  const disconnected = once(a, 'disconnect'); await realtime.changed('vendor0'); await disconnected;
  assert.equal(otherEvents, 0);
});
