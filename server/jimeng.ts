import { createHmac, createHash } from 'crypto';
import { appendImageGenLog, sha256Hex } from './imageGenLog.js';

type JimengCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
};

export type JimengWatermark = {
  add_logo: boolean;
  position: number;
  language: number;
  opacity: number;
  logo_text_content: string;
};

export type JimengSubmitParams = {
  prompt: string;
  width: number;
  height: number;
  scale: number;
  req_key?: string;
  image_urls?: string[];
  force_single?: boolean;
  signal?: AbortSignal;
  enable_logging?: boolean;
};

export type JimengWaitOptions = {
  pollIntervalMs?: number;
  timeoutMs?: number;
  return_url?: boolean;
  req_key?: string;
  watermark?: JimengWatermark;
  signal?: AbortSignal;
  enable_logging?: boolean;
};

export type JimengSubmitResult = {
  task_id: string;
  request_id?: string;
};

export type JimengQueryResult = {
  status: 'in_queue' | 'generating' | 'done' | 'not_found' | 'expired' | string;
  image_urls?: string[] | null;
  binary_data_base64?: string[] | null;
  request_id?: string;
  code?: number;
  message?: string;
  time_elapsed?: string;
};

type JimengClientConfig = {
  host: string;
  region: string;
  service: string;
  reqKey: string;
  version: string;
  credentials: JimengCredentials;
};

export type JimengGenerateImageResult = {
  task_id: string;
  image_urls: string[];
};

export type JimengVideoSubmitParams = {
  prompt: string;
  image_urls: string[];
  aspect_ratio: string;
  frames: number;
  seed: number;
  req_key?: string;
  signal?: AbortSignal;
  enable_logging?: boolean;
};

export type JimengVideoQueryResult = {
  status: 'in_queue' | 'generating' | 'done' | 'not_found' | 'expired' | string;
  video_url?: string | null;
  request_id?: string;
  code?: number;
  message?: string;
  time_elapsed?: string;
};

export type JimengGenerateVideoResult = {
  task_id: string;
  video_url: string;
};

function requireEnv(name: string, value: string | undefined) {
  const v = String(value || '').trim();
  if (!v || v === 'REPLACE_ME') throw new Error(`Missing ${name} in .env`);
  return v;
}

function coerceInt(name: string, value: unknown) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) throw new Error(`Invalid ${name}`);
  const i = Math.trunc(n);
  if (i <= 0) throw new Error(`Invalid ${name}`);
  return i;
}

function coerceSignedInt(name: string, value: unknown) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) throw new Error(`Invalid ${name}`);
  return Math.trunc(n);
}

function coerceNonNegativeInt(name: string, value: unknown) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) throw new Error(`Invalid ${name}`);
  const i = Math.trunc(n);
  if (i < 0) throw new Error(`Invalid ${name}`);
  return i;
}

function coerceScale(value: unknown) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) throw new Error('Invalid scale');
  if (n < 0 || n > 1) throw new Error('Invalid scale');
  return n;
}

