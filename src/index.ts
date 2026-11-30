/**
 * Framera SDK — make AI films, avatar videos, UGC ads, images, audio and more from your own app.
 *
 *   import { Framera } from '@framera/sdk';
 *   const framera = new Framera(); // reads FRAMERA_API_KEY
 *   const job = await framera.videos.create({ prompt: '…', durationSeconds: 30 });
 *   const done = await framera.jobs.wait(job.id);
 *   console.log(done.price.amount, done.outputs[0]?.url);
 *
 * Server-side only: your API key spends your Framera balance, so never ship it to a browser.
 */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const DEFAULT_BASE_URL = 'https://api.framera.ai';
export const VERSION = '1.0.0';

/* ================================================================== shared types */

export type Product = 'video' | 'avatar' | 'ugc' | 'image' | 'tool' | 'audio' | 'swap';
export type JobType = Product;
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type ToolOperation = 'upscale' | 'remove-background' | 'inpaint';
export type AudioOperation = 'speech' | 'voice-change' | 'translate';
export type Operation = ToolOperation | AudioOperation;

export type VideoResolution = '480p' | '720p' | '1080p';
/** Kept from 0.1: the video resolutions. */
export type Resolution = VideoResolution;
export type AvatarResolution = '720p' | '1080p';
/** Video, avatar and UGC shapes. */
export type AspectRatio = '16:9' | '9:16' | '1:1' | '21:9' | '4:3' | '3:4';
export type ImageAspectRatio = '1:1' | '4:3' | '3:4' | '16:9' | '9:16' | '3:2' | '2:3';
export type ImageSize = '1k' | '2k' | '4k';
export type Emotion = 'happy' | 'sad' | 'angry' | 'fearful' | 'disgusted' | 'surprised' | 'calm';

/** A public https URL, or the id of a file you sent with `uploads.upload` (`upload_…`). */
export type FileInput = string;

export interface Price {
  /** US dollars, e.g. 7.85. */
  amount: number;
  currency: 'usd';
}

export interface Output {
  type: 'video' | 'image' | 'audio';
  /** A signed link, valid until `expiresAt` (an hour). Fetch the job again for a fresh one. */
  url: string | null;
  /** When `url` stops working. */
  expiresAt: string | null;
}

export interface JobError {
  /** e.g. `generation_failed`, `content_refused`, `invalid_input`, `cancelled`. */
  code: string;
  message: string;
}

/**
 * Every product returns the same job object, with the settings you sent echoed on it.
 * Job ids are UUIDs.
 */
export interface Job {
  id: string;
  object: 'job';
  type: JobType;
  status: JobStatus;
  model: string;
  /** Fixed when the job is created; charged only if it succeeds. */
  price: Price;
  outputs: Output[];
  error: JobError | null;
  metadata: Record<string, string>;
  createdAt: string;
  completedAt: string | null;
  /** Tool and audio jobs: which one. */
  operation?: Operation;
  prompt?: string;
  /** Films: what you asked for. Avatars, voice changes, translations and swaps: the measured length. */
  durationSeconds?: number;
  resolution?: string;
  aspectRatio?: string;
  /** Upscale and inpaint: the input picture's size. */
  width?: number;
  height?: number;
  /** UGC jobs: the script we wrote (or the one you sent). */
  script?: string;
  /** Translate jobs. */
  transcript?: string;
  translation?: string;
  sourceLanguage?: string;
  [setting: string]: unknown;
}

export interface ListPage<T> {
  object: 'list';
  data: T[];
  hasMore: boolean;
}

/* ---------------------------------------------------------------- prices in GET /v1/models */

export interface VideoPricing {
  currency: 'usd';
  unit: 'second';
  perSecond: Record<VideoResolution, number>;
  billedPer: string;
  examples: { durationSeconds: number; resolution: VideoResolution; amount: number }[];
}

export interface AvatarPricing {
  currency: 'usd';
  unit: 'second';
  perSecond: Record<AvatarResolution, number>;
  minBilledSeconds: number;
  /** The extra price when `music` is on. */
  musicAddOn: number;
  examples: { durationSeconds: number; resolution: AvatarResolution; amount: number }[];
}

export interface UgcPricing {
  currency: 'usd';
  unit: 'ad';
  examples: { durationSeconds: number; resolution: AvatarResolution; amount: number }[];
}

export interface ImagePricing {
  currency: 'usd';
  unit: 'image';
  /** Price per image, by size. */
  perImage: Partial<Record<ImageSize, number>>;
}

export interface UpscalePricing {
  currency: 'usd';
  unit: 'image';
  byOutputMegapixels: { upToMegapixels: number; amount: number }[];
}

export interface RemoveBackgroundPricing {
  currency: 'usd';
  unit: 'image';
  perImage: number;
}

export interface InpaintPricing {
  currency: 'usd';
  unit: 'megapixel per image';
  perMegapixel: number;
}

export interface SpeechPricing {
  currency: 'usd';
  unit: '1000 characters';
  per1000Characters: number;
}

export interface VoiceChangePricing {
  currency: 'usd';
  unit: 'started minute';
  perMinute: number;
}

export interface TranslatePricing {
  currency: 'usd';
  unit: 'minute';
  perMinute: number;
}

export interface SwapPricing {
  currency: 'usd';
  unit: 'clip';
  examples: { durationSeconds: number; amount: number }[];
}

