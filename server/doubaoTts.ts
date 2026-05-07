import { randomUUID } from 'crypto';
import { gunzipSync } from 'zlib';

const DOUBAO_TTS_ENDPOINT_DEFAULT = 'wss://openspeech.bytedance.com/api/v3/tts/unidirectional/stream';
const EVENT_TTS_SENTENCE_START = 350;
const EVENT_TTS_SENTENCE_END = 351;
const EVENT_TTS_RESPONSE = 352;
const EVENT_SESSION_FINISHED = 152;

function requireEnvValue(name: string, value: unknown) {
  const v = String(value ?? '').trim();
  if (!v || v === 'REPLACE_ME' || v === 'replace_me') throw new Error(`Missing ${name} in .env`);
  return v;
}

function toSafePositiveInt(value: unknown, fallback: number, min: number, max: number) {
  const raw = String(value ?? '').trim();
  const n = raw ? Number(raw) : fallback;
  if (!Number.isFinite(n)) return fallback;
  const x = Math.trunc(n);
  if (x < min) return min;
  if (x > max) return max;
  return x;
}

function readUInt32BE(buffer: Buffer, offset: number) {
  if (offset + 4 > buffer.length) throw new Error('invalid_frame_length');
  return buffer.readUInt32BE(offset);
}

function decodePayload(payload: Buffer, compressionMethod: number) {
  if (compressionMethod !== 1) return payload;
  return gunzipSync(payload);
}

type ParsedWsFrame = {
  messageType: number;
  payload: Buffer;
  eventCode?: number;
  sessionId?: string;
  errorCode?: number;
};

function parseWsFrame(frameBytes: Buffer): ParsedWsFrame {
  if (frameBytes.length < 4) throw new Error('invalid_frame');
  const headerSize = (frameBytes.readUInt8(0) & 0x0f) * 4;
  const byte1 = frameBytes.readUInt8(1);
  const messageType = (byte1 >> 4) & 0x0f;
  const messageFlags = byte1 & 0x0f;
  const compressionMethod = frameBytes.readUInt8(2) & 0x0f;
  let offset = headerSize >= 4 ? headerSize : 4;

  if (messageType === 0x0f) {
    const errorCode = readUInt32BE(frameBytes, offset);
    offset += 4;
    const payload = decodePayload(frameBytes.subarray(offset), compressionMethod);
    return { messageType, payload, errorCode };
  }

  let eventCode: number | undefined;
  if (messageFlags === 0x04) {
    eventCode = readUInt32BE(frameBytes, offset);
    offset += 4;
  }

  let sessionId = '';
  if (eventCode !== undefined) {
    const sessionLength = readUInt32BE(frameBytes, offset);
    offset += 4;
    sessionId = frameBytes.subarray(offset, offset + sessionLength).toString('utf8');
    offset += sessionLength;
  }

  let payload = Buffer.alloc(0);
  if (offset < frameBytes.length) {
    const payloadLength = readUInt32BE(frameBytes, offset);
    offset += 4;
    payload = Buffer.from(frameBytes.subarray(offset, offset + payloadLength));
  }

  const parsedPayload = decodePayload(payload, compressionMethod);
  const parsed: ParsedWsFrame = { messageType, payload: parsedPayload };
  if (eventCode !== undefined) parsed.eventCode = eventCode;
  if (sessionId) parsed.sessionId = sessionId;
  return parsed;
}

function toBuffer(data: unknown) {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.alloc(0);
}

