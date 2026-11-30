import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Framera,
  FrameraError,
  verifyWebhook,
  FrameraWebhookError,
  WebhookVerificationError,
  InvalidRequestError,
  AuthenticationError,
  InsufficientBalanceError,
  PermissionDeniedError,
  NotFoundError,
  ConflictError,
  IdempotencyConflictError,
  JobNotCancellableError,
  ContentRefusedError,
  RateLimitError,
  ModelPausedError,
  ServerError,
  APIConnectionError,
  WaitTimeoutError,
  makeError,
  VERSION,
} from '../dist/index.js';

/* ------------------------------------------------------------------ mock API (shapes from ai-video-api src/routes/v1.ts) */

const KEY = 'fr_live_abc123';
const LIVE_ID = '3f6c2a8e-1b7d-4c9e-9a2f-5d4e8b7c6a10';
let server;
let baseUrl;
let calls = [];
/** path -> number of failures to serve before answering normally */
let failures = {};
let jobPolls = 0;

const OUTPUT_URL = {
  video: 'https://media.framera.ai/api/out/video.mp4?sig=abc',
  image: 'https://media.framera.ai/api/out/image.jpg?sig=abc',
  audio: 'https://media.framera.ai/api/out/audio.mp3?sig=abc',
};
const EXPIRES_AT = '2026-11-29T23:00:00.000Z';
const outputType = (type) => (type === 'image' || type === 'tool' ? 'image' : type === 'audio' ? 'audio' : 'video');

/** A job as the API presents it. Finished jobs have signed output links that expire after an hour. */
const job = (id, type, status = 'succeeded', extra = {}) => ({
  id,
  object: 'job',
  type,
  status,
  model: type === 'video' ? 'odyssey-1-ultra' : 'm',
  ...extra,
  price: { amount: 7.85, currency: 'usd' },
  outputs: status === 'succeeded' ? [{ type: outputType(type), url: OUTPUT_URL[outputType(type)], expiresAt: EXPIRES_AT }] : [],
  error: status === 'failed' ? { code: 'generation_failed', message: 'The generation failed for technical reasons. You were not charged.' } : status === 'cancelled' ? { code: 'cancelled', message: 'The job was cancelled. You were not charged.' } : null,
  metadata: extra.metadata ?? {},
  createdAt: '2026-11-29T22:00:00.000Z',
  completedAt: status === 'queued' || status === 'running' ? null : '2026-11-29T22:00:00.000Z',
});

const jobsAll = Array.from({ length: 5 }, (_, i) => job(`job_${i + 1}`, 'video'));
const eventsAll = Array.from({ length: 3 }, (_, i) => ({ id: `evt_${i + 1}`, object: 'event', type: 'job.succeeded', createdAt: '2026-11-29T22:00:00.000Z', data: jobsAll[i] }));
const endpointsAll = [
  { id: 'we_1', object: 'webhook_endpoint', url: 'https://app.example/hook', events: ['job.succeeded'], description: null, disabled: false, createdAt: '2026-11-29T22:00:00.000Z' },
];

function page(all, url) {
  const limit = Number(url.searchParams.get('limit') ?? 20);
  const after = url.searchParams.get('starting_after');
  const start = after ? all.findIndex((x) => x.id === after) + 1 : 0;
  return { object: 'list', data: all.slice(start, start + limit), hasMore: start + limit < all.length };
}

/** path -> [type, operation, echoed extras] */
const createRoutes = {
  '/v1/videos': ['video'],
  '/v1/avatars': ['avatar'],
  '/v1/ugc': ['ugc'],
  '/v1/images': ['image'],
  '/v1/tools/upscale': ['tool', 'upscale'],
  '/v1/tools/remove-background': ['tool', 'remove-background'],
  '/v1/tools/inpaint': ['tool', 'inpaint'],
  '/v1/audio/speech': ['audio', 'speech'],
  '/v1/audio/voice-change': ['audio', 'voice-change'],
  '/v1/audio/translate': ['audio', 'translate'],
  '/v1/swap': ['swap'],
};