export type ModelPricing =
  | VideoPricing
  | AvatarPricing
  | UgcPricing
  | ImagePricing
  | UpscalePricing
  | RemoveBackgroundPricing
  | InpaintPricing
  | SpeechPricing
  | VoiceChangePricing
  | TranslatePricing
  | SwapPricing;

/* ---------------------------------------------------------------- models */

export interface Model {
  id: string;
  object: 'model';
  type: Product;
  name: string;
  /** On models that can be paused (video, avatar, image, tool). */
  paused?: boolean;
  pricing: ModelPricing;
  [key: string]: unknown;
}

export interface VideoModel extends Model {
  type: 'video';
  modes: ('text-to-video' | 'image-to-video')[];
  resolutions: VideoResolution[];
  aspectRatios: AspectRatio[];
  durations: number[];
  maxDurationSeconds: number;
  endImageMaxSeconds: number;
  sound: boolean;
  /** How many of each reference a film from text takes. */
  references: { images: number; clips: number; voices: number };
  paused: boolean;
  pricing: VideoPricing;
}

export interface AvatarModel extends Model {
  type: 'avatar';
  resolutions: AvatarResolution[];
  maxDurationSeconds: number;
  minBilledSeconds: number;
  music: boolean;
  paused: boolean;
  pricing: AvatarPricing;
}

export interface UgcModel extends Model {
  type: 'ugc';
  durations: number[];
  resolutions: AvatarResolution[];
  pricing: UgcPricing;
}

export interface ImageModel extends Model {
  type: 'image';
  sizes: ImageSize[];
  aspectRatios: ImageAspectRatio[];
  maxCount: number;
  maxReferences: number;
  paused: boolean;
  pricing: ImagePricing;
}

export interface ToolModel extends Model {
  id: ToolOperation;
  type: 'tool';
  /** Upscale only. */
  factors?: number[];
  /** Inpaint only. */
  maxCount?: number;
  paused: boolean;
  pricing: UpscalePricing | RemoveBackgroundPricing | InpaintPricing;
}

export interface SpeechModel extends Model {
  type: 'audio';
  operation: 'speech';
  maxCharacters: number;
  emotions: Emotion[];
  voices: { id: string; name: string; language: string }[];
  pricing: SpeechPricing;
}

export interface VoiceChangeModel extends Model {
  type: 'audio';
  operation: 'voice-change';
  maxDurationSeconds: number;
  voices: { id: string; name: string; description: string }[];
  pricing: VoiceChangePricing;
}

export interface TranslateModel extends Model {
  type: 'audio';
  operation: 'translate';
  maxDurationSeconds: number;
  languages: { code: string; name: string }[];
  pricing: TranslatePricing;
}

export type AudioModel = SpeechModel | VoiceChangeModel | TranslateModel;

export interface SwapModel extends Model {
  type: 'swap';
  minDurationSeconds: number;
  maxDurationSeconds: number;
  pricing: SwapPricing;
}

/** `GET /v1/models`: every product's models, grouped by product. */
export interface ModelList {
  object: 'list';
  video: VideoModel[];
  avatar: AvatarModel[];
  ugc: UgcModel[];
  image: ImageModel[];
  tool: ToolModel[];
  audio: AudioModel[];
  swap: SwapModel[];
}

/* ---------------------------------------------------------------- quotes, balance, uploads */

export interface Quote {
  object: 'quote';
  product: Product;
  model: string;
  /** Tool and audio quotes. */
  operation?: Operation;
  price: Price;
}

/** The older `POST /v1/quotes/video` and `/v1/quotes/image` answers. */
export interface LegacyQuote {
  object: 'quote';
  type: 'video' | 'image';
  product: 'video' | 'image';
  model: string;
  price: Price;
  /** framera.ai credits (not used by API prices). */
  credits: number;
  [key: string]: unknown;
}

export interface Balance {
  object: 'balance';
  /** US dollars you can spend now. */
  available: number;
  /** US dollars held for jobs that are still running. */
  held: number;
  currency: 'usd';
  autoRecharge: { enabled: boolean; threshold: number; amount: number };
}

export interface Upload {
  id: string;
  object: 'upload';
  /** Signed URL: PUT the file bytes here with exactly this `contentType` and `size` (Content-Length). */
  uploadUrl: string;
  expiresAt: string;
  contentType: string;
  size: number;
}

/* ---------------------------------------------------------------- webhooks and events */

export type EventType =
  | 'job.succeeded'
  | 'job.failed'
  | 'job.cancelled'
  | 'balance.low'
  | 'balance.topped_up'
  | 'balance.recharge_failed'
  | 'webhook.test';

export interface WebhookEndpoint {
  id: string;
  object: 'webhook_endpoint';
  url: string;
  /** Event types, or `['*']` for all. */
  events: (EventType | '*')[];
  description: string | null;
  disabled: boolean;
  createdAt: string;
  /** The `whsec_…` secret, only in the answer to `create` and `rollSecret`. */
  secret?: string;
}

export interface DeletedObject {
  id: string;
  object: string;
  deleted: true;
}

export interface FrameraEvent<T = Job | Record<string, unknown>> {
  id: string;
  object: 'event';
  type: EventType;
  createdAt: string;
  data: T;
}

/** A webhook delivery for a finished job. */
export type WebhookEvent = FrameraEvent<Job>;