function encodeRfc3986(input: string) {
  return encodeURIComponent(input).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQueryString(query: Record<string, string>) {
  return Object.keys(query)
    .sort()
    .map(k => `${encodeRfc3986(k)}=${encodeRfc3986(query[k] ?? '')}`)
    .join('&');
}

function sha256HexOfBytes(input: string) {
  return createHash('sha256').update(input).digest('hex');
}

function hmacSha256(key: Buffer | string, text: string) {
  return createHmac('sha256', key).update(text).digest();
}

function hmacSha256Hex(key: Buffer | string, text: string) {
  return createHmac('sha256', key).update(text).digest('hex');
}

function formatXDate(date: Date) {
  const iso = date.toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function buildSignedHeaders(headers: Record<string, string>) {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const key = k.trim().toLowerCase();
    const value = String(v ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    normalized[key] = value;
  }
  const keys = Object.keys(normalized).sort();
  const signedHeaders = keys.join(';');
  const canonicalHeaders = keys.map(k => `${k}:${normalized[k]}\n`).join('');
  return { normalized, signedHeaders, canonicalHeaders };
}

function signVolcRequest(params: {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  credentials: JimengCredentials;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const xDate = formatXDate(now);
  const dateStamp = xDate.slice(0, 8);
  const payloadHash = sha256HexOfBytes(params.body);

  const headers = {
    ...params.headers,
    'X-Date': xDate,
    'X-Content-Sha256': payloadHash
  };
  const { canonicalHeaders, signedHeaders } = buildSignedHeaders(headers);
  const canonicalRequest = [
    params.method.toUpperCase(),
    params.path,
    canonicalQueryString(params.query),
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/${params.service}/request`;
  const stringToSign = ['HMAC-SHA256', xDate, credentialScope, sha256HexOfBytes(canonicalRequest)].join('\n');

  const kDate = hmacSha256(params.credentials.secretAccessKey, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, params.service);
  const kSigning = hmacSha256(kService, 'request');
  const signature = hmacSha256Hex(kSigning, stringToSign);

  const authorization = `HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    headers: {
      ...headers,
      Authorization: authorization
    },
    xDate,
    payloadHash,
    credentialScope,
    signedHeaders,
    signature
  };
}

function sleep(ms: number, signal?: AbortSignal) {
  if (!signal) return new Promise<void>(resolve => setTimeout(resolve, ms));
  if (signal.aborted) throw abortError();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const cleanup = () => {
      clearTimeout(timer);
      try {
        signal.removeEventListener('abort', onAbort);
      } catch {
      }
    };
    try {
      signal.addEventListener('abort', onAbort, { once: true });
    } catch {
    }
  });
}

function abortError() {
  const err: any = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export function getJimengClientConfigFromEnv(): JimengClientConfig {
  const accessKeyId = requireEnv('JIMENG_ACCESS_KEY_ID', process.env.JIMENG_ACCESS_KEY_ID || process.env.JIMENG_ACCESS_KEY);
  const secretAccessKey = requireEnv(
    'JIMENG_SECRET_ACCESS_KEY',
    process.env.JIMENG_SECRET_ACCESS_KEY || process.env.JIMENG_SECRET_KEY
  );
  let host = String(process.env.JIMENG_HOST || 'visual.volcengineapi.com').trim() || 'visual.volcengineapi.com';
  const endpoint = String(process.env.JIMENG_ENDPOINT || '').trim();
  if (endpoint) {
    try {
      host = new URL(endpoint).host || host;
    } catch {
    }
  }
  const region = String(process.env.JIMENG_REGION || 'cn-north-1').trim() || 'cn-north-1';
  const service = String(process.env.JIMENG_SERVICE || 'cv').trim() || 'cv';
  const reqKey = String(process.env.JIMENG_REQ_KEY || 'jimeng_t2i_v40').trim() || 'jimeng_t2i_v40';
  const version = String(process.env.JIMENG_VERSION || '2022-08-31').trim() || '2022-08-31';
  return { host, region, service, reqKey, version, credentials: { accessKeyId, secretAccessKey } };
}

async function volcPostJson(params: {
  client: JimengClientConfig;
  action: string;
  body: any;
  signal?: AbortSignal;
}) {
  const { client } = params;
  const query = { Action: params.action, Version: client.version };
  const bodyText = JSON.stringify(params.body ?? {});
  const url = `https://${client.host}/?${canonicalQueryString(query)}`;
  const headersBase: Record<string, string> = {
    Host: client.host,
    'Content-Type': 'application/json'
  };
  const signed = signVolcRequest({
    method: 'POST',
    path: '/',
    query,
    headers: headersBase,
    body: bodyText,
    region: client.region,
    service: client.service,
    credentials: client.credentials
  });
  const resp = await fetch(url, {
    method: 'POST',
    headers: signed.headers,
    body: bodyText,
    signal: params.signal as any
  });
  const text = await resp.text().catch(() => '');
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: resp.ok, status: resp.status, json, text };
}

export async function submitJimengT2ITask(params: JimengSubmitParams): Promise<JimengSubmitResult> {
  const client = getJimengClientConfigFromEnv();
  const prompt = String(params.prompt || '').trim();
  if (!prompt) throw new Error('Invalid prompt');
  const width = coerceInt('width', params.width);
  const height = coerceInt('height', params.height);
  const scale = coerceScale(params.scale);
  const reqKey = String(params.req_key || client.reqKey || 'jimeng_t2i_v40').trim() || 'jimeng_t2i_v40';
  const imageUrls = Array.isArray(params.image_urls) ? params.image_urls.map(u => String(u || '').trim()).filter(Boolean) : undefined;
  const forceSingle = params.force_single ?? true;
  const enableLogging = params.enable_logging !== false;

  const promptHash = sha256Hex(prompt);
  const promptPreview = prompt.length > 200 ? prompt.slice(0, 200) : prompt;

  const body: any = {
    req_key: reqKey,
    prompt,
    width,
    height,
    scale,
    force_single: Boolean(forceSingle)
  };
  if (imageUrls && imageUrls.length > 0) body.image_urls = imageUrls;

  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = new Date();
    if (enableLogging) {
      await appendImageGenLog({
        provider: 'jimeng',
        stage: 'submit_started',
        attempt,
        prompt_sha256: promptHash,
        prompt_preview: promptPreview,
        width,
        height,
        scale,
        req_key: reqKey,
        force_single: Boolean(forceSingle)
      });
    }

    const resp = await volcPostJson({
      client,
      action: 'CVSync2AsyncSubmitTask',
      body,
      ...(params.signal ? { signal: params.signal } : {})
    });

    const code = typeof resp.json?.code === 'number' ? resp.json.code : undefined;
    const requestId = typeof resp.json?.request_id === 'string' ? resp.json.request_id : undefined;
    const message = typeof resp.json?.message === 'string' ? resp.json.message : undefined;
    const taskId = typeof resp.json?.data?.task_id === 'string' ? resp.json.data.task_id : '';

    if (enableLogging) {
      await appendImageGenLog({
        provider: 'jimeng',
        stage: 'submit_finished',
        attempt,
        ms: Date.now() - startedAt.getTime(),
        http_status: resp.status,
        code,
        message,
        request_id: requestId,
        task_id: taskId || undefined,
        prompt_sha256: promptHash
      });
    }

    if (resp.ok && code === 10000 && taskId) {
      return { task_id: taskId, ...(requestId ? { request_id: requestId } : {}) };
    }

    const shouldRetry = resp.status === 429 || code === 50430;
    if (shouldRetry && attempt < maxAttempts) {
      const base = 600;
      const cap = 10000;
      const waitMs = Math.min(cap, base * Math.pow(2, attempt - 1)) + Math.trunc(Math.random() * 200);
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'submit_retrying',
          attempt,
          wait_ms: waitMs,
          http_status: resp.status,
          code,
          request_id: requestId,
          prompt_sha256: promptHash
        });
      }
      await sleep(waitMs, params.signal);
      continue;
    }

    if (!resp.ok) {
      throw new Error(`Jimeng submit failed: HTTP ${resp.status}${message ? `, ${message}` : ''}`);
    }
    throw new Error(`Jimeng submit failed: code=${code ?? 'unknown'}${message ? `, ${message}` : ''}`);
  }

  throw new Error('Jimeng submit failed: max attempts reached');
}