const MODELS = {
  object: 'list',
  video: [
    {
      id: 'odyssey-1-ultra', object: 'model', type: 'video', name: 'Odyssey 1 Ultra', modes: ['text-to-video', 'image-to-video'],
      resolutions: ['480p', '720p', '1080p'], aspectRatios: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'], durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
      maxDurationSeconds: 60, endImageMaxSeconds: 15, sound: true, references: { images: 4, clips: 3, voices: 3 }, paused: false,
      pricing: { currency: 'usd', unit: 'second', perSecond: { '480p': 0.063, '720p': 0.131, '1080p': 0.212 }, billedPer: '5 seconds', examples: [{ durationSeconds: 60, resolution: '720p', amount: 7.85 }] },
    },
  ],
  avatar: [{ id: 'odyssey-avatar', object: 'model', type: 'avatar', name: 'Odyssey Avatar', resolutions: ['720p', '1080p'], maxDurationSeconds: 60, minBilledSeconds: 10, music: true, paused: false, pricing: { currency: 'usd', unit: 'second', perSecond: { '720p': 0.106, '1080p': 0.2 }, minBilledSeconds: 10, musicAddOn: 0.1, examples: [] } }],
  ugc: [{ id: 'ugc', object: 'model', type: 'ugc', name: 'UGC ads', durations: [15, 30], resolutions: ['720p', '1080p'], pricing: { currency: 'usd', unit: 'ad', examples: [] } }],
  image: [{ id: 'nano-banana-pro', object: 'model', type: 'image', name: 'Nano Banana Pro', sizes: ['1k', '2k', '4k'], aspectRatios: ['1:1'], maxCount: 4, maxReferences: 8, paused: false, pricing: { currency: 'usd', unit: 'image', perImage: { '1k': 0.2 } } }],
  tool: [
    { id: 'upscale', object: 'model', type: 'tool', name: 'Upscale', factors: [2, 4], paused: false, pricing: { currency: 'usd', unit: 'image', byOutputMegapixels: [{ upToMegapixels: 24, amount: 0.05 }] } },
    { id: 'remove-background', object: 'model', type: 'tool', name: 'Remove background', paused: false, pricing: { currency: 'usd', unit: 'image', perImage: 0.024 } },
    { id: 'inpaint', object: 'model', type: 'tool', name: 'Inpaint', maxCount: 4, paused: false, pricing: { currency: 'usd', unit: 'megapixel per image', perMegapixel: 0.05 } },
  ],
  audio: [
    { id: 'speech-2.8-hd', object: 'model', type: 'audio', operation: 'speech', name: 'Speech 2.8 HD', maxCharacters: 5000, emotions: ['happy', 'calm'], voices: [{ id: 'English_expressive_narrator', name: 'Narrator', language: 'English' }], pricing: { currency: 'usd', unit: '1000 characters', per1000Characters: 0.13 } },
    { id: 'voice-change', object: 'model', type: 'audio', operation: 'voice-change', name: 'Voice changer', maxDurationSeconds: 300, voices: [{ id: 'Rachel', name: 'Rachel', description: 'calm' }], pricing: { currency: 'usd', unit: 'started minute', perMinute: 0.39 } },
    { id: 'translate', object: 'model', type: 'audio', operation: 'translate', name: 'Translate', maxDurationSeconds: 180, languages: [{ code: 'es', name: 'Spanish' }], pricing: { currency: 'usd', unit: 'minute', perMinute: 0.2 } },
  ],
  swap: [{ id: 'framera-swap', object: 'model', type: 'swap', name: 'Swap', minDurationSeconds: 3, maxDurationSeconds: 14, pricing: { currency: 'usd', unit: 'clip', examples: [{ durationSeconds: 5, amount: 0.5 }] } }],
};