/* ================================================================== params */

interface CommonCreateParams {
  /** An https URL we POST the job's events to (signed with the account secret; see `Framera.webhooks.verify`). */
  webhookUrl?: string;
  /** Up to 20 string values you want back with the job, e.g. your order id. */
  metadata?: Record<string, string>;
}

/** A reference picture: a file, or a file with what it shows. */
export type ReferenceImage = FileInput | { image: FileInput; kind?: 'person' | 'object' | 'place'; name?: string };
/** A reference voice: a file, or a file with a name. */
export type ReferenceVoice = FileInput | { audio: FileInput; name?: string };

/** References are for films from text only. */
export interface VideoReferences {
  /** Up to 4. */
  images?: ReferenceImage[];
  /** Up to 3. */
  clips?: FileInput[];
  /** Up to 3. */
  voices?: ReferenceVoice[];
}

export interface CreateVideoParams extends CommonCreateParams {
  /** Default and only video model: "odyssey-1-ultra". */
  model?: string;
  /** What happens in the film: subject, setting, action, mood, dialogue. */
  prompt: string;
  /** 5 to 60, in steps of 5 (`models.list()` has the exact list). */
  durationSeconds: number;
  /** Default "720p". */
  resolution?: VideoResolution;
  /** Default "16:9". */
  aspectRatio?: AspectRatio;
  /** Dialogue, sound effects and music. Default true. */
  sound?: boolean;
  /** Opening picture: makes it image-to-video. */
  image?: FileInput;
  /** Closing picture: needs `image`, up to 15 s. */
  endImage?: FileInput;
  references?: VideoReferences;
}

export interface CreateAvatarParams extends CommonCreateParams {
  model?: 'odyssey-avatar';
  /** The person (a photo). */
  image: FileInput;
  /** What they say, read in `voice`. Send `script` (+ `voice`), or `audio`. */
  script?: string;
  /** A voice id. Default "English_expressive_narrator". */
  voice?: string;
  /** A recording they lip-sync to, instead of `script`. */
  audio?: FileInput;
  language?: string;
  /** Default "720p". */
  resolution?: AvatarResolution;
  /** Background music under the voice. Default false. */
  music?: boolean;
  /** Echoed back; the video keeps the photo's shape. */
  aspectRatio?: AspectRatio;
  /** Quotes: the audio's length, to price `audio` without reading it. */
  durationSeconds?: number;
}

export interface UgcProduct {
  name: string;
  description?: string;
  /** One to four product pictures. */
  images: FileInput[];
}

export interface CreateUgcParams extends CommonCreateParams {
  product: UgcProduct;
  /** What the ad should get across. */
  brief?: string;
  /** Your own script; we write one when you leave it out (and you pay nothing for it when you send it). */
  script?: string;
  /** The presenter (a photo). With it the ad is a talking ad; without it, a video of `product.images[0]`. */
  avatar?: FileInput;
  voice?: string;
  /** 15 (default) or 30. */
  durationSeconds?: 15 | 30;
  /** Default "720p". */
  resolution?: AvatarResolution;
  /** Default "9:16". */
  aspectRatio?: AspectRatio;
}

export interface CreateImageParams extends CommonCreateParams {
  /** An image model id from `models.list()`, e.g. "nano-banana-pro". */
  model: string;
  prompt: string;
  /** Default "1k" (what the model supports). */
  size?: ImageSize;
  /** Default "1:1". */
  aspectRatio?: ImageAspectRatio;
  /** One to four images. Default 1. */
  count?: number;
  /** Pictures to follow: style, product, person (up to 8). */
  references?: FileInput[];
}

export interface UpscaleParams extends CommonCreateParams {
  image: FileInput;
  /** 2 (default) or 4. */
  factor?: 2 | 4;
  /** Quotes: the picture's size, to price it without reading it. */
  width?: number;
  height?: number;
}

export interface RemoveBackgroundParams extends CommonCreateParams {
  image: FileInput;
}

export interface InpaintParams extends CommonCreateParams {
  image: FileInput;
  /** White where the picture should change. */
  mask: FileInput;
  prompt: string;
  /** One to four. Default 1. */
  count?: number;
  /** Quotes: the picture's size, to price it without reading it. */
  width?: number;
  height?: number;
}

export interface SpeechParams extends CommonCreateParams {
  text: string;
  /** A voice id from `models.list()`. Default "English_expressive_narrator". */
  voice?: string;
  language?: string;
  emotion?: Emotion;
  /** 0.5 to 2. */
  speed?: number;
}

export interface VoiceChangeParams extends CommonCreateParams {
  audio: FileInput;
  /** A voice id from the voice changer's list in `models.list()`. */
  voice: string;
  /** Quotes: the recording's length. */
  durationSeconds?: number;
}

export interface TranslateParams extends CommonCreateParams {
  /** Send `audio` or `video` (a video is transcribed; the result is the translated speech as audio). */
  audio?: FileInput;
  video?: FileInput;
  /** A language code from `models.list()`, e.g. "es". */
  targetLanguage: string;
  /** Default: a voice of the target language. */
  voice?: string;
  /** Quotes: the recording's length. */
  durationSeconds?: number;
}