export async function queryJimengTaskResult(taskId: string, options?: JimengWaitOptions): Promise<JimengQueryResult> {
  const client = getJimengClientConfigFromEnv();
  const tid = String(taskId || '').trim();
  if (!tid) throw new Error('Invalid task_id');
  const reqKey = String(options?.req_key || client.reqKey || 'jimeng_t2i_v40').trim() || 'jimeng_t2i_v40';

  const returnUrl = options?.return_url ?? true;
  const watermark = options?.watermark;
  const signal = options?.signal;
  const reqJson: any = { return_url: Boolean(returnUrl) };
  if (watermark) {
    reqJson.logo_info = {
      add_logo: Boolean(watermark.add_logo),
      position: coerceNonNegativeInt('watermark.position', watermark.position),
      language: coerceNonNegativeInt('watermark.language', watermark.language),
      opacity: coerceScale(watermark.opacity),
      logo_text_content: String(watermark.logo_text_content || '').slice(0, 255)
    };
  }

  const body: any = {
    req_key: reqKey,
    task_id: tid,
    req_json: JSON.stringify(reqJson)
  };

  const resp = await volcPostJson({
    client,
    action: 'CVSync2AsyncGetResult',
    body,
    ...(signal ? { signal } : {})
  });
  const code = typeof resp.json?.code === 'number' ? resp.json.code : undefined;
  const requestId = typeof resp.json?.request_id === 'string' ? resp.json.request_id : undefined;
  const message = typeof resp.json?.message === 'string' ? resp.json.message : undefined;
  const status = String(resp.json?.data?.status || '').trim() || (resp.ok ? 'unknown' : 'error');
  const imageUrls = Array.isArray(resp.json?.data?.image_urls) ? (resp.json.data.image_urls as any[]).map(String) : null;
  const base64Arr = Array.isArray(resp.json?.data?.binary_data_base64)
    ? (resp.json.data.binary_data_base64 as any[]).map(String)
    : null;

  return {
    status: status as any,
    image_urls: imageUrls,
    binary_data_base64: base64Arr,
    ...(requestId ? { request_id: requestId } : {}),
    ...(typeof code === 'number' ? { code } : {}),
    ...(message ? { message } : {}),
    ...(typeof resp.json?.time_elapsed === 'string' ? { time_elapsed: resp.json.time_elapsed } : {})
  };
}