function parseJsonPayload(buffer: Buffer): any | null {
  if (buffer.length < 1) return null;
  const text = buffer.toString('utf8').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function buildStartTaskFrame(payload: Record<string, unknown>) {
  const payloadBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.from([0x11, 0x10, 0x10, 0x00]);
  const payloadLength = Buffer.alloc(4);
  payloadLength.writeUInt32BE(payloadBuffer.length, 0);
  return Buffer.concat([header, payloadLength, payloadBuffer]);
}

function abortError() {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

type NodeWebSocket = {
  send: (data: Buffer) => void;
  close?: () => void;
  addEventListener?: (eventName: string, handler: (event: any) => void) => void;
  onopen?: (event: any) => void;
  onerror?: (event: any) => void;
  onclose?: (event: any) => void;
  onmessage?: (event: any) => void;
};

function createWebSocketWithHeaders(url: string, headers: Record<string, string>): NodeWebSocket {
  const WebSocketCtor = (globalThis as any).WebSocket;
  if (typeof WebSocketCtor !== 'function') throw new Error('WebSocket not supported in current Node runtime');
  try {
    const ws = new WebSocketCtor(url, { headers });
    try {
      (ws as any).binaryType = 'arraybuffer';
    } catch {
    }
    return ws;
  } catch {
    const ws = new WebSocketCtor(url, [], { headers });
    try {
      (ws as any).binaryType = 'arraybuffer';
    } catch {
    }
    return ws;
  }
}

export type DoubaoTtsClientConfig = {
  endpoint: string;
  appId: string;
  accessKey: string;
  timeoutMs: number;
};

export type DoubaoTtsSynthesizeParams = {
  client: DoubaoTtsClientConfig;
  text: string;
  textType?: 'plain' | 'ssml';
  speaker: string;
  modelType: string;
  emotion?: string;
  speed?: number;
  volume?: number;
  requestId?: string;
  uid?: string;
  signal?: AbortSignal;
};

export type DoubaoTtsSynthesizeResult = {
  audioBase64: string;
  sessionId: string;
  sentenceCount: number;
  usageTextWords?: number;
  timeline?: Array<{ start_ms: number; end_ms: number; text: string }>;
};

export function getDoubaoTtsClientConfigFromEnv(): DoubaoTtsClientConfig {
  const appId = requireEnvValue('DOUBAO_TTS_APP_ID', process.env.DOUBAO_TTS_APP_ID);
  const accessKey = requireEnvValue('DOUBAO_TTS_ACCESS_KEY', process.env.DOUBAO_TTS_ACCESS_KEY || process.env.DOUBAO_TTS_ACCESS_TOKEN);
  const endpoint = String(process.env.DOUBAO_TTS_WS_ENDPOINT || DOUBAO_TTS_ENDPOINT_DEFAULT).trim() || DOUBAO_TTS_ENDPOINT_DEFAULT;
  const timeoutMs = toSafePositiveInt(process.env.DOUBAO_TTS_TIMEOUT_MS, 45000, 3000, 180000);
  return { endpoint, appId, accessKey, timeoutMs };
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = String(value ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const TIMELINE_SPLIT_PUNCTUATIONS = new Set(['，', '。', '！', '？', '；', '：', '、', ',', '.', '!', '?', ';', ':']);

function hasTimelineSplitPunctuation(text: string): boolean {
  for (const ch of text) {
    if (TIMELINE_SPLIT_PUNCTUATIONS.has(ch)) return true;
  }
  return false;
}

function getTtsSentenceWords(payloadJson: any): any[] {
  if (!payloadJson || typeof payloadJson !== 'object') return [];
  const data = payloadJson?.data && typeof payloadJson.data === 'object' ? payloadJson.data : payloadJson;
  const wordsRaw = Array.isArray(data?.words) ? data.words : Array.isArray(payloadJson?.words) ? payloadJson.words : [];
  return Array.isArray(wordsRaw) ? wordsRaw : [];
}

function readWordText(word: any): string {
  return String(word?.text ?? word?.word ?? word?.value ?? '').trim();
}

function readWordStartSec(word: any): number | null {
  return toFiniteNumber(word?.startTime ?? word?.start_time ?? word?.start ?? word?.beginTime ?? word?.begin_time);
}

function readWordEndSec(word: any): number | null {
  return toFiniteNumber(word?.endTime ?? word?.end_time ?? word?.end ?? word?.finishTime ?? word?.finish_time);
}

function extractSentenceTimelineItem(payloadJson: any): { start_ms: number; end_ms: number; text: string } | null {
  if (!payloadJson || typeof payloadJson !== 'object') return null;
  const data = payloadJson?.data && typeof payloadJson.data === 'object' ? payloadJson.data : payloadJson;
  const words = getTtsSentenceWords(payloadJson);
  if (words.length < 1) return null;

  let startSec: number | null = null;
  let endSec: number | null = null;
  let textFromWords = '';
  for (const w of words) {
    if (!w || typeof w !== 'object') continue;
    const s = readWordStartSec(w);
    const e = readWordEndSec(w);
    if (s !== null && (startSec === null || s < startSec)) startSec = s;
    if (e !== null && (endSec === null || e > endSec)) endSec = e;
    const part = readWordText(w);
    if (part) textFromWords += part;
  }
  if (startSec === null || endSec === null) return null;
  const start_ms = Math.max(0, Math.round(startSec * 1000));
  const end_ms = Math.max(start_ms, Math.round(endSec * 1000));

  const sentenceText = String(
    (data as any)?.sentence ??
    (data as any)?.text ??
    payloadJson?.sentence ??
    payloadJson?.text ??
    ''
  ).trim();
  const text = sentenceText || textFromWords.trim();
  if (!text) return null;
  return { start_ms, end_ms, text };
}

function extractSentenceTimelineItems(payloadJson: any): Array<{ start_ms: number; end_ms: number; text: string }> {
  const fallback = extractSentenceTimelineItem(payloadJson);
  if (!fallback) return [];

  const words = getTtsSentenceWords(payloadJson);
  if (words.length < 1) return [fallback];

  const segments: Array<{ start_ms: number; end_ms: number; text: string }> = [];
  let currentText = '';
  let currentStartSec: number | null = null;
  let currentEndSec: number | null = null;
  let hasBoundary = false;

  const flush = () => {
    const text = currentText.trim();
    if (!text) {
      currentText = '';
      currentStartSec = null;
      currentEndSec = null;
      return;
    }
    if (currentStartSec === null || currentEndSec === null) {
      segments.length = 0;
      return;
    }
    const start_ms = Math.max(0, Math.round(currentStartSec * 1000));
    const end_ms = Math.max(start_ms, Math.round(currentEndSec * 1000));
    segments.push({ start_ms, end_ms, text });
    currentText = '';
    currentStartSec = null;
    currentEndSec = null;
  };

  for (const w of words) {
    if (!w || typeof w !== 'object') continue;
    const part = readWordText(w);
    if (!part) continue;
    const s = readWordStartSec(w);
    const e = readWordEndSec(w);
    if (currentText.length === 0) {
      currentStartSec = s;
    }
    currentText += part;
    currentEndSec = e;

    if (hasTimelineSplitPunctuation(part)) {
      hasBoundary = true;
      flush();
      if (segments.length === 0) return [fallback];
    }
  }
  flush();
  if (segments.length === 0) return [fallback];

  if (!hasBoundary || segments.length < 2) return [fallback];

  for (const seg of segments) {
    seg.start_ms = Math.min(Math.max(seg.start_ms, fallback.start_ms), fallback.end_ms);
    seg.end_ms = Math.min(Math.max(seg.end_ms, seg.start_ms), fallback.end_ms);
  }

  const filtered = segments.filter((seg) => seg.text.trim().length > 0);
  return filtered.length >= 2 ? filtered : [fallback];
}

export async function synthesizeDoubaoTtsBase64(params: DoubaoTtsSynthesizeParams): Promise<DoubaoTtsSynthesizeResult> {
  const text = String(params.text || '').trim();
  const textType = String(params.textType || '').trim().toLowerCase() === 'ssml' ? 'ssml' : 'plain';
  const speaker = String(params.speaker || '').trim();
  const modelType = String(params.modelType || '').trim();
  const emotion = String(params.emotion || '').trim();
  const speed = typeof params.speed === 'number' && Number.isFinite(params.speed) ? params.speed : undefined;
  const volume = typeof params.volume === 'number' && Number.isFinite(params.volume) ? params.volume : undefined;
  if (!text) throw new Error('missing_text');
  if (!speaker) throw new Error('missing_speaker');
  if (!modelType) throw new Error('missing_model_type');

  const requestId = String(params.requestId || randomUUID());
  const uid = String(params.uid || `uid-${requestId}`);
  const headers: Record<string, string> = {
    'X-Api-App-Id': params.client.appId,
    'X-Api-Access-Key': params.client.accessKey,
    'X-Api-Resource-Id': modelType,
    'X-Api-Request-Id': requestId
  };
  const audioParams: Record<string, string | number | boolean> = { format: 'mp3', enable_timestamp: true };
  if (emotion) audioParams.emotion = emotion;
  if (speed !== undefined) audioParams.speech_rate = speed;
  if (volume !== undefined) audioParams.loudness_rate = volume;
  const reqParams: Record<string, unknown> = {
    speaker,
    audio_params: audioParams
  };
  if (textType === 'ssml') {
    reqParams.ssml = text;
  } else {
    reqParams.text = text;
  }
  const payload = {
    user: { uid },
    req_params: reqParams
  };

  return await new Promise((resolve, reject) => {
    const ws = createWebSocketWithHeaders(params.client.endpoint, headers);
    const audioChunks: Buffer[] = [];
    let sessionId = '';
    let settled = false;
    let timeoutRef: ReturnType<typeof setTimeout> | null = null;
    let usageTextWords: number | undefined;
    let sessionFinishPayload: any = null;
    const timeline: Array<{ start_ms: number; end_ms: number; text: string }> = [];
    let sentenceEndCount = 0;

    const makeTtsError = (message: string, detail?: Record<string, unknown>) => {
      const err = new Error(message) as Error & { upstreamError?: string; raw?: string };
      if (detail) {
        try {
          err.upstreamError = JSON.stringify(detail);
          err.raw = err.upstreamError;
        } catch {
        }
      }
      return err;
    };

    const cleanup = () => {
      if (timeoutRef) {
        clearTimeout(timeoutRef);
        timeoutRef = null;
      }
      try {
        if (typeof ws.close === 'function') ws.close();
      } catch {
      }
    };

    const finishResolve = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const audioBuffer = Buffer.concat(audioChunks);
      if (audioBuffer.length < 1) {
        return reject(
          makeTtsError('empty_audio_response', {
            session_id: sessionId || null,
            status_code: sessionFinishPayload?.status_code ?? sessionFinishPayload?.code ?? null,
            message: sessionFinishPayload?.message || null,
            usage: sessionFinishPayload?.usage || null
          })
        );
      }
      const result: DoubaoTtsSynthesizeResult = {
        audioBase64: audioBuffer.toString('base64'),
        sessionId,
        sentenceCount: timeline.length || sentenceEndCount
      };
      if (usageTextWords !== undefined) result.usageTextWords = usageTextWords;
      if (timeline.length > 0) result.timeline = timeline;
      resolve(result);
    };

    const finishReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error || 'tts_failed')));
    };

    const onAbort = () => finishReject(abortError());
    if (params.signal) {
      if (params.signal.aborted) return finishReject(abortError());
      try {
        params.signal.addEventListener('abort', onAbort, { once: true });
      } catch {
      }
    }

    const bind = (eventName: string, handler: (event: any) => void) => {
      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener(eventName, handler);
      } else {
        (ws as any)[`on${eventName}`] = handler;
      }
    };

    timeoutRef = setTimeout(() => {
      finishReject(new Error(`tts_timeout_${params.client.timeoutMs}`));
    }, params.client.timeoutMs);

    bind('open', () => {
      try {
        const frame = buildStartTaskFrame(payload);
        ws.send(frame);
      } catch (error) {
        finishReject(error);
      }
    });

    bind('error', (event: any) => {
      const message = String(event?.message || event?.error?.message || 'tts_websocket_error');
      finishReject(new Error(message));
    });

    bind('close', () => {
      if (!settled) finishReject(new Error('tts_websocket_closed'));
    });

    bind('message', (event: any) => {
      try {
        const data = event?.data ?? event;
        const frame = parseWsFrame(toBuffer(data));
        if (frame.errorCode !== undefined) {
          const errPayload = parseJsonPayload(frame.payload);
          const errMessage = String(errPayload?.message || errPayload?.error || '').trim();
          const detail = errMessage || frame.payload.toString('utf8').trim() || `upstream_error_${frame.errorCode}`;
          return finishReject(
            makeTtsError(detail, {
              error_code: frame.errorCode,
              payload: errPayload || frame.payload.toString('utf8').trim() || null
            })
          );
        }
        if (frame.sessionId) sessionId = frame.sessionId;

        const eventCode = Number(frame.eventCode || 0);
        if (eventCode === EVENT_TTS_RESPONSE) {
          if (frame.payload.length > 0) audioChunks.push(frame.payload);
          return;
        }
        if (eventCode === EVENT_TTS_SENTENCE_START) {
          return;
        }
        if (eventCode === EVENT_TTS_SENTENCE_END) {
          sentenceEndCount += 1;
          const payloadJson = parseJsonPayload(frame.payload);
          const items = payloadJson ? extractSentenceTimelineItems(payloadJson) : [];
          if (items.length > 0) timeline.push(...items);
          return;
        }
        if (eventCode === EVENT_SESSION_FINISHED) {
          const payloadJson = parseJsonPayload(frame.payload);
          sessionFinishPayload = payloadJson || null;
          const statusCode = Number(payloadJson?.status_code || payloadJson?.code || 0);
          if (statusCode && statusCode !== 20000000) {
            const message = String(payloadJson?.message || '').trim() || `upstream_status_${statusCode}`;
            return finishReject(
              makeTtsError(message, {
                status_code: statusCode,
                payload: payloadJson || null
              })
            );
          }
          const usageValue = Number(payloadJson?.usage?.text_words || payloadJson?.usage?.textWords || 0);
          if (Number.isFinite(usageValue) && usageValue > 0) usageTextWords = usageValue;
          return finishResolve();
        }
      } catch (error) {
        finishReject(error);
      }
    });
  });
}