export interface SwapParams extends CommonCreateParams {
  /** A clip of 3 to 14 seconds. */
  video: FileInput;
  /** The person to put in. */
  image: FileInput;
  /** Quotes: the clip's length. */
  durationSeconds?: number;
}

/**
 * `POST /v1/quotes`: `product` (and `operation` for tools and audio) with the matching create's
 * body, either spread beside them or as `body`. A UGC create has its own `product` field, so a
 * UGC quote always passes `body`. Either way the SDK sends `{ product, operation?, body }`.
 */
export type QuoteParams =
  | ({ product: 'video' } & CreateVideoParams)
  | ({ product: 'avatar' } & CreateAvatarParams)
  | { product: 'ugc'; body: CreateUgcParams }
  | ({ product: 'image' } & CreateImageParams)
  | ({ product: 'tool'; operation: 'upscale' } & UpscaleParams)
  | ({ product: 'tool'; operation: 'remove-background' } & RemoveBackgroundParams)
  | ({ product: 'tool'; operation: 'inpaint' } & InpaintParams)
  | ({ product: 'audio'; operation: 'speech' } & SpeechParams)
  | ({ product: 'audio'; operation: 'voice-change' } & VoiceChangeParams)
  | ({ product: 'audio'; operation: 'translate' } & TranslateParams)
  | ({ product: 'swap' } & SwapParams)
  | { product: 'video'; body: CreateVideoParams }
  | { product: 'avatar'; body: CreateAvatarParams }
  | { product: 'image'; body: CreateImageParams }
  | { product: 'tool'; operation: 'upscale'; body: UpscaleParams }
  | { product: 'tool'; operation: 'remove-background'; body: RemoveBackgroundParams }
  | { product: 'tool'; operation: 'inpaint'; body: InpaintParams }
  | { product: 'audio'; operation: 'speech'; body: SpeechParams }
  | { product: 'audio'; operation: 'voice-change'; body: VoiceChangeParams }
  | { product: 'audio'; operation: 'translate'; body: TranslateParams }
  | { product: 'swap'; body: SwapParams };

/** What `quotes.create` sends: the create body nested under `body`. */
function quoteWireBody(params: QuoteParams): Record<string, unknown> {
  const { product, operation, body, ...rest } = params as { product: Product; operation?: Operation; body?: object } & Record<string, unknown>;
  // With `body` given, anything else beside it goes as it is (the API answers 400 to both at once).
  const nested = stripUndefined(body ?? rest);
  return stripUndefined({ product, operation, body: nested, ...(body ? stripUndefined(rest) : {}) });
}

export interface LegacyVideoQuoteParams {
  model?: string;
  durationSeconds: number;
  resolution?: VideoResolution;
  sound?: boolean;
}

export interface LegacyImageQuoteParams {
  model: string;
  size?: ImageSize;
  count?: number;
}

export interface ListJobsParams {
  /** Page size, 1–100 (default 20). */
  limit?: number;
  /** A job id: list the jobs after it. */
  startingAfter?: string;
  type?: JobType;
  status?: JobStatus;
}

export interface ListEventsParams {
  /** Page size, 1–100 (default 20). */
  limit?: number;
  /** An event id: list the events after it. */
  startingAfter?: string;
  type?: EventType;
}

export interface CreateWebhookEndpointParams {
  /** A public https URL. */
  url: string;
  /** Default `['*']`: every event. */
  events?: (EventType | '*')[];
  description?: string;
}

export interface UpdateWebhookEndpointParams {
  url?: string;
  events?: (EventType | '*')[];
  /** null clears it. */
  description?: string | null;
  disabled?: boolean;
}