export async function waitJimengTaskResult(taskId: string, options?: JimengWaitOptions): Promise<JimengGenerateImageResult> {
  const tid = String(taskId || '').trim();
  if (!tid) throw new Error('Invalid task_id');

  const pollIntervalMs = Math.max(300, Math.trunc(options?.pollIntervalMs ?? 1200));
  const timeoutMs = Math.max(1000, Math.trunc(options?.timeoutMs ?? 120000));
  const signal = options?.signal;
  const enableLogging = options?.enable_logging !== false;
  const startedAt = new Date();
  const deadline = startedAt.getTime() + timeoutMs;

  if (enableLogging) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'poll_started',
      task_id: tid,
      poll_interval_ms: pollIntervalMs,
      timeout_ms: timeoutMs
    });
  }

  let attempt = 0;
  let lastStatus: string | null = null;

  while (Date.now() < deadline) {
    if (signal?.aborted) throw abortError();
    attempt += 1;
    const result = await queryJimengTaskResult(tid, options);
    if (result.status !== lastStatus) {
      lastStatus = result.status;
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'poll_status',
          task_id: tid,
          attempt,
          status: result.status,
          code: result.code,
          message: result.message,
          request_id: result.request_id
        });
      }
    }

    if (result.status === 'done') {
      if (result.code !== 10000) {
        if (enableLogging) {
          await appendImageGenLog({
            provider: 'jimeng',
            stage: 'poll_done_failed',
            task_id: tid,
            attempt,
            ms: Date.now() - startedAt.getTime(),
            code: result.code,
            message: result.message,
            request_id: result.request_id
          });
        }
        throw new Error(`Jimeng task failed: code=${result.code ?? 'unknown'}${result.message ? `, ${result.message}` : ''}`);
      }
      const urls = Array.isArray(result.image_urls) ? result.image_urls.filter(Boolean) : [];
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'poll_done_success',
          task_id: tid,
          attempt,
          ms: Date.now() - startedAt.getTime(),
          image_url_count: urls.length,
          image_url_hosts: Array.from(new Set(urls.map(u => safeHost(u)).filter(Boolean))).slice(0, 10),
          request_id: result.request_id
        });
      }
      if (urls.length < 1) throw new Error('Jimeng task completed but no image_urls returned');
      return { task_id: tid, image_urls: urls };
    }

    if (result.status === 'not_found' || result.status === 'expired') {
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'poll_terminal',
          task_id: tid,
          attempt,
          ms: Date.now() - startedAt.getTime(),
          status: result.status,
          code: result.code,
          message: result.message,
          request_id: result.request_id
        });
      }
      throw new Error(`Jimeng task ${result.status}`);
    }

    await sleep(pollIntervalMs, signal);
  }

  if (enableLogging) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'poll_timeout',
      task_id: tid,
      attempts: attempt,
      ms: Date.now() - startedAt.getTime()
    });
  }
  throw new Error('Jimeng task timeout');
}