before(async () => {
  server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      const isJson = (req.headers['content-type'] ?? '').includes('json');
      const body = raw.length && isJson ? JSON.parse(raw.toString()) : undefined;
      calls.push({ method: req.method, url: req.url, path, headers: req.headers, raw, body });
      const send = (status, obj, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(obj === undefined ? '' : JSON.stringify(obj));
      };
      // The API always sends `details` (null when empty).
      const err = (status, code, message, details = null, headers) => send(status, { error: { code, message, details } }, headers);

      // the signed upload target: no API key here
      if (req.method === 'PUT' && path.startsWith('/storage/')) {
        if (failures[path] > 0) {
          failures[path]--;
          return send(502, undefined);
        }
        res.writeHead(200);
        return res.end();
      }

      if (req.headers.authorization !== `Bearer ${KEY}`) return err(401, 'unauthorized', 'Use an API key: Authorization: Bearer <your key>.');

      if (failures[path] > 0) {
        failures[path]--;
        if (path === '/v1/balance' || path === '/v1/webhook-endpoints') return err(429, 'rate_limited', 'slow down', null, { 'Retry-After': '1' });
        return err(503, 'server_error', 'busy');
      }

      if (path === '/v1/models') return send(200, MODELS);
      if (path === '/v1/quotes') {
        // As v1.ts: the create body nested as `body`, or beside `product`, never both.
        const { product, operation, body: nested, ...rest } = body;
        if (nested && Object.keys(rest).length > 0) return err(400, 'invalid_request', 'Send the request either as `body` or beside `product`, not both');
        if ((product === 'tool' || product === 'audio') && !operation) return err(400, 'invalid_request', 'operation must be one of: ...');
        const create = nested ?? rest;
        if (product === 'ugc' && !Array.isArray(create.product?.images)) return err(400, 'invalid_request', 'Invalid request', { issues: [{ path: 'product', message: 'Required' }] });
        const model = product === 'video' ? 'odyssey-1-ultra' : product === 'tool' || product === 'audio' ? operation : create.model ?? product;
        return send(200, { object: 'quote', product, model, ...(operation ? { operation } : {}), price: { amount: 7.85, currency: 'usd' } });
      }
      if (path === '/v1/quotes/video') return send(200, { object: 'quote', type: 'video', product: 'video', model: 'odyssey-1-ultra', durationSeconds: body.durationSeconds, resolution: '720p', price: { amount: 0.55, currency: 'usd' }, credits: 50 });
      if (path === '/v1/quotes/image') return send(200, { object: 'quote', type: 'image', product: 'image', model: body.model, size: '1k', count: 1, price: { amount: 0.2, currency: 'usd' }, credits: 4 });

      if (createRoutes[path] && req.method === 'POST') {
        if (!req.headers['idempotency-key']) return err(400, 'invalid_request', 'no idempotency key');
        if (body.prompt === 'refuse') return err(422, 'content_refused', 'This request breaks the use rules.');
        if (body.prompt === 'broke') return err(402, 'insufficient_balance', 'Top up', { required: 7.85, available: 5, currency: 'usd' });
        if (body.prompt === 'nope') return err(403, 'permission_denied', 'This key can\'t create video jobs.', { reason: 'key_permission', needed: 'films' });
        if (body.prompt === 'limit') return err(403, 'permission_denied', 'Monthly limit reached', { reason: 'key_monthly_limit', limit: 10 });
        if (body.prompt === 'paused') return err(503, 'model_paused', 'Paused');
        if (body.prompt === 'dup') return err(409, 'idempotency_conflict', 'This Idempotency-Key was already used with a different request body');
        if (body.prompt === 'bad') return err(400, 'invalid_request', 'Invalid request', { issues: [{ path: 'durationSeconds', message: 'Expected number' }] });
        if (body.prompt === 'down') return err(500, 'server_error', 'Something went wrong on our side. Please retry.');
        const [type, operation] = createRoutes[path];
        const { webhookUrl: _w, metadata, ...settings } = body;
        const extra = { ...settings, ...(operation ? { operation } : {}) };
        if (type === 'ugc') extra.script = 'Hi, try this.';
        if (operation === 'translate') Object.assign(extra, { transcript: 'Hello and welcome to the show.', translation: 'Hola.', sourceLanguage: 'English', durationSeconds: 12 });
        return send(201, job('job_new', type, 'queued', { ...extra, metadata: metadata ?? {} }));
      }

      if (path === '/v1/uploads' && req.method === 'POST') {
        return send(201, { id: 'upload_1', object: 'upload', uploadUrl: `${baseUrl}/storage/upload_1?sig=abc`, expiresAt: '2026-11-29T22:15:00.000Z', contentType: body.contentType, size: body.size });
      }

      if (path === '/v1/jobs' && req.method === 'GET') return send(200, page(jobsAll, url));
      if (path === `/v1/jobs/${LIVE_ID}`) {
        jobPolls += 1;
        return send(200, job(LIVE_ID, 'video', jobPolls >= 2 ? 'succeeded' : 'running'));
      }
      if (path === '/v1/jobs/job_slow') return send(200, job('job_slow', 'video', 'running'));
      if (path === '/v1/jobs/job_boom') return err(500, 'server_error', 'boom');
      if (path === '/v1/jobs/job_queued/cancel' && req.method === 'POST') return send(200, job('job_queued', 'video', 'cancelled'));
      if (path === '/v1/jobs/job_running/cancel') return err(409, 'job_not_cancellable', 'Only a queued job can be cancelled; this one is running.', { status: 'running' });
      if (path.startsWith('/v1/jobs/') && req.method === 'GET') {
        const found = jobsAll.find((j) => j.id === decodeURIComponent(path.slice('/v1/jobs/'.length)));
        return found ? send(200, found) : err(404, 'not_found', 'Job not found');
      }

      if (path === '/v1/balance') {
        return send(200, { object: 'balance', available: 42.5, held: 7.85, currency: 'usd', autoRecharge: { enabled: true, threshold: 10, amount: 50 } });
      }

      const endpoint = endpointsAll[0];
      if (path === '/v1/webhook-endpoints' && req.method === 'POST' && body.url === 'https://down.example/h') return err(500, 'server_error', 'boom');
      if (path === '/v1/webhook-endpoints' && req.method === 'POST') return send(201, { ...endpoint, events: ['*'], ...body, secret: 'whsec_one' });
      if (path === '/v1/webhook-endpoints' && req.method === 'GET') return send(200, { object: 'list', data: endpointsAll, hasMore: false });
      if (path === '/v1/webhook-endpoints/we_1' && req.method === 'GET') return send(200, endpoint);
      if (path === '/v1/webhook-endpoints/we_1' && req.method === 'POST') return send(200, { ...endpoint, ...body });
      if (path === '/v1/webhook-endpoints/we_1' && req.method === 'DELETE') return send(200, { id: 'we_1', object: 'webhook_endpoint', deleted: true });
      if (path === '/v1/webhook-endpoints/we_1/roll-secret' && req.method === 'POST') return send(200, { ...endpoint, secret: 'whsec_two' });

      if (path === '/v1/events') return send(200, page(eventsAll, url));
      if (path === '/v1/events/evt_1') return send(200, eventsAll[0]);
      if (path === '/v1/webhook-secret') return send(200, { object: 'webhook_secret', secret: 'whsec_account', signatureHeader: 'Framera-Signature' });

      err(404, 'not_found', `No route for ${req.method} ${path}`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  calls = [];
  failures = {};
});

const client = (o = {}) => new Framera({ apiKey: KEY, baseUrl, ...o });
const last = () => calls.at(-1);

/* ------------------------------------------------------------------ setup */

test('needs an API key; reads FRAMERA_API_KEY', () => {
  const saved = process.env.FRAMERA_API_KEY;
  delete process.env.FRAMERA_API_KEY;
  assert.throws(() => new Framera({}), (e) => e instanceof FrameraError && e instanceof AuthenticationError && e.code === 'missing_api_key');
  process.env.FRAMERA_API_KEY = 'fr_live_xyz';
  const env = new Framera();
  assert.equal(env.baseUrl, 'https://api.framera.ai');
  if (saved) process.env.FRAMERA_API_KEY = saved;
  else delete process.env.FRAMERA_API_KEY;
  assert.equal('mode' in client(), false, 'the client has no key mode');
  assert.equal(VERSION, '1.0.0');
});

test('models.list returns every product group with real pricing shapes', async () => {
  const models = await client().models.list();
  assert.deepEqual(Object.keys(models), ['object', 'video', 'avatar', 'ugc', 'image', 'tool', 'audio', 'swap']);
  assert.equal(models.video[0].id, 'odyssey-1-ultra');
  assert.equal(models.video[0].pricing.perSecond['720p'], 0.131);
  assert.equal(models.avatar[0].pricing.minBilledSeconds, 10);
  assert.equal(models.image[0].pricing.perImage['1k'], 0.2);
  assert.deepEqual(models.tool.map((t) => t.id), ['upscale', 'remove-background', 'inpaint']);
  assert.deepEqual(models.audio.map((a) => a.operation), ['speech', 'voice-change', 'translate']);
  assert.equal(models.audio[0].pricing.per1000Characters, 0.13);
  assert.equal(models.swap[0].maxDurationSeconds, 14);
  assert.equal(last().headers.authorization, `Bearer ${KEY}`);
  assert.equal(last().headers['user-agent'], 'framera-sdk-js/1.0.0');
  assert.equal(last().method, 'GET');
});

/* ------------------------------------------------------------------ quotes */

test('quotes.create takes { product, operation?, ...createBody } and sends { product, operation?, body }; old video/image quotes still work', async () => {
  const c = client();
  const q = await c.quotes.create({ product: 'video', prompt: 'A lighthouse at dusk', durationSeconds: 60, resolution: '720p', sound: undefined });
  assert.deepEqual(q, { object: 'quote', product: 'video', model: 'odyssey-1-ultra', price: { amount: 7.85, currency: 'usd' } });
  assert.equal(last().path, '/v1/quotes');
  assert.deepEqual(last().body, { product: 'video', body: { prompt: 'A lighthouse at dusk', durationSeconds: 60, resolution: '720p' } });

  const tool = await c.quotes.create({ product: 'tool', operation: 'upscale', image: 'upload_1', factor: 4, width: 1024, height: 1024 });
  assert.equal(tool.operation, 'upscale');
  assert.deepEqual(last().body, { product: 'tool', operation: 'upscale', body: { image: 'upload_1', factor: 4, width: 1024, height: 1024 } });
  const audio = await c.quotes.create({ product: 'audio', operation: 'voice-change', audio: 'upload_1', voice: 'Rachel', durationSeconds: 30 });
  assert.equal(audio.model, 'voice-change');
  assert.deepEqual(last().body, { product: 'audio', operation: 'voice-change', body: { audio: 'upload_1', voice: 'Rachel', durationSeconds: 30 } });
  await c.quotes.create({ product: 'avatar', image: 'upload_1', audio: 'upload_2', durationSeconds: 30 });
  assert.deepEqual(last().body, { product: 'avatar', body: { image: 'upload_1', audio: 'upload_2', durationSeconds: 30 } });
  assert.equal('operation' in last().body, false, 'operation is left out when absent');
  await assert.rejects(c.quotes.create({ product: 'tool', image: 'upload_1' }), InvalidRequestError);

  // UGC: the create body has its own `product`, so it goes as `body`.
  const ugcBody = { product: { name: 'Mug', images: ['upload_1'] }, avatar: 'upload_2', durationSeconds: 30, resolution: '720p' };
  const ugc = await c.quotes.create({ product: 'ugc', body: ugcBody });
  assert.equal(ugc.product, 'ugc');
  assert.deepEqual(last().body, { product: 'ugc', body: ugcBody });
  // Passing `body` works for every product; sending both forms is the API's 400.
  await c.quotes.create({ product: 'swap', body: { video: 'upload_1', image: 'upload_2', durationSeconds: 8 } });
  assert.deepEqual(last().body, { product: 'swap', body: { video: 'upload_1', image: 'upload_2', durationSeconds: 8 } });
  await assert.rejects(c.quotes.create({ product: 'swap', body: { video: 'upload_1', image: 'upload_2' }, durationSeconds: 8 }), InvalidRequestError);

  const legacy = await c.quotes.video({ durationSeconds: 5 });
  assert.equal(legacy.price.amount, 0.55);
  assert.equal(legacy.credits, 50);
  assert.equal(last().path, '/v1/quotes/video');
  assert.equal((await c.quotes.image({ model: 'nano-banana-pro', size: '1k' })).price.amount, 0.2);
  assert.equal(last().path, '/v1/quotes/image');
});

/* ------------------------------------------------------------------ every create */

const creates = [
  ['videos.create', (c) => c.videos.create({ prompt: 'p', durationSeconds: 5, image: 'upload_1', endImage: 'https://x/end.png' }), '/v1/videos', 'video', { prompt: 'p', durationSeconds: 5, image: 'upload_1', endImage: 'https://x/end.png' }],
  ['avatars.create', (c) => c.avatars.create({ image: 'upload_1', script: 'Hello', voice: 'English_expressive_narrator', resolution: '720p', music: true, aspectRatio: '9:16' }), '/v1/avatars', 'avatar', { image: 'upload_1', script: 'Hello', voice: 'English_expressive_narrator', resolution: '720p', music: true, aspectRatio: '9:16' }],
  ['ugc.create', (c) => c.ugc.create({ product: { name: 'Mug', description: 'Hot all morning', images: ['upload_1'] }, brief: 'Cosy', avatar: 'upload_2', voice: 'v', durationSeconds: 30, resolution: '1080p', aspectRatio: '9:16' }), '/v1/ugc', 'ugc', { product: { name: 'Mug', description: 'Hot all morning', images: ['upload_1'] }, brief: 'Cosy', avatar: 'upload_2', voice: 'v', durationSeconds: 30, resolution: '1080p', aspectRatio: '9:16' }],
  ['images.create', (c) => c.images.create({ model: 'nano-banana-pro', prompt: 'p', size: '2k', aspectRatio: '3:2', count: 2, references: ['upload_1'] }), '/v1/images', 'image', { model: 'nano-banana-pro', prompt: 'p', size: '2k', aspectRatio: '3:2', count: 2, references: ['upload_1'] }],
  ['tools.upscale', (c) => c.tools.upscale({ image: 'upload_1', factor: 4 }), '/v1/tools/upscale', 'tool', { image: 'upload_1', factor: 4 }],
  ['tools.removeBackground', (c) => c.tools.removeBackground({ image: 'upload_1' }), '/v1/tools/remove-background', 'tool', { image: 'upload_1' }],
  ['tools.inpaint', (c) => c.tools.inpaint({ image: 'upload_1', mask: 'upload_2', prompt: 'a hat', count: 2 }), '/v1/tools/inpaint', 'tool', { image: 'upload_1', mask: 'upload_2', prompt: 'a hat', count: 2 }],
  ['audio.speech', (c) => c.audio.speech({ text: 'Hi', voice: 'English_expressive_narrator', language: 'en', emotion: 'happy', speed: 1.1 }), '/v1/audio/speech', 'audio', { text: 'Hi', voice: 'English_expressive_narrator', language: 'en', emotion: 'happy', speed: 1.1 }],
  ['audio.voiceChange', (c) => c.audio.voiceChange({ audio: 'upload_1', voice: 'Rachel' }), '/v1/audio/voice-change', 'audio', { audio: 'upload_1', voice: 'Rachel' }],
  ['audio.translate', (c) => c.audio.translate({ video: 'upload_1', targetLanguage: 'es', voice: 'v' }), '/v1/audio/translate', 'audio', { video: 'upload_1', targetLanguage: 'es', voice: 'v' }],
  ['swap.create', (c) => c.swap.create({ video: 'upload_1', image: 'upload_2' }), '/v1/swap', 'swap', { video: 'upload_1', image: 'upload_2' }],
];

for (const [name, call, path, type, body] of creates) {
  test(`${name} posts to ${path} with an idempotency key and returns the queued job`, async () => {
    const created = await call(client());
    assert.equal(created.type, type);
    assert.equal(created.status, 'queued');
    assert.equal(created.id, 'job_new');
    assert.deepEqual(created.price, { amount: 7.85, currency: 'usd' });
    assert.deepEqual(created.outputs, []);
    assert.deepEqual(last().body, body);
    assert.equal(last().path, path);
    assert.equal(last().method, 'POST');
    assert.match(last().headers['idempotency-key'], /^[0-9a-f-]{36}$/);
    assert.equal(last().headers['content-type'], 'application/json');
    const operation = path.startsWith('/v1/tools/') || path.startsWith('/v1/audio/') ? path.split('/').pop() : undefined;
    assert.equal(created.operation, operation);
  });
}

test('video references take files or described objects; webhookUrl and metadata are sent', async () => {
  const created = await client().videos.create({
    model: 'odyssey-1-ultra',
    prompt: 'p',
    durationSeconds: 30,
    resolution: undefined,
    references: { images: ['https://x/a.png', { image: 'upload_3', kind: 'person', name: 'Mia' }], clips: ['upload_4'], voices: [{ audio: 'upload_5', name: 'Mia' }] },
    webhookUrl: 'https://app.example/hook',
    metadata: { orderId: '42' },
  });
  assert.deepEqual(last().body, {
    model: 'odyssey-1-ultra',
    prompt: 'p',
    durationSeconds: 30,
    references: { images: ['https://x/a.png', { image: 'upload_3', kind: 'person', name: 'Mia' }], clips: ['upload_4'], voices: [{ audio: 'upload_5', name: 'Mia' }] },
    webhookUrl: 'https://app.example/hook',
    metadata: { orderId: '42' },
  });
  assert.equal(created.metadata.orderId, '42');
  assert.equal(created.webhookUrl, undefined, 'webhookUrl is not echoed');
});

test('ugc jobs carry the script; translate jobs the transcript and translation', async () => {
  const ad = await client().ugc.create({ product: { name: 'Mug', images: ['upload_1'] } });
  assert.equal(ad.script, 'Hi, try this.');
  const t = await client().audio.translate({ audio: 'upload_1', targetLanguage: 'es' });
  assert.equal(t.transcript, 'Hello and welcome to the show.');
  assert.equal(t.translation, 'Hola.');
  assert.equal(t.sourceLanguage, 'English');
  assert.equal(t.durationSeconds, 12);
  assert.equal(t.operation, 'translate');
});

test('each create gets a fresh idempotency key; your own key is used', async () => {
  await client().images.create({ model: 'm', prompt: 'p' });
  await client().images.create({ model: 'm', prompt: 'p' });
  const [a, b] = calls.map((c) => c.headers['idempotency-key']);
  assert.notEqual(a, b);
  await client().videos.create({ prompt: 'p', durationSeconds: 5 }, { idempotencyKey: 'order-42' });
  assert.equal(last().headers['idempotency-key'], 'order-42');
});

/* ------------------------------------------------------------------ retries */

test('5xx on a create is retried with the same idempotency key', async () => {
  failures['/v1/videos'] = 2;
  const created = await client().videos.create({ prompt: 'p', durationSeconds: 5 });
  assert.equal(created.status, 'queued');
  const posts = calls.filter((c) => c.path === '/v1/videos');
  assert.equal(posts.length, 3);
  assert.equal(new Set(posts.map((p) => p.headers['idempotency-key'])).size, 1);
});

test('429 honours Retry-After', async () => {
  failures['/v1/balance'] = 1;
  const t0 = Date.now();
  const balance = await client().balance.get();
  assert.ok(Date.now() - t0 >= 900, 'waited about a second');
  assert.equal(balance.available, 42.5);
  assert.equal(calls.filter((c) => c.path === '/v1/balance').length, 2);
});

test('a 429 is retried even on a call that is not safe to repeat after a 5xx', async () => {
  failures['/v1/webhook-endpoints'] = 1;
  const created = await client().webhookEndpoints.create({ url: 'https://app.example/hook' });
  assert.equal(created.secret, 'whsec_one');
  assert.equal(calls.filter((c) => c.path === '/v1/webhook-endpoints').length, 2);
});

test('gives up after maxRetries and throws the last error', async () => {
  failures['/v1/models'] = 5;
  await assert.rejects(client({ maxRetries: 1 }).models.list(), (e) => e instanceof ServerError && e.status === 503 && e.code === 'server_error');
  assert.equal(calls.length, 2);
});

test('a 429 that keeps coming throws RateLimitError with retryAfter', async () => {
  failures['/v1/balance'] = 5;
  await assert.rejects(client({ maxRetries: 0 }).balance.get(), (e) => e instanceof RateLimitError && e.code === 'rate_limited' && e.retryAfter === 1);
});

test('client errors (4xx other than 429) are not retried', async () => {
  await assert.rejects(client().images.create({ model: 'x', prompt: 'bad' }));
  await assert.rejects(client().jobs.cancel('job_running'));
  assert.equal(calls.length, 2);
});

test('network errors are retried, then become APIConnectionError', async () => {
  const t0 = Date.now();
  await assert.rejects(
    new Framera({ apiKey: KEY, baseUrl: 'http://127.0.0.1:1', maxRetries: 1 }).balance.get(),
    (e) => e instanceof APIConnectionError && e.code === 'network_error' && e.status === 0,
  );
  assert.ok(Date.now() - t0 >= 300, 'backed off once');
});

/* ------------------------------------------------------------------ errors */

test('every API error code maps to its class, with code, status and details', async () => {
  const c = client();
  const base = { durationSeconds: 5 };
  await assert.rejects(c.videos.create({ ...base, prompt: 'bad' }), (e) => e instanceof InvalidRequestError && e.status === 400 && e.code === 'invalid_request' && e.details.issues[0].path === 'durationSeconds');
  await assert.rejects(new Framera({ apiKey: 'fr_live_wrong', baseUrl }).balance.get(), (e) => e instanceof AuthenticationError && e.status === 401 && e.code === 'unauthorized' && e.details === null);
  await assert.rejects(c.videos.create({ ...base, prompt: 'broke' }), (e) => e instanceof InsufficientBalanceError && e.status === 402 && e.details.required === 7.85 && e.details.available === 5);
  await assert.rejects(c.videos.create({ ...base, prompt: 'nope' }), (e) => e instanceof PermissionDeniedError && e.status === 403 && e.code === 'permission_denied' && e.reason === 'key_permission');
  await assert.rejects(c.videos.create({ ...base, prompt: 'limit' }), (e) => e instanceof PermissionDeniedError && e.reason === 'key_monthly_limit' && e.details.limit === 10);
  await assert.rejects(c.jobs.get('job_missing'), (e) => e instanceof NotFoundError && e.status === 404 && e.code === 'not_found');
  await assert.rejects(c.videos.create({ ...base, prompt: 'dup' }), (e) => e instanceof IdempotencyConflictError && e instanceof ConflictError && e.status === 409 && e.code === 'idempotency_conflict');
  await assert.rejects(c.jobs.cancel('job_running'), (e) => e instanceof JobNotCancellableError && e instanceof ConflictError && e.status === 409 && e.code === 'job_not_cancellable' && e.details.status === 'running');
  await assert.rejects(c.videos.create({ ...base, prompt: 'refuse' }), (e) => e instanceof ContentRefusedError && e.status === 422 && e.code === 'content_refused');
  await assert.rejects(client({ maxRetries: 0 }).videos.create({ ...base, prompt: 'paused' }), (e) => e instanceof ModelPausedError && e.status === 503 && e.code === 'model_paused');
  await assert.rejects(client({ maxRetries: 0 }).videos.create({ ...base, prompt: 'down' }), (e) => e instanceof ServerError && e.status === 500 && e.code === 'server_error');
  await assert.rejects(client({ maxRetries: 0 }).jobs.get('job_boom'), (e) => e instanceof ServerError && e.status === 500);
  for (const e of [new InvalidRequestError(0, 'x', 'y'), new ServerError(0, 'x', 'y')]) assert.ok(e instanceof FrameraError && e instanceof Error && e.details === null);
  assert.equal(new RateLimitError(429, 'rate_limited', 'x').name, 'RateLimitError');
  assert.ok(makeError(409, 'job_not_cancellable', 'x') instanceof JobNotCancellableError);
  assert.ok(makeError(409, undefined, 'x') instanceof ConflictError);
  assert.ok(makeError(503, undefined, 'x') instanceof ServerError);
});

/* ------------------------------------------------------------------ uploads */

test('uploads.create sends { filename?, contentType, size } and returns the upload object', async () => {
  const up = await client().uploads.create({ filename: 'a.png', contentType: 'image/png', size: 3 });
  assert.deepEqual(up, { id: 'upload_1', object: 'upload', uploadUrl: `${baseUrl}/storage/upload_1?sig=abc`, expiresAt: '2026-11-29T22:15:00.000Z', contentType: 'image/png', size: 3 });
  assert.deepEqual(last().body, { filename: 'a.png', contentType: 'image/png', size: 3 });
  await client().uploads.create({ contentType: 'audio/mpeg', size: 10 });
  assert.deepEqual(last().body, { contentType: 'audio/mpeg', size: 10 });
});

test('uploads.upload reserves, then PUTs with exactly that Content-Type and Content-Length (Buffer)', async () => {
  const up = await client().uploads.upload(Buffer.from('hello'), { filename: 'face.jpg' });
  assert.equal(up.id, 'upload_1');
  const [create, put] = calls;
  assert.deepEqual(create.body, { filename: 'face.jpg', contentType: 'image/jpeg', size: 5 });
  assert.equal(put.method, 'PUT');
  assert.equal(put.url, '/storage/upload_1?sig=abc');
  assert.equal(put.headers['content-type'], 'image/jpeg');
  assert.equal(put.headers['content-length'], '5');
  assert.equal(put.headers.authorization, undefined, 'the signed URL never gets the API key');
  assert.equal(put.raw.toString(), 'hello');
});

test('uploads.upload takes a Blob and a file path, and retries a failed PUT', async () => {
  await client().uploads.upload(new Blob(['abc'], { type: 'audio/wav' }), { filename: 'v.wav' });
  assert.deepEqual(calls[0].body, { filename: 'v.wav', contentType: 'audio/wav', size: 3 });
  assert.equal(calls[1].headers['content-type'], 'audio/wav');
  assert.equal(calls[1].headers['content-length'], '3');
  assert.equal(calls[1].raw.toString(), 'abc');

  calls = [];
  const dir = mkdtempSync(join(tmpdir(), 'framera-'));
  const file = join(dir, 'clip.mov');
  writeFileSync(file, 'video-bytes');
  failures['/storage/upload_1'] = 1;
  await client().uploads.upload(file);
  assert.deepEqual(calls[0].body, { filename: 'clip.mov', contentType: 'video/quicktime', size: 11 });
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.equal(puts[1].raw.toString(), 'video-bytes');
  assert.equal(puts[1].headers['content-length'], '11');
});

/* ------------------------------------------------------------------ jobs */

test('jobs.get returns a priced job', async () => {
  const j = await client().jobs.get('job_1');
  assert.equal(j.id, 'job_1');
  assert.equal(j.price.amount, 7.85);
  assert.equal(last().path, '/v1/jobs/job_1');
});

test('jobs.list: await gives one page and sends limit, type and status', async () => {
  const first = await client().jobs.list({ limit: 2, type: 'video', status: 'succeeded' });
  assert.equal(first.object, 'list');
  assert.deepEqual(first.data.map((j) => j.id), ['job_1', 'job_2']);
  assert.equal(first.hasMore, true);
  assert.equal(last().url, '/v1/jobs?limit=2&type=video&status=succeeded');
});

test('jobs.list: for await pages with starting_after = the last id, and stops on hasMore false', async () => {
  const ids = [];
  for await (const j of client().jobs.list({ limit: 2, type: 'video' })) ids.push(j.id);
  assert.deepEqual(ids, ['job_1', 'job_2', 'job_3', 'job_4', 'job_5']);
  assert.deepEqual(calls.map((c) => c.url), [
    '/v1/jobs?limit=2&type=video',
    '/v1/jobs?limit=2&starting_after=job_2&type=video',
    '/v1/jobs?limit=2&starting_after=job_4&type=video',
  ]);
  calls = [];
  const exact = await client().jobs.list({ limit: 5 }).toArray();
  assert.equal(exact.length, 5);
  assert.equal(calls.length, 1, 'hasMore false: no second request');
  const rest = await client().jobs.list({ limit: 2, startingAfter: 'job_3' }).toArray();
  assert.deepEqual(rest.map((j) => j.id), ['job_4', 'job_5']);
  assert.equal((await client().jobs.list({ limit: 2 }).toArray(3)).length, 3);
});

test('jobs.cancel cancels a queued job; a running one is a JobNotCancellableError', async () => {
  const j = await client().jobs.cancel('job_queued');
  assert.equal(j.status, 'cancelled');
  assert.deepEqual(j.error, { code: 'cancelled', message: 'The job was cancelled. You were not charged.' });
  assert.equal(last().method, 'POST');
  assert.equal(last().path, '/v1/jobs/job_queued/cancel');
  await assert.rejects(client().jobs.cancel('job_running'), (e) => e instanceof JobNotCancellableError && !(e instanceof IdempotencyConflictError));
});

test('jobs.wait polls a live job until it finishes, calling onUpdate', async () => {
  jobPolls = 0;
  const seen = [];
  const done = await client().jobs.wait(LIVE_ID, { intervalMs: 1000, onUpdate: (j) => seen.push(j.status) });
  assert.equal(done.status, 'succeeded');
  assert.equal(done.outputs[0].url, OUTPUT_URL.video);
  assert.equal(done.outputs[0].expiresAt, EXPIRES_AT);
  assert.deepEqual(seen, ['running', 'succeeded']);
});

test('jobs.wait returns a finished job at once', async () => {
  const done = await client().jobs.wait('job_1');
  assert.equal(done.status, 'succeeded');
  assert.equal(calls.length, 1);
});

test('jobs.wait times out with WaitTimeoutError', async () => {
  await assert.rejects(
    client().jobs.wait('job_slow', { intervalMs: 1000, timeoutMs: 500 }),
    (e) => e instanceof WaitTimeoutError && e.code === 'wait_timeout' && e.details.job.status === 'running',
  );
});

test('jobs.wait stops on abort', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error('stop')), 200);
  await assert.rejects(client().jobs.wait('job_slow', { intervalMs: 5000, signal: ac.signal }), /stop/);
});