export interface RequestOptions {
  /**
   * Makes a create safe to retry: the same key returns the first job instead of starting
   * (and charging for) a second. The SDK sets a random one on every create when you don't.
   */
  idempotencyKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface WaitOptions {
  /** Time between polls. Default 5 s, at least 1 s. */
  intervalMs?: number;
  /** Give up after this long. Default one hour. */
  timeoutMs?: number;
  signal?: AbortSignal;
  onUpdate?: (job: Job) => void;
}

export interface UploadFileOptions {
  /** Defaults to the file's own name, or "upload". */
  filename?: string;
  /** Defaults to the Blob type, or a guess from the file name. */
  contentType?: string;
  signal?: AbortSignal;
}

export interface FrameraOptions {
  /** Defaults to the FRAMERA_API_KEY environment variable. `fr_live_…`. */
  apiKey?: string;
  /** Defaults to https://api.framera.ai. */
  baseUrl?: string;
  /** Per-request timeout. Default 60 seconds. */
  timeoutMs?: number;
  /** Retries on rate limits, server errors and network failures. Default 2. */
  maxRetries?: number;
  /** Your own fetch, e.g. for proxies or tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

/* ================================================================== errors */

export type ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'insufficient_balance'
  | 'permission_denied'
  | 'not_found'
  | 'idempotency_conflict'
  | 'job_not_cancellable'
  | 'content_refused'
  | 'rate_limited'
  | 'model_paused'
  | 'server_error'
  | 'network_error'
  | 'timeout'
  | 'wait_timeout'
  | 'missing_api_key'
  | (string & {});

/** Why a 403 `permission_denied` happened (`details.reason`). */
export type PermissionDeniedReason = 'key_monthly_limit' | 'monthly_limit' | 'key_permission' | 'ip_not_allowed';

/** Retry-After as milliseconds (seconds or an HTTP date), or null. */
function retryAfterMs(headers: Headers | undefined): number | null {
  const raw = headers?.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(raw);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

export class FrameraError extends Error {
  /** HTTP status, or 0 when no answer came back. */
  readonly status: number;
  readonly code: ErrorCode;
  /** What the API sent in `error.details`; null when it sent nothing. */
  readonly details: unknown;
  readonly headers: Headers | undefined;

  constructor(status: number, code: ErrorCode, message: string, details: unknown = null, headers?: Headers) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details ?? null;
    this.headers = headers;
  }
}

/** 400 `invalid_request`: `message` says what to fix; `details.issues` lists bad fields. */
export class InvalidRequestError extends FrameraError {}
/** 401 `unauthorized`: missing, wrong or revoked key. */
export class AuthenticationError extends FrameraError {}
/** 402 `insufficient_balance`: top up or turn on auto-recharge. `details` has `required`, `available`, `currency`. */
export class InsufficientBalanceError extends FrameraError {}
/** 403 `permission_denied`: the key lacks the permission, a monthly limit was hit, or the IP is not allowed. */
export class PermissionDeniedError extends FrameraError {
  /** `details.reason`: key_monthly_limit, monthly_limit, key_permission or ip_not_allowed. */
  get reason(): PermissionDeniedReason | null {
    const reason = (this.details as { reason?: unknown } | null)?.reason;
    return typeof reason === 'string' ? (reason as PermissionDeniedReason) : null;
  }
}
/** 404 `not_found`. */
export class NotFoundError extends FrameraError {}
/** 409: the request conflicts with the current state. */
export class ConflictError extends FrameraError {}
/** 409 `idempotency_conflict`: the key was used before with a different request (or that request is still running). */
export class IdempotencyConflictError extends ConflictError {}
/** 409 `job_not_cancellable`: only a queued job can be cancelled. */
export class JobNotCancellableError extends ConflictError {}
/** 422 `content_refused`: the request breaks the use rules. */
export class ContentRefusedError extends FrameraError {}
/** 429 `rate_limited`. */
export class RateLimitError extends FrameraError {
  /** Seconds the API asked us to wait (Retry-After), or null. */
  get retryAfter(): number | null {
    const ms = retryAfterMs(this.headers);
    return ms === null ? null : ms / 1000;
  }
}
/** 503 `model_paused`: try again in a moment or pick another model. */
export class ModelPausedError extends FrameraError {}
/** 500/503 `server_error`: a problem on our side, safe to retry. */
export class ServerError extends FrameraError {}
/** No answer: DNS, connection or TLS failure. */
export class APIConnectionError extends FrameraError {}
/** The request took longer than `timeoutMs`. */
export class APITimeoutError extends APIConnectionError {}
/** `jobs.wait` gave up before the job finished. `details.job` is the last state seen. */
export class WaitTimeoutError extends FrameraError {}

type ErrorClass = new (...args: ConstructorParameters<typeof FrameraError>) => FrameraError;

const ERROR_BY_CODE: Record<string, ErrorClass> = {
  invalid_request: InvalidRequestError,
  unauthorized: AuthenticationError,
  insufficient_balance: InsufficientBalanceError,
  permission_denied: PermissionDeniedError,
  not_found: NotFoundError,
  idempotency_conflict: IdempotencyConflictError,
  job_not_cancellable: JobNotCancellableError,
  content_refused: ContentRefusedError,
  rate_limited: RateLimitError,
  model_paused: ModelPausedError,
  server_error: ServerError,
};

const ERROR_BY_STATUS: Record<number, ErrorClass> = {
  400: InvalidRequestError,
  401: AuthenticationError,
  402: InsufficientBalanceError,
  403: PermissionDeniedError,
  404: NotFoundError,
  409: ConflictError,
  422: ContentRefusedError,
  429: RateLimitError,
};

/** Builds the right FrameraError subclass for an API error answer (by code, then by status). */
export function makeError(status: number, code: string | undefined, message: string, details: unknown = null, headers?: Headers): FrameraError {
  const finalCode = code ?? (status >= 500 ? 'server_error' : `http_${status}`);
  const Cls = (code ? ERROR_BY_CODE[code] : undefined) ?? ERROR_BY_STATUS[status] ?? (status >= 500 ? ServerError : FrameraError);
  return new Cls(status, finalCode, message, details ?? null, headers);
}

export class FrameraWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FrameraWebhookError';
  }
}
/** Same class, under the name the Python SDK uses. */
export { FrameraWebhookError as WebhookVerificationError };

/* ================================================================== webhooks */

/**
 * Checks a webhook's `Framera-Signature: t=<unix seconds>,v1=<hex>` header against the raw request
 * body and returns the event. v1 = hex(HMAC-SHA256(secret, `${t}.${body}`)). Use the raw body exactly
 * as received (not re-serialised JSON). The check is the server's own (developer/webhooks.ts
 * `verifySignature`): the last `t` and `v1` in the header count, and a timestamp more than
 * `toleranceSeconds` from now is refused. Throws FrameraWebhookError.
 */