export async function submitJimengTI2V30ProTask(params: JimengVideoSubmitParams): Promise<JimengSubmitResult> {
  const client = getJimengClientConfigFromEnv();
  const prompt = String(params.prompt || '').trim();
  if (!prompt) throw new Error('Invalid prompt');
  const reqKey = String(params.req_key || 'jimeng_ti2v_v30_pro').trim() || 'jimeng_ti2v_v30_pro';
  const imageUrls = Array.isArray(params.image_urls) ? params.image_urls.map(u => String(u || '').trim()).filter(Boolean) : [];
  if (imageUrls.length < 1) throw new Error('Invalid image_urls');
  const aspectRatio = String(params.aspect_ratio || '').trim();
  if (!/^\d+:\d+$/.test(aspectRatio)) throw new Error('Invalid aspect_ratio');
  const frames = coerceInt('frames', params.frames);
  const seed = coerceSignedInt('seed', params.seed);
  const enableLogging = params.enable_logging !== false;

  const promptHash = sha256Hex(prompt);
  const promptPreview = prompt.length > 200 ? prompt.slice(0, 200) : prompt;

  const body: any = {
    req_key: reqKey,
    image_urls: imageUrls,
    prompt,
    seed,
    frames,
    aspect_ratio: aspectRatio
  };

  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = new Date();
    if (enableLogging) {
      await appendImageGenLog({
        provider: 'jimeng',
        stage: 'video_submit_started',
        attempt,
        prompt_sha256: promptHash,
        prompt_preview: promptPreview,
        req_key: reqKey,
        image_url_count: imageUrls.length,
        image_url_hosts: Array.from(new Set(imageUrls.map(u => safeHost(u)).filter(Boolean))).slice(0, 10),
        aspect_ratio: aspectRatio,
        frames,
        seed
      });
    }

    const resp = await volcPostJson({
      client,
      action: 'CVSync2AsyncSubmitTask',
      body,
      ...(params.signal ? { signal: params.signal } : {})
    });

    const code = typeof resp.json?.code === 'number' ? resp.json.code : undefined;
    const requestId = typeof resp.json?.request_id === 'string' ? resp.json.request_id : undefined;
    const message = typeof resp.json?.message === 'string' ? resp.json.message : undefined;
    const taskId = typeof resp.json?.data?.task_id === 'string' ? resp.json.data.task_id : '';

    if (enableLogging) {
      await appendImageGenLog({
        provider: 'jimeng',
        stage: 'video_submit_finished',
        attempt,
        ms: Date.now() - startedAt.getTime(),
        http_status: resp.status,
        code,
        message,
        request_id: requestId,
        task_id: taskId || undefined,
        prompt_sha256: promptHash
      });
    }

    if (resp.ok && code === 10000 && taskId) {
      return { task_id: taskId, ...(requestId ? { request_id: requestId } : {}) };
    }

    const shouldRetry = resp.status === 429 || code === 50430;
    if (shouldRetry && attempt < maxAttempts) {
      const base = 600;
      const cap = 10000;
      const waitMs = Math.min(cap, base * Math.pow(2, attempt - 1)) + Math.trunc(Math.random() * 200);
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'video_submit_retrying',
          attempt,
          wait_ms: waitMs,
          http_status: resp.status,
          code,
          request_id: requestId,
          prompt_sha256: promptHash
        });
      }
      await sleep(waitMs, params.signal);
      continue;
    }

    if (!resp.ok) {
      throw new Error(`Jimeng video submit failed: HTTP ${resp.status}${message ? `, ${message}` : ''}`);
    }
    throw new Error(`Jimeng video submit failed: code=${code ?? 'unknown'}${message ? `, ${message}` : ''}`);
  }

  throw new Error('Jimeng video submit failed: max attempts reached');
}

export async function queryJimengTI2V30ProTaskResult(taskId: string, options?: JimengWaitOptions): Promise<JimengVideoQueryResult> {
  const client = getJimengClientConfigFromEnv();
  const tid = String(taskId || '').trim();
  if (!tid) throw new Error('Invalid task_id');
  const reqKey = String(options?.req_key || 'jimeng_ti2v_v30_pro').trim() || 'jimeng_ti2v_v30_pro';

  const body: any = {
    req_key: reqKey,
    task_id: tid,
    req_json: '{}'
  };

  const resp = await volcPostJson({
    client,
    action: 'CVSync2AsyncGetResult',
    body,
    ...(options?.signal ? { signal: options.signal } : {})
  });
  const code = typeof resp.json?.code === 'number' ? resp.json.code : undefined;
  const requestId = typeof resp.json?.request_id === 'string' ? resp.json.request_id : undefined;
  const message = typeof resp.json?.message === 'string' ? resp.json.message : undefined;
  const status = String(resp.json?.data?.status || '').trim() || (resp.ok ? 'unknown' : 'error');
  const videoUrl = typeof resp.json?.data?.video_url === 'string' ? String(resp.json.data.video_url) : null;

  return {
    status: status as any,
    video_url: videoUrl,
    ...(requestId ? { request_id: requestId } : {}),
    ...(typeof code === 'number' ? { code } : {}),
    ...(message ? { message } : {}),
    ...(typeof resp.json?.time_elapsed === 'string' ? { time_elapsed: resp.json.time_elapsed } : {})
  };
}

