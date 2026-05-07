import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOG_DIR = path.join(__dirname, 'logs');
const LOG_PATH = path.join(LOG_DIR, 'audio-speaker-mapping.jsonl');

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR);
}

function toJsonValue(input: unknown, depth = 0): Json {
  if (depth > 6) return '[MaxDepth]';
  if (input === null) return null;
  if (typeof input === 'boolean' || typeof input === 'number') return input;
  if (typeof input === 'string') return input;
  if (Array.isArray(input)) return input.map(v => toJsonValue(v, depth + 1));
  if (typeof input === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(input as any)) {
      const key = String(k || '').trim().toLowerCase();
      if (key.includes('secret') || key.includes('signature') || key.includes('authorization') || key.includes('token')) continue;
      out[k] = toJsonValue(v, depth + 1);
    }
    return out;
  }
  return String(input);
}

export async function appendAudioSpeakerMappingLog(entry: Record<string, unknown>) {
  ensureLogDir();
  const payload = toJsonValue({ ts: new Date().toISOString(), ...entry });
  await fs.promises.appendFile(LOG_PATH, JSON.stringify(payload) + '\n', 'utf8');
}
