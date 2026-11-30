<p align="center">
  <a href="https://developer.framera.ai"><img src="https://raw.githubusercontent.com/framera-ai/framera-node/main/.github/assets/framera-api-banner-node.jpg" alt="Framera AI: finished AI films from one API call" width="100%"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@framera/sdk"><img src="https://img.shields.io/npm/v/@framera/sdk?label=npm&color=d2ff3c&labelColor=0b0b0c" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-d2ff3c?labelColor=0b0b0c" alt="MIT licence"></a>
  <a href="https://developer.framera.ai/docs"><img src="https://img.shields.io/badge/docs-developer.framera.ai-d2ff3c?labelColor=0b0b0c" alt="Docs"></a>
  <a href="https://www.postman.com/framera-ai-8225569/framera-ai/collection/60662239-1d27c93f-f556-44f2-b090-8126cdaba95e"><img src="https://run.pstmn.io/button.svg" alt="Run in Postman" height="20"></a>
</p>

# Framera AI for Node.js and TypeScript

**Finished AI films from one API call.** Framera AI turns a prompt into a complete film of up to one minute, with scenes, dialogue, sound and music, in 720p or 1080p. Not a few seconds of raw clip: a finished film, ready to use.

**Highest quality, lowest price.** You pay per request from a prepaid balance, with no plans and no seats, and a request that fails is never charged. See every price at [developer.framera.ai/pricing](https://developer.framera.ai/pricing).

<p align="center">
  <img src="https://raw.githubusercontent.com/framera-ai/framera-node/main/.github/assets/framera-api-products.jpg" alt="Everything you can make with the Framera AI API: films, picture to video, talking avatars, UGC ads, images, voice and audio, swap and image tools" width="100%">
</p>

| What you can make | What it does |
|---|---|
| **Films** | Up to a minute from one prompt, with dialogue, sound and music |
| **Picture to video** | Bring any image to life, with an optional last frame |
| **Talking avatars** | A photo and a script or voice, lips in sync |
| **UGC ads** | Product ads with the script written for you |
| **Images** | Leading image models in one call |
| **Voice and audio** | Text to speech, voice changer and translation |
| **Swap** | Put a person into any video clip |
| **Image tools** | Upscale, remove backgrounds and inpaint |

```bash
npm install @framera/sdk
```

Node 20 or newer. Server-side only: your API key spends your balance, so never put it in browser code.

## Quick start

1. Create an account at [developer.framera.ai](https://developer.framera.ai).
2. Add credits to your balance.
3. Create an API key (**Keys → Create key**).
4. Make a request:

```bash
export FRAMERA_API_KEY=fr_live_...
```

```ts
import { Framera } from '@framera/sdk';

const framera = new Framera(); // reads FRAMERA_API_KEY; or new Framera({ apiKey })

const job = await framera.videos.create({
  model: 'odyssey-1-ultra', // the default
  prompt: 'A lighthouse keeper climbs the stairs at dusk, lights the lamp, and a ship turns towards the shore.',
  durationSeconds: 60,
  resolution: '720p',
  aspectRatio: '16:9',
});

const done = await framera.jobs.wait(job.id);
if (done.status === 'succeeded') console.log(done.outputs[0]?.url, `$${done.price.amount}`);
else console.error(done.error?.message);
```

Every create returns a **job** straight away. Wait for it with `jobs.wait`, or pass a `webhookUrl` (or add a webhook endpoint) and we tell you when it is done.

## Client options

```ts
new Framera({
  apiKey: 'fr_live_...',             // default: process.env.FRAMERA_API_KEY
  baseUrl: 'https://api.framera.ai', // default
  timeoutMs: 60_000,                 // per request
  maxRetries: 2,                     // on 429, 5xx and network errors
  fetch: myFetch,                    // your own fetch, e.g. for a proxy
});
```

## Everything you can call

- `models.list()`  
  `GET /v1/models`: every model by product, its settings and `pricing`
- `quotes.create({ product, operation?, ... })` or `({ product, operation?, body })`  
  `POST /v1/quotes`: the price of any request, without starting it
- `quotes.video({...})`, `quotes.image({...})`  
  `POST /v1/quotes/video`, `/v1/quotes/image` (older shortcuts)
- `videos.create({...})`  
  `POST /v1/videos`: text-to-video or image-to-video
- `avatars.create({...})`  
  `POST /v1/avatars`: a photo that talks
- `ugc.create({...})`  
  `POST /v1/ugc`: a UGC-style product ad, script included
- `images.create({...})`  
  `POST /v1/images`
- `tools.upscale({...})`, `tools.removeBackground({...})`, `tools.inpaint({...})`  
  `POST /v1/tools/upscale`, `/remove-background`, `/inpaint`
- `audio.speech({...})`, `audio.voiceChange({...})`, `audio.translate({...})`  
  `POST /v1/audio/speech`, `/voice-change`, `/translate`
- `swap.create({...})`  
  `POST /v1/swap`: put a person into a video
- `uploads.create({...})`, `uploads.upload(file)`  
  `POST /v1/uploads` + the signed PUT
- `jobs.get(id)`, `jobs.list({...})`, `jobs.wait(id)`, `jobs.cancel(id)`  
  `GET /v1/jobs/:id`, `GET /v1/jobs`, polling, `POST /v1/jobs/:id/cancel`
- `balance.get()`  
  `GET /v1/balance`
- `webhookEndpoints.create/list/get/update/delete/rollSecret`  
  `/v1/webhook-endpoints[/:id][/roll-secret]`
- `events.list({...})`, `events.get(id)`  
  `GET /v1/events`, `GET /v1/events/:id`
- `webhooks.secret()`  
  `GET /v1/webhook-secret`: the account secret for per-request `webhookUrl` deliveries
- `Framera.webhooks.verify(body, header, secret)`  
  checks a webhook and returns the event

Every create also takes `webhookUrl` and `metadata` (up to 20 string values you get back on the job), and a second argument `{ idempotencyKey, signal, timeoutMs, maxRetries }`.

Wherever a request takes a file (`image`, `audio`, `video`, `mask`, references…) pass a public https URL or an `upload_…` id from `uploads.upload`.

## The job object

All products return the same shape, with the settings you sent echoed on it:

```ts
{
  id: '3f6c2a8e-…',          // a UUID
  object: 'job',
  type: 'video',            // video | avatar | ugc | image | tool | audio | swap
  status: 'queued',         // queued | running | succeeded | failed | cancelled
  model: 'odyssey-1-ultra',
  prompt: '…', durationSeconds: 60, resolution: '720p', aspectRatio: '16:9', sound: true,
  price: { amount: 7.37, currency: 'usd' },          // example
  outputs: [{ type: 'video', url: 'https://…', expiresAt: '…' }],
  error: null,              // { code, message } when it failed or was cancelled
  metadata: { orderId: '42' },
  createdAt: '…',
  completedAt: null,
}
```

Some products add their own fields: tool and audio jobs have `operation` (`upscale`, `remove-background`, `inpaint`, `speech`, `voice-change`, `translate`); UGC jobs have `script`; translations have `transcript`, `translation` and `sourceLanguage`; avatars, voice changes, translations and swaps show the measured `durationSeconds`; upscale and inpaint show the picture's `width` and `height`.

`price` is fixed when the job is created, and charged only when it succeeds; a failed or cancelled job costs nothing. `outputs[].url` is a signed link that stays valid for an hour (`expiresAt`). Save the file to your own storage, or call `jobs.get(id)` again for a fresh link.

## Models and prices

```ts
const models = await framera.models.list();
// { object: 'list', video: [...], avatar: [...], ugc: [...], image: [...], tool: [...], audio: [...], swap: [...] }
console.log(models.video[0].pricing.perSecond);        // price per second by resolution
console.log(models.image.map((m) => [m.id, m.pricing.perImage]));
console.log(models.audio.find((m) => m.operation === 'speech')?.voices);
```

Each model's `pricing` says how it is charged: `perSecond` (films and avatars, with `examples`), `perImage` (images and background removal), `byOutputMegapixels` (upscale), `perMegapixel` (inpaint), `per1000Characters` (speech), `perMinute` (voice changer, translation) or per-clip `examples` (swap, UGC). Read prices from here rather than hard-coding them.

Check what a request costs before you start it (a quote only looks up the price; it starts nothing). `quotes.create` takes the same body as the create plus `product`, and `operation` for tools and audio:

```ts
const quote = await framera.quotes.create({ product: 'video', prompt: 'A lighthouse at dusk', durationSeconds: 60, resolution: '720p' });
// { object: 'quote', product: 'video', model: 'odyssey-1-ultra', price: { amount: 7.37, currency: 'usd' } }

await framera.quotes.create({ product: 'image', model: 'nano-banana-pro', prompt: 'a poster', size: '1k', count: 2 });
await framera.quotes.create({ product: 'tool', operation: 'upscale', image: 'upload_…', factor: 4 });
await framera.quotes.create({ product: 'audio', operation: 'speech', text: 'Hello there!' });

// A UGC create has its own `product` field, so pass its body as `body`:
await framera.quotes.create({ product: 'ugc', body: { product: { name: 'Cloud Mug', images: ['upload_…'] }, durationSeconds: 30 } });
```

Either way the SDK sends `{ product, operation?, body: { ...createBody } }`; `body` works for every product.

To price a file before you have uploaded it, add its size: `durationSeconds` for an avatar from `audio`, a voice change, a translation or a swap, and `width` / `height` for an upscale or inpaint.

## Videos

Odyssey 1 Ultra (`odyssey-1-ultra`) makes films from 5 to 60 seconds, in steps of 5.

```ts
// text to video
await framera.videos.create({
  prompt: 'Two friends argue about the last slice of pizza on a rooftop at night.',
  durationSeconds: 60,
  resolution: '720p',       // '480p', '720p' (default) or '1080p'
  aspectRatio: '9:16',      // '16:9' (default), '9:16', '1:1', '21:9', '4:3', '3:4'
  sound: true,              // dialogue, sound effects and music (default)
});

// a film from text with references: people, things and places to keep, clips and voices
await framera.videos.create({
  prompt: 'Mia walks into the cafe and orders her usual.',
  durationSeconds: 30,
  references: {
    images: [{ image: 'upload_…', kind: 'person', name: 'Mia' }, 'https://example.com/cafe.jpg'], // up to 4
    clips: ['upload_…'],                                                                          // up to 3
    voices: [{ audio: 'upload_…', name: 'Mia' }],                                                 // up to 3
  },
});

// image to video, with a closing picture (up to 15 s)
const opening = await framera.uploads.upload('./opening.png');
await framera.videos.create({
  prompt: 'The camera pushes in as she turns and smiles.',
  durationSeconds: 10,
  image: opening.id,
  endImage: 'https://example.com/closing.png',
});
```

## Avatars

A photo that talks: send `script` (read in `voice`), or your own `audio`.

```ts
await framera.avatars.create({
  image: 'https://example.com/presenter.jpg',
  script: 'Welcome to our spring collection.',   // up to about 60 seconds of speech
  voice: 'English_expressive_narrator',           // the default; voices are in models.list()
  language: 'en',
  resolution: '1080p',     // '720p' (default) or '1080p'
  music: true,
});

await framera.avatars.create({ image: 'upload_…', audio: 'upload_…' });
```

The video keeps the photo's shape. Avatars are billed for at least 10 seconds.

## UGC ads

Give us the product and a brief; we write the script (or use yours) and a presenter reads it. The job carries the `script`.

```ts
const ad = await framera.ugc.create({
  product: { name: 'Cloud Mug', description: 'Keeps coffee hot all morning', images: ['https://example.com/mug.jpg'] }, // 1 to 4 images
  brief: 'Cosy morning routine, aimed at remote workers',
  avatar: 'https://example.com/presenter.jpg', // with a presenter: a talking ad
  durationSeconds: 30,      // 15 (default) or 30
  aspectRatio: '9:16',      // the default
  resolution: '720p',       // or '1080p'
  // script and voice are optional
});
console.log(ad.script);
```

Without `avatar`, the ad is a video made from your first product picture.

## Images

```ts
await framera.images.create({
  model: 'nano-banana-pro',
  prompt: 'A neon-lit ramen bar in the rain',
  size: '2k',               // '1k' (default), '2k' or '4k', as the model supports
  aspectRatio: '16:9',      // '1:1' (default), '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'
  count: 2,                 // 1 to 4
  references: ['https://example.com/style.jpg'],
});
```

## Tools

```ts
await framera.tools.upscale({ image: 'upload_…', factor: 4 });          // 2 (default) or 4
await framera.tools.removeBackground({ image: 'https://example.com/shoe.jpg' });
await framera.tools.inpaint({ image: 'upload_…', mask: 'upload_…', prompt: 'a red scarf', count: 2 });
```

## Audio

```ts
await framera.audio.speech({ text: 'Hello there!', voice: 'English_expressive_narrator', language: 'en', emotion: 'happy', speed: 1.1 });
await framera.audio.voiceChange({ audio: 'upload_…', voice: 'Rachel' });         // a voice from the voice changer's list
await framera.audio.translate({ video: 'upload_…', targetLanguage: 'es' });      // or { audio, targetLanguage, voice? }
```

A translation gives you the translated speech as audio, plus `transcript` and `translation` on the job.

## Swap

```ts
await framera.swap.create({ video: 'upload_…', image: 'https://example.com/person.jpg' }); // a clip of 3 to 14 seconds
```

## Uploads

`uploads.upload` reserves an upload, PUTs the bytes to the signed URL and gives you back the upload. Pass `upload.id` wherever a request takes a file.

```ts
const fromPath = await framera.uploads.upload('./face.jpg');                         // a local path
const fromBuffer = await framera.uploads.upload(buffer, { filename: 'voice.wav' });  // Buffer, Uint8Array, ArrayBuffer
const fromBlob = await framera.uploads.upload(file);                                 // Blob or File
// options: { filename, contentType, signal }; the content type is guessed from the name when you leave it out
```

Files: JPEG, PNG, WebP; MP3, WAV, M4A, AAC; MP4 and MOV. Up to 10 MB, videos up to 50 MB.

In two steps yourself (the PUT must carry exactly the `contentType` and `size` you reserved):

```ts
const up = await framera.uploads.create({ filename: 'clip.mp4', contentType: 'video/mp4', size: bytes.byteLength });
// { id: 'upload_…', object: 'upload', uploadUrl, expiresAt, contentType: 'video/mp4', size }
await fetch(up.uploadUrl, { method: 'PUT', headers: { 'Content-Type': up.contentType, 'Content-Length': String(up.size) }, body: bytes });
```

## Jobs

```ts
const job = await framera.jobs.get('3f6c2a8e-…');

// one page (newest first)
const page = await framera.jobs.list({ limit: 20, type: 'video', status: 'succeeded' });
page.data; page.hasMore;

// every job, page after page (starting_after is handled for you)
for await (const job of framera.jobs.list({ type: 'avatar' })) {
  console.log(job.id, job.price.amount);
}
const recent = await framera.jobs.list({ limit: 50 }).toArray(200);

// wait for one to finish
const done = await framera.jobs.wait(job.id, {
  intervalMs: 5_000,          // at least 1 s
  timeoutMs: 30 * 60_000,     // default one hour, then WaitTimeoutError
  onUpdate: (j) => console.log(j.status),
  signal: controller.signal,
});

// cancel while it is still queued; once it runs you get a JobNotCancellableError
await framera.jobs.cancel(job.id);
```

## Balance

```ts
const balance = await framera.balance.get();
// { object: 'balance', available: 42.5, held: 7.37, currency: 'usd', autoRecharge: { enabled: true, threshold: 10, amount: 50 } }
```

`held` is money set aside for jobs that are still running. It is charged when a job succeeds and released when it fails or is cancelled. Top up and set auto-recharge in the console.

## Webhooks

Films take minutes, so rather than waiting, let us call you. Add an endpoint once (with a key that has the `all` permission):

```ts
const endpoint = await framera.webhookEndpoints.create({
  url: 'https://your-app.com/framera-webhook',
  events: ['job.succeeded', 'job.failed', 'job.cancelled', 'balance.low'], // default ['*']: everything
  description: 'Production',
});
console.log(endpoint.secret); // whsec_…: shown only now and when you roll it

await framera.webhookEndpoints.list();
await framera.webhookEndpoints.get(endpoint.id);
await framera.webhookEndpoints.update(endpoint.id, { events: ['*'], disabled: true });
await framera.webhookEndpoints.rollSecret(endpoint.id); // a new secret; the old one stops working
await framera.webhookEndpoints.delete(endpoint.id);     // { id, object: 'webhook_endpoint', deleted: true }
```

Or pass `webhookUrl` on a single create; those deliveries are signed with the account secret from `framera.webhooks.secret()`.

Each delivery is an event. Event types: `job.succeeded`, `job.failed`, `job.cancelled`, `balance.low`, `balance.topped_up`, `balance.recharge_failed` (and `webhook.test` from the console).

```json
{ "id": "evt_…", "object": "event", "type": "job.succeeded", "createdAt": "…", "data": { "id": "…", "object": "job", "status": "succeeded", "outputs": [ … ] } }
```

Verify it against the **raw** body. The `Framera-Signature` header is `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`:

```ts
import express from 'express';
import { Framera, FrameraWebhookError } from '@framera/sdk';

app.post('/framera-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = Framera.webhooks.verify(req.body, req.header('Framera-Signature'), process.env.FRAMERA_WEBHOOK_SECRET!);
    if (event.type === 'job.succeeded') saveVideo(event.data.metadata.orderId, event.data.outputs[0]?.url);
    res.sendStatus(200);
  } catch (err) {
    if (err instanceof FrameraWebhookError) return res.sendStatus(400);
    throw err;
  }
});
```

Signatures more than 5 minutes old (or ahead) are refused; a fourth argument changes that (`verify(body, header, secret, 600)`). `Framera.webhooks.sign(body, secret)` builds a header for testing your handler. Answer with any 2xx. When your endpoint is down or answers otherwise, we retry after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours.

### Events

The same events are kept for you to read back:

```ts
const latest = await framera.events.list({ limit: 10, type: 'job.failed' });
for await (const event of framera.events.list()) console.log(event.type);
const event = await framera.events.get('evt_…');
```

## Errors

Every failed call throws a `FrameraError` (or a subclass) with `status`, `code`, `message` and `details` (`null` when there are none):

- **`InvalidRequestError`**: status 400, code `invalid_request`  
  Fix the request: `message` says what, `details.issues` lists the fields
- **`AuthenticationError`**: status 401, code `unauthorized`  
  Check the key (also thrown as `missing_api_key` when none is set)
- **`InsufficientBalanceError`**: status 402, code `insufficient_balance`  
  Top up or turn on auto-recharge; `details` has `required` and `available`
- **`PermissionDeniedError`**: status 403, code `permission_denied`  
  `err.reason`: `key_permission`, `key_monthly_limit`, `monthly_limit` or `ip_not_allowed`
- **`NotFoundError`**: status 404, code `not_found`  
  No such job, endpoint or event on your account
- **`IdempotencyConflictError` (a `ConflictError`)**: status 409, code `idempotency_conflict`  
  The key was used before with a different request, or that request is still running
- **`JobNotCancellableError` (a `ConflictError`)**: status 409, code `job_not_cancellable`  
  The job is no longer queued
- **`ContentRefusedError`**: status 422, code `content_refused`  
  The request breaks the use rules
- **`RateLimitError`**: status 429, code `rate_limited`  
  Slow down; `err.retryAfter` is in seconds
- **`ModelPausedError`**: status 503, code `model_paused`  
  Try again shortly or pick another model
- **`ServerError`**: status 500, 503, code `server_error`  
  A problem on our side, safe to retry
- **`APIConnectionError` / `APITimeoutError`**: status 0, code `network_error` / `timeout`  
  No answer came back
- **`WaitTimeoutError`**: status 0, code `wait_timeout`  
  `jobs.wait` gave up; `err.details.job` is the last state

```ts
import { InsufficientBalanceError, ContentRefusedError, PermissionDeniedError } from '@framera/sdk';

try {
  await framera.videos.create({ … });
} catch (err) {
  if (err instanceof InsufficientBalanceError) notifyBilling();
  else if (err instanceof PermissionDeniedError && err.reason === 'monthly_limit') pauseUntilNextMonth();
  else if (err instanceof ContentRefusedError) askForAnotherPrompt();
  else throw err;
}
```

## Retries and idempotency

The SDK retries rate limits (429), server errors (5xx) and network failures, twice by default, with exponential backoff and jitter. When the API sends `Retry-After`, the SDK waits exactly that long. Other errors are never retried. Calls that are not safe to repeat (creating a webhook endpoint, rolling its secret) are retried only on 429.

Every create carries an `Idempotency-Key`, so a retry never starts or charges for a second job. To make your own retries safe across restarts, pass a key you store:

```ts
await framera.videos.create({ … }, { idempotencyKey: `order-${order.id}` });
```

The same key with the same request returns the first job; the same key with a different request is an `IdempotencyConflictError`.

Rate limits: 120 requests a minute and 20 new jobs a minute per key. Every answer carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`.

## Use rules

Content made through the API follows the [Framera terms](https://framera.ai/legal/terms), and the apps you build on it must pass these rules on to your users. No sexual content, no terrorist propaganda, no self-harm content, and no real people shown in a sexual or deceptive way.

## Licence

MIT