export function verifyWebhook<T = WebhookEvent>(
  rawBody: string | Buffer | Uint8Array,
  signatureHeader: string | undefined | null,
  secret: string,
  toleranceSeconds = 300,
): T {
  if (!signatureHeader) throw new FrameraWebhookError('Missing Framera-Signature header');
  const body = typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8');
  const parts: Record<string, string | undefined> = Object.fromEntries(
    signatureHeader.split(',').map((p) => p.trim().split('=', 2) as [string, string | undefined]),
  );
  const t = Number(parts['t']);
  const given = parts['v1'];
  if (!Number.isFinite(t) || !given) throw new FrameraWebhookError('Malformed Framera-Signature header');
  if (Math.abs(Date.now() / 1000 - t) > toleranceSeconds) throw new FrameraWebhookError('Webhook timestamp is too old');
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  const actual = Buffer.from(given, 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new FrameraWebhookError('Webhook signature does not match');
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new FrameraWebhookError('Webhook body is not JSON');
  }
}

/** Builds a Framera-Signature header, e.g. to test your own webhook handler. */
export function signWebhook(rawBody: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
}

/* ================================================================== pagination */

/**
 * What `list()` returns. `await` it for the first page, or `for await` over it to walk every item
 * across pages (each next page starts after the last item's id, until `hasMore` is false).
 */
export class PagedList<T extends { id: string }> implements PromiseLike<ListPage<T>>, AsyncIterable<T> {
  private first: Promise<ListPage<T>> | undefined;

  constructor(
    private readonly fetchPage: (startingAfter: string | undefined) => Promise<ListPage<T>>,
    private readonly startingAfter?: string,
  ) {}

  private firstPage(): Promise<ListPage<T>> {
    return (this.first ??= this.fetchPage(this.startingAfter));
  }

  then<R1 = ListPage<T>, R2 = never>(
    onfulfilled?: ((value: ListPage<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): Promise<R1 | R2> {
    return this.firstPage().then(onfulfilled, onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    let page = await this.firstPage();
    for (;;) {
      for (const item of page.data) yield item;
      const last = page.data[page.data.length - 1];
      if (!page.hasMore || !last) return;
      page = await this.fetchPage(last.id);
    }
  }

  /** Every item across all pages (stops after `max`, default 10,000). */
  async toArray(max = 10_000): Promise<T[]> {
    const out: T[] = [];
    for await (const item of this) {
      out.push(item);
      if (out.length >= max) break;
    }
    return out;
  }
}

/* ================================================================== transport helpers */

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error('Aborted'));
      },
      { once: true },
    );
  });

const MAX_RETRY_DELAY_MS = 60_000;

function backoffMs(attempt: number): number {
  const base = Math.min(8_000, 500 * 2 ** attempt);
  return base * (0.75 + Math.random() * 0.5);
}

/** The file types `POST /v1/uploads` accepts, by extension. */
const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

function guessContentType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? 'application/octet-stream';
}

const stripUndefined = (params: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));

/** Something `uploads.upload` can send: bytes, a Blob/File, or a local file path. */
export type UploadSource = Blob | Buffer | Uint8Array | ArrayBuffer | string;

/* ================================================================== client */

type Method = 'GET' | 'POST' | 'DELETE';

interface InternalOptions extends RequestOptions {
  query?: Record<string, string | number | undefined>;
  /**
   * Safe to repeat after a 5xx or a network failure: GETs, DELETEs, quotes, cancels, updates and
   * creates carrying an Idempotency-Key. A 429 is always retried (nothing was done).
   */
  retriable?: boolean;
}

export class Framera {
  private readonly apiKey: string;
  readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  static readonly webhooks = { verify: verifyWebhook, sign: signWebhook };

  constructor(options: FrameraOptions = {}) {
    const apiKey = options.apiKey ?? (typeof process !== 'undefined' ? process.env['FRAMERA_API_KEY'] : undefined);
    if (!apiKey) {
      throw new AuthenticationError(0, 'missing_api_key', 'Pass apiKey or set FRAMERA_API_KEY. Create a key in the Framera developer console.');
    }
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetch ?? fetch;
  }

  /* ---------------------------------------------------------------- resources */

  readonly models = {
    /** Every model, grouped by product, with its settings and `pricing`. */
    list: (options?: RequestOptions): Promise<ModelList> => this.request('GET', '/v1/models', undefined, options),
  };

  readonly quotes = {
    /**
     * What a request would cost, without starting it: `product` (and `operation` for `tool` and
     * `audio`) with the create's body spread beside them, or as `body` (always for UGC). Sent as
     * `{ product, operation?, body }`.
     */
    create: (params: QuoteParams, options?: RequestOptions): Promise<Quote> =>
      this.request('POST', '/v1/quotes', quoteWireBody(params), { ...options, retriable: true }),
    /** Older shortcut for `POST /v1/quotes/video`. */
    video: (params: LegacyVideoQuoteParams, options?: RequestOptions): Promise<LegacyQuote> =>
      this.request('POST', '/v1/quotes/video', stripUndefined(params), { ...options, retriable: true }),
    /** Older shortcut for `POST /v1/quotes/image`. */
    image: (params: LegacyImageQuoteParams, options?: RequestOptions): Promise<LegacyQuote> =>
      this.request('POST', '/v1/quotes/image', stripUndefined(params), { ...options, retriable: true }),
  };

  readonly videos = {
    /** Text-to-video, or image-to-video when you pass `image`. Returns the job straight away. */
    create: (params: CreateVideoParams, options?: RequestOptions): Promise<Job> => this.create('/v1/videos', params, options),
  };

