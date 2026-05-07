import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOG_DIR = path.join(__dirname, 'logs');
const LOG_PATH = path.join(LOG_DIR, 'image-generation.jsonl');

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR);
}

function safeUrlForLog(input: string) {
  try {
    const u = new URL(input);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return input;
  }
}

function isSensitiveKey(key: string) {
  const k = key.trim().toLowerCase();
  return (
    k === 'authorization' ||
    k === 'signature' ||
    k === 'secret' ||
    k === 'secretkey' ||
    k === 'secret_key' ||
    k === 'accesskey' ||
    k === 'access_key' ||
    k === 'accesskeyid' ||
    k === 'access_key_id' ||
    k === 'apikey' ||
    k === 'api_key' ||
    k === 'token' ||
    k === 'password' ||
    k.endsWith('_signature') ||
    k.endsWith('_secret') ||
    k.endsWith('_secret_key') ||
    k.endsWith('_access_key') ||
    k.endsWith('_api_key')
  );
}

function toJsonValue(input: unknown, depth = 0): Json {
  if (depth > 6) return '[MaxDepth]';
  if (input === null) return null;
  if (typeof input === 'boolean' || typeof input === 'number') return input;
  if (typeof input === 'string') {
    if (/^https?:\/\//i.test(input)) return safeUrlForLog(input);
    return input;
  }
  if (Array.isArray(input)) return input.map(v => toJsonValue(v, depth + 1));
  if (typeof input === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(input as any)) {
      if (isSensitiveKey(k)) continue;
      out[k] = toJsonValue(v, depth + 1);
    }
    return out;
  }
  return String(input);
}

export function sha256Hex(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

export async function appendImageGenLog(entry: Record<string, unknown>) {
  ensureLogDir();
  const base = { ts: new Date().toISOString(), ...entry };
  const sanitized = toJsonValue(base);
  await fs.promises.appendFile(LOG_PATH, JSON.stringify(sanitized) + '\n', 'utf8');
}