export async function waitJimengTI2V30ProTaskResult(taskId: string, options?: JimengWaitOptions): Promise<JimengGenerateVideoResult> {
  const tid = String(taskId || '').trim();
  if (!tid) throw new Error('Invalid task_id');

  const pollIntervalMs = Math.max(300, Math.trunc(options?.pollIntervalMs ?? 1200));
  const timeoutMs = Math.max(1000, Math.trunc(options?.timeoutMs ?? 180000));
  const signal = options?.signal;
  const enableLogging = options?.enable_logging !== false;
  const startedAt = new Date();
  const deadline = startedAt.getTime() + timeoutMs;

  if (enableLogging) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'video_poll_started',
      task_id: tid,
      poll_interval_ms: pollIntervalMs,
      timeout_ms: timeoutMs
    });
  }

  let attempt = 0;
  let lastStatus: string | null = null;

  while (Date.now() < deadline) {
    if (signal?.aborted) throw abortError();
    attempt += 1;
    const result = await queryJimengTI2V30ProTaskResult(tid, options);
    if (result.status !== lastStatus) {
      lastStatus = result.status;
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'video_poll_status',
          task_id: tid,
          attempt,
          status: result.status,
          code: result.code,
          message: result.message,
          request_id: result.request_id
        });
      }
    }

    if (result.status === 'done') {
      if (result.code !== 10000) {
        if (enableLogging) {
          await appendImageGenLog({
            provider: 'jimeng',
            stage: 'video_poll_done_failed',
            task_id: tid,
            attempt,
            ms: Date.now() - startedAt.getTime(),
            code: result.code,
            message: result.message,
            request_id: result.request_id
          });
        }
        throw new Error(`Jimeng video task failed: code=${result.code ?? 'unknown'}${result.message ? `, ${result.message}` : ''}`);
      }
      const videoUrl = String(result.video_url || '').trim();
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'video_poll_done_success',
          task_id: tid,
          attempt,
          ms: Date.now() - startedAt.getTime(),
          video_url_host: safeHost(videoUrl) || undefined,
          request_id: result.request_id
        });
      }
      if (!videoUrl) throw new Error('Jimeng video task completed but no video_url returned');
      return { task_id: tid, video_url: videoUrl };
    }

    if (result.status === 'not_found' || result.status === 'expired') {
      if (enableLogging) {
        await appendImageGenLog({
          provider: 'jimeng',
          stage: 'video_poll_terminal',
          task_id: tid,
          attempt,
          ms: Date.now() - startedAt.getTime(),
          status: result.status,
          code: result.code,
          message: result.message,
          request_id: result.request_id
        });
      }
      throw new Error(`Jimeng video task ${result.status}`);
    }

    await sleep(pollIntervalMs, signal);
  }

  if (enableLogging) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'video_poll_timeout',
      task_id: tid,
      attempts: attempt,
      ms: Date.now() - startedAt.getTime()
    });
  }
  throw new Error('Jimeng video task timeout');
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export async function jimengGenerateSingleImage(params: {
  prompt: string;
  width: number;
  height: number;
  scale: number;
  watermark: JimengWatermark;
  req_key?: string;
  image_urls?: string[];
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  enable_logging?: boolean;
  onEvent?: (evt: { status: 'submitting' | 'generating' | 'done'; task_id?: string; image_url?: string }) => void;
}): Promise<{ task_id: string; image_url: string }> {
  const prompt = String(params.prompt || '').trim();
  const startedAt = Date.now();
  try {
    const width = coerceInt('width', params.width);
    const height = coerceInt('height', params.height);
    const scale = coerceScale(params.scale);
    params.onEvent?.({ status: 'submitting' });
    const submitted = await submitJimengT2ITask({
      prompt,
      width,
      height,
      scale,
      ...(params.req_key ? { req_key: params.req_key } : {}),
      ...(Array.isArray(params.image_urls) && params.image_urls.length > 0 ? { image_urls: params.image_urls } : {}),
      force_single: true,
      ...(typeof params.enable_logging === 'boolean' ? { enable_logging: params.enable_logging } : {}),
      ...(params.signal ? { signal: params.signal } : {})
    });
    params.onEvent?.({ status: 'generating', task_id: submitted.task_id });
    const done = await waitJimengTaskResult(submitted.task_id, {
      ...(typeof params.pollIntervalMs === 'number' ? { pollIntervalMs: params.pollIntervalMs } : {}),
      ...(typeof params.timeoutMs === 'number' ? { timeoutMs: params.timeoutMs } : {}),
      ...(params.req_key ? { req_key: params.req_key } : {}),
      return_url: true,
      watermark: params.watermark,
      ...(typeof params.enable_logging === 'boolean' ? { enable_logging: params.enable_logging } : {}),
      ...(params.signal ? { signal: params.signal } : {})
    });
    const url = done.image_urls[0];
    if (!url) throw new Error('Jimeng returned empty image_urls');
    params.onEvent?.({ status: 'done', task_id: done.task_id, image_url: url });
    return { task_id: done.task_id, image_url: url };
  } catch (e: any) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'client_error',
      ms: Date.now() - startedAt,
      prompt_length: prompt.length,
      prompt_sha256: sha256Hex(prompt),
      message: String(e?.message || e || 'Unknown error')
    });
    throw e;
  }
}