  readonly avatars = {
    /** A talking photo: `image` + `script` (+ `voice`), or `image` + `audio`. */
    create: (params: CreateAvatarParams, options?: RequestOptions): Promise<Job> => this.create('/v1/avatars', params, options),
  };

  readonly ugc = {
    /** A UGC-style product ad: we write the script, then a presenter reads it. The job carries `script`. */
    create: (params: CreateUgcParams, options?: RequestOptions): Promise<Job> => this.create('/v1/ugc', params, options),
  };

  readonly images = {
    create: (params: CreateImageParams, options?: RequestOptions): Promise<Job> => this.create('/v1/images', params, options),
  };

  readonly tools = {
    upscale: (params: UpscaleParams, options?: RequestOptions): Promise<Job> => this.create('/v1/tools/upscale', params, options),
    removeBackground: (params: RemoveBackgroundParams, options?: RequestOptions): Promise<Job> =>
      this.create('/v1/tools/remove-background', params, options),
    inpaint: (params: InpaintParams, options?: RequestOptions): Promise<Job> => this.create('/v1/tools/inpaint', params, options),
  };

  readonly audio = {
    speech: (params: SpeechParams, options?: RequestOptions): Promise<Job> => this.create('/v1/audio/speech', params, options),
    voiceChange: (params: VoiceChangeParams, options?: RequestOptions): Promise<Job> => this.create('/v1/audio/voice-change', params, options),
    translate: (params: TranslateParams, options?: RequestOptions): Promise<Job> => this.create('/v1/audio/translate', params, options),
  };

  readonly swap = {
    /** Puts the person in `image` into `video` (a clip of 3 to 14 s). */
    create: (params: SwapParams, options?: RequestOptions): Promise<Job> => this.create('/v1/swap', params, options),
  };