/* ------------------------------------------------------------------ balance, endpoints, events */

test('balance.get', async () => {
  const b = await client().balance.get();
  assert.deepEqual(b, { object: 'balance', available: 42.5, held: 7.85, currency: 'usd', autoRecharge: { enabled: true, threshold: 10, amount: 50 } });
  assert.equal(last().path, '/v1/balance');
});

test('webhookEndpoints: create, list, get, update, delete, rollSecret', async () => {
  const c = client();
  const created = await c.webhookEndpoints.create({ url: 'https://app.example/hook', events: ['job.succeeded', 'balance.low'], description: 'prod' });
  assert.equal(created.secret, 'whsec_one');
  assert.deepEqual(last().body, { url: 'https://app.example/hook', events: ['job.succeeded', 'balance.low'], description: 'prod' });
  assert.equal(last().headers['idempotency-key'], undefined, 'endpoint creates are not idempotent on the server');

  const listed = await c.webhookEndpoints.list();
  assert.deepEqual(listed, { object: 'list', data: endpointsAll, hasMore: false });
  assert.equal(listed.data[0].secret, undefined);
  const all = [];
  for await (const e of c.webhookEndpoints.list()) all.push(e.id);
  assert.deepEqual(all, ['we_1']);

  assert.equal((await c.webhookEndpoints.get('we_1')).url, 'https://app.example/hook');
  const updated = await c.webhookEndpoints.update('we_1', { disabled: true, events: ['*'], description: null, url: undefined });
  assert.deepEqual(last().body, { disabled: true, events: ['*'], description: null });
  assert.equal(last().method, 'POST');
  assert.equal(last().path, '/v1/webhook-endpoints/we_1');
  assert.equal(updated.disabled, true);

  const deleted = await c.webhookEndpoints.delete('we_1');
  assert.deepEqual(deleted, { id: 'we_1', object: 'webhook_endpoint', deleted: true });
  assert.equal(last().method, 'DELETE');
  const rolled = await c.webhookEndpoints.rollSecret('we_1');
  assert.equal(rolled.secret, 'whsec_two');
  assert.equal(last().path, '/v1/webhook-endpoints/we_1/roll-secret');
});