export async function jimengGenerateSingleVideo(params: {
  prompt: string;
  reference_image_url: string;
  aspect_ratio: string;
  frames: number;
  seed: number;
  req_key?: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  enable_logging?: boolean;
  onEvent?: (evt: { status: 'submitting' | 'generating' | 'done'; task_id?: string; video_url?: string }) => void;
}): Promise<{ task_id: string; video_url: string }> {
  const prompt = String(params.prompt || '').trim();
  const startedAt = Date.now();
  try {
    const referenceImageUrl = String(params.reference_image_url || '').trim();
    if (!referenceImageUrl) throw new Error('Missing reference image url');
    const aspectRatio = String(params.aspect_ratio || '').trim();
    if (!/^\d+:\d+$/.test(aspectRatio)) throw new Error('Invalid aspect_ratio');
    const frames = coerceInt('frames', params.frames);
    const seed = coerceSignedInt('seed', params.seed);
    params.onEvent?.({ status: 'submitting' });
    const submitted = await submitJimengTI2V30ProTask({
      prompt,
      image_urls: [referenceImageUrl],
      aspect_ratio: aspectRatio,
      frames,
      seed,
      ...(params.req_key ? { req_key: params.req_key } : {}),
      ...(typeof params.enable_logging === 'boolean' ? { enable_logging: params.enable_logging } : {}),
      ...(params.signal ? { signal: params.signal } : {})
    });
    params.onEvent?.({ status: 'generating', task_id: submitted.task_id });
    const done = await waitJimengTI2V30ProTaskResult(submitted.task_id, {
      ...(typeof params.pollIntervalMs === 'number' ? { pollIntervalMs: params.pollIntervalMs } : {}),
      ...(typeof params.timeoutMs === 'number' ? { timeoutMs: params.timeoutMs } : {}),
      ...(params.req_key ? { req_key: params.req_key } : {}),
      ...(typeof params.enable_logging === 'boolean' ? { enable_logging: params.enable_logging } : {}),
      ...(params.signal ? { signal: params.signal } : {})
    });
    params.onEvent?.({ status: 'done', task_id: done.task_id, video_url: done.video_url });
    return { task_id: done.task_id, video_url: done.video_url };
  } catch (e: any) {
    await appendImageGenLog({
      provider: 'jimeng',
      stage: 'video_client_error',
      ms: Date.now() - startedAt,
      prompt_length: prompt.length,
      prompt_sha256: sha256Hex(prompt),
      message: String(e?.message || e || 'Unknown error')
    });
    throw e;
  }
}