  readonly uploads = {
    /** Reserves an upload and returns a signed `uploadUrl` to PUT the bytes to. */
    create: (params: { filename?: string; contentType: string; size: number }, options?: RequestOptions): Promise<Upload> =>
      this.request('POST', '/v1/uploads', stripUndefined(params), { ...options, retriable: true }),
    /**
     * Sends a file in one call: reserves the upload, PUTs the bytes with exactly its Content-Type
     * and Content-Length, and returns the upload. Pass `upload.id` (`upload_…`) wherever a request
     * takes a file.
     */
    upload: async (source: UploadSource, options: UploadFileOptions = {}): Promise<Upload> => {
      let bytes: Blob | Uint8Array;
      let name = options.filename;
      let type = options.contentType;
      if (typeof source === 'string') {
        const { readFile } = await import('node:fs/promises');
        const { basename } = await import('node:path');
        bytes = new Uint8Array(await readFile(source));
        name ??= basename(source);
      } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
        bytes = source;
        name ??= (source as Blob & { name?: string }).name;
        type ??= source.type || undefined;
      } else if (source instanceof ArrayBuffer) {
        bytes = new Uint8Array(source);
      } else {
        bytes = source;
      }
      name ||= 'upload';
      type ||= guessContentType(name);
      const size = bytes instanceof Uint8Array ? bytes.byteLength : bytes.size;
      const upload = await this.uploads.create({ filename: name, contentType: type, size }, { signal: options.signal });
      await this.put(upload.uploadUrl, bytes, upload.contentType || type, size, options.signal);
      return upload;
    },
  };

  readonly jobs = {
    get: (id: string, options?: RequestOptions): Promise<Job> => this.request('GET', `/v1/jobs/${encodeURIComponent(id)}`, undefined, options),
    /**
     * Your API jobs, newest first. `await` for one page, or
     * `for await (const job of framera.jobs.list())` to walk them all.
     */
    list: (params: ListJobsParams = {}, options?: RequestOptions): PagedList<Job> =>
      new PagedList<Job>(
        (startingAfter) =>
          this.request('GET', '/v1/jobs', undefined, {
            ...options,
            query: { limit: params.limit, starting_after: startingAfter, type: params.type, status: params.status },
          }),
        params.startingAfter,
      ),
    /** Cancels a job that is still queued (the hold is released). Otherwise a 409 JobNotCancellableError. */
    cancel: (id: string, options?: RequestOptions): Promise<Job> =>
      this.request('POST', `/v1/jobs/${encodeURIComponent(id)}/cancel`, undefined, { ...options, retriable: true }),
    /**
     * Polls until the job finishes and resolves with it (check `status`). Films take minutes: for
     * long ones prefer a webhook. Rejects with WaitTimeoutError after `timeoutMs`.
     */
    wait: async (id: string, options: WaitOptions = {}): Promise<Job> => {
      const interval = Math.max(1_000, options.intervalMs ?? 5_000);
      const deadline = Date.now() + (options.timeoutMs ?? 60 * 60 * 1000);
      for (;;) {
        const job = await this.jobs.get(id, { signal: options.signal });
        options.onUpdate?.(job);
        if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') return job;
        if (Date.now() + interval > deadline) throw new WaitTimeoutError(0, 'wait_timeout', `Job ${id} is still ${job.status}`, { job });
        await sleep(interval, options.signal);
      }
    },
  };

  readonly balance = {
    get: (options?: RequestOptions): Promise<Balance> => this.request('GET', '/v1/balance', undefined, options),
  };

  readonly webhookEndpoints = {
    /** Returns the endpoint with its `secret` (shown only here and on `rollSecret`). Needs a key with the "all" permission. */
    create: (params: CreateWebhookEndpointParams, options?: RequestOptions): Promise<WebhookEndpoint> =>
      this.request('POST', '/v1/webhook-endpoints', stripUndefined(params), options),
    /** Your webhook endpoints. `await` for the page, or `for await` over it. */
    list: (options?: RequestOptions): PagedList<WebhookEndpoint> =>
      new PagedList<WebhookEndpoint>((startingAfter) =>
        this.request('GET', '/v1/webhook-endpoints', undefined, { ...options, query: { starting_after: startingAfter } }),
      ),
    get: (id: string, options?: RequestOptions): Promise<WebhookEndpoint> =>
      this.request('GET', `/v1/webhook-endpoints/${encodeURIComponent(id)}`, undefined, options),
    /** Changes the URL, events or description, or disables it (`disabled: true`). */
    update: (id: string, params: UpdateWebhookEndpointParams, options?: RequestOptions): Promise<WebhookEndpoint> =>
      this.request('POST', `/v1/webhook-endpoints/${encodeURIComponent(id)}`, stripUndefined(params), { ...options, retriable: true }),
    delete: (id: string, options?: RequestOptions): Promise<DeletedObject> =>
      this.request('DELETE', `/v1/webhook-endpoints/${encodeURIComponent(id)}`, undefined, options),
    /** A new `whsec_…` secret; the old one stops working. */
    rollSecret: (id: string, options?: RequestOptions): Promise<WebhookEndpoint> =>
      this.request('POST', `/v1/webhook-endpoints/${encodeURIComponent(id)}/roll-secret`, undefined, options),
  };

  readonly events = {
    /** Your events, newest first. */
    list: (params: ListEventsParams = {}, options?: RequestOptions): PagedList<FrameraEvent> =>
      new PagedList<FrameraEvent>(
        (startingAfter) =>
          this.request('GET', '/v1/events', undefined, {
            ...options,
            query: { limit: params.limit, starting_after: startingAfter, type: params.type },
          }),
        params.startingAfter,
      ),
    get: (id: string, options?: RequestOptions): Promise<FrameraEvent> =>
      this.request('GET', `/v1/events/${encodeURIComponent(id)}`, undefined, options),
  };

  readonly webhooks = {
    /** The account secret that per-request `webhookUrl` deliveries are signed with. */
    secret: async (options?: RequestOptions): Promise<string> =>
      (await this.request<{ secret: string }>('GET', '/v1/webhook-secret', undefined, options)).secret,
    verify: verifyWebhook,
    sign: signWebhook,
  };

  /* ---------------------------------------------------------------- transport */

  private create<T>(path: string, params: object, options: RequestOptions = {}): Promise<T> {
    return this.request('POST', path, stripUndefined(params), {
      ...options,
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
      retriable: true,
    });
  }

  private async put(url: string, bytes: Blob | Uint8Array, contentType: string, size: number, signal?: AbortSignal): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(this.timeoutMs * 5);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'PUT',
          headers: { 'Content-Type': contentType, 'Content-Length': String(size) },
          body: bytes as BodyInit,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt < this.maxRetries) {
          await sleep(backoffMs(attempt), signal);
          continue;
        }
        throw new APIConnectionError(0, 'network_error', `Upload failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (response.ok) return;
      if (response.status >= 500 && attempt < this.maxRetries) {
        await sleep(backoffMs(attempt), signal);
        continue;
      }
      throw makeError(response.status, undefined, `Upload PUT answered HTTP ${response.status}`, await response.text().catch(() => null), response.headers);
    }
  }

  private async request<T>(method: Method, path: string, body?: unknown, options: InternalOptions = {}): Promise<T> {
    const retriable = options.retriable ?? (method === 'GET' || method === 'DELETE');
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== '') query.set(k, String(v));
    const qs = query.toString();
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;

    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          signal,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: 'application/json',
            'User-Agent': `framera-sdk-js/${VERSION}`,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (err) {
        if (options.signal?.aborted) throw err;
        if (retriable && attempt < maxRetries) {
          await sleep(backoffMs(attempt), options.signal);
          continue;
        }
        if (timeout.aborted) throw new APITimeoutError(0, 'timeout', `Request timed out after ${timeoutMs} ms`);
        throw new APIConnectionError(0, 'network_error', err instanceof Error ? err.message : String(err));
      }

      if (response.ok) {
        const text = await response.text();
        return (text ? JSON.parse(text) : {}) as T;
      }

      const payload = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } } | null;
      const error = makeError(
        response.status,
        payload?.error?.code,
        payload?.error?.message ?? `Framera API answered HTTP ${response.status}`,
        payload?.error?.details ?? null,
        response.headers,
      );
      // A 429 was refused before anything ran, so it is always safe to repeat; a 5xx only when the call is.
      const again = response.status === 429 || (response.status >= 500 && retriable);
      if (again && attempt < maxRetries) {
        const wait = retryAfterMs(response.headers);
        await sleep(wait === null ? backoffMs(attempt) : Math.min(wait, MAX_RETRY_DELAY_MS), options.signal);
        continue;
      }
      throw error;
    }
  }
}

export default Framera;