test('rollSecret and endpoint creates are not retried on 5xx (they are not idempotent)', async () => {
  failures['/v1/webhook-endpoints/we_1/roll-secret'] = 1;
  await assert.rejects(client().webhookEndpoints.rollSecret('we_1'), ServerError);
  assert.equal(calls.length, 1);
  await assert.rejects(client().webhookEndpoints.create({ url: 'https://down.example/h' }), ServerError);
  assert.equal(calls.length, 2);
});

test('events: list a page, iterate all with starting_after, get one', async () => {
  const c = client();
  const first = await c.events.list({ limit: 2, type: 'job.succeeded' });
  assert.equal(first.data.length, 2);
  assert.equal(first.data[0].data.id, 'job_1');
  assert.equal(last().url, '/v1/events?limit=2&type=job.succeeded');
  calls = [];
  const all = [];
  for await (const e of c.events.list({ limit: 2 })) all.push(e.id);
  assert.deepEqual(all, ['evt_1', 'evt_2', 'evt_3']);
  assert.deepEqual(calls.map((x) => x.url), ['/v1/events?limit=2', '/v1/events?limit=2&starting_after=evt_2']);
  const event = await c.events.get('evt_1');
  assert.deepEqual(Object.keys(event), ['id', 'object', 'type', 'createdAt', 'data']);
  assert.equal(event.data.id, 'job_1');
});

test('webhooks.secret returns the account secret', async () => {
  assert.equal(await client().webhooks.secret(), 'whsec_account');
});

/* ------------------------------------------------------------------ webhook verification (mirrors developer/webhooks.ts verifySignature) */

test('verifyWebhook accepts a good signature and rejects bad ones', () => {
  const secret = 'whsec_abc';
  const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'job.succeeded', createdAt: 'x', data: job('job_1', 'video') });
  const t = Math.floor(Date.now() / 1000);
  const hex = (ts, b, s = secret) => createHmac('sha256', s).update(`${ts}.${b}`).digest('hex');
  const sig = (ts, b, s = secret) => `t=${ts},v1=${hex(ts, b, s)}`;
  assert.equal(verifyWebhook(body, sig(t, body), secret).type, 'job.succeeded');
  assert.equal(Framera.webhooks.verify(Buffer.from(body), sig(t, body), secret).id, 'evt_1');
  assert.equal(client().webhooks.verify(new Uint8Array(Buffer.from(body)), sig(t, body), secret).data.price.amount, 7.85);
  assert.equal(Framera.webhooks.verify(body, Framera.webhooks.sign(body, secret), secret).id, 'evt_1');
  assert.equal(verifyWebhook(body, ` t=${t} , v1=${hex(t, body)} `, secret).id, 'evt_1', 'spaces around parts are ignored');
  // Like the server: the last v1 in the header is the one checked.
  assert.equal(verifyWebhook(body, `t=${t},v1=${hex(t, body, 'whsec_old')},v1=${hex(t, body)}`, secret).id, 'evt_1');
  assert.throws(() => verifyWebhook(body, `t=${t},v1=${hex(t, body)},v1=${hex(t, body, 'whsec_old')}`, secret), /does not match/);
  assert.throws(() => verifyWebhook(body + ' ', sig(t, body), secret), FrameraWebhookError);
  assert.throws(() => verifyWebhook(body, sig(t - 1000, body), secret), /too old/);
  assert.throws(() => verifyWebhook(body, sig(t + 1000, body), secret), /too old/);
  assert.equal(verifyWebhook(body, sig(t - 1000, body), secret, 2000).id, 'evt_1');
  assert.throws(() => verifyWebhook(body, sig(t, body), 'whsec_other'), /does not match/);
  assert.throws(() => verifyWebhook(body, undefined, secret), /Missing/);
  assert.throws(() => verifyWebhook(body, `t=${t},v1=zz`, secret), /does not match/);
  assert.throws(() => verifyWebhook(body, `t=abc,v1=${'a'.repeat(64)}`, secret), /Malformed/);
  assert.throws(() => verifyWebhook(body, `t=${t}`, secret), /Malformed/);
  assert.throws(() => verifyWebhook(body, `v1=${'a'.repeat(64)}`, secret), WebhookVerificationError);
  assert.throws(() => verifyWebhook('not json', sig(t, 'not json'), secret), /not JSON/);
});
