import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { spawn } from 'child_process';
import { createHash, createHmac, randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool, { initDatabase } from './db.js';
import { jimengGenerateSingleImage, jimengGenerateSingleVideo } from './jimeng.js';
import { appendStoryboardImageGenLog } from './storyboardImageGenLog.js';
import { appendAudioSpeakerMappingLog } from './audioSpeakerMappingLog.js';
import { appendStoryboardAudioGenLog } from './storyboardAudioGenLog.js';
import { appendStoryboardImageWindowLog } from './storyboardImageWindowLog.js';
import { getDoubaoTtsClientConfigFromEnv, synthesizeDoubaoTtsBase64 } from './doubaoTts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;
const ARK_API_KEY = process.env.ARK_API_KEY || '';
const ARK_RESPONSES_URL = 'https://ark.cn-beijing.volces.com/api/v3/responses';
const ARK_MODEL_ID = 'deepseek-v3-2-251201';
const SCRIPT_PLANNING_USAGE = '剧本策划';
const ROLE_IMAGE_GEN_USAGE = '角色生图';
const STORYBOARD_IMAGE_GEN_USAGE = '分镜生图';
const STORYBOARD_VIDEO_GEN_USAGE = '分镜视频生成';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const AUTH_TOKEN_EXPIRES_IN = '7d';
const REMOTE_URL_EXPIRES_IN_MS = 24 * 60 * 60 * 1000;
const REMOTE_URL_PROBE_TIMEOUT_MS = 2500;
const REMOTE_URL_PROBE_CACHE_MS = 2 * 60 * 1000;
const LOCAL_MEDIA_SUBDIR = 'generated';
const STORYBOARD_TTS_CONCURRENCY = 10;
const CREATE_PROJECT_ATTACHMENT_MAX_SIZE = 10 * 1024 * 1024;
const DEFAULT_WINDOWS_FFMPEG_BIN_DIR = '';
const FFMPEG_BIN_DIR = (() => {
  const candidates = [
    String(process.env.FFMPEG_BIN_DIR || '').trim(),
    process.platform === 'win32' ? DEFAULT_WINDOWS_FFMPEG_BIN_DIR : ''
  ].filter(Boolean);
  for (const candidate of candidates) {
    const normalized = path.resolve(candidate);
    try {
      if (fs.existsSync(normalized)) return normalized;
    } catch {
      continue;
    }
  }
  return '';
})();

type ProjectStatus = 'creating' | 'generating' | 'completed' | 'failed';
type ProjectVersionStatus = 'creating' | 'generating' | 'completed' | 'failed';
type ProjectChangeType = 'initial' | 'agent_edit' | 'media_select' | 'media_regenerate' | 'storyboard_generate';

const projectAbortControllers = new Map<string, AbortController>();
const remoteUrlProbeCache = new Map<string, { ok: boolean; expiresAt: number }>();
const pendingMediaBackupIds = new Set<string>();
let mediaBackupDraining = false;
const storyboardExportTasks = new Map<string, StoryboardExportTaskRecord>();
let ffmpegAvailabilityChecked = false;
let ffmpegAvailabilityError = '';

type StoryboardExportType = 'full_video' | 'all_shots';
type StoryboardExportTaskStatus = 'submitting' | 'processing' | 'completed' | 'failed';
type StoryboardExportTaskRecord = {
  id: string;
  userId: number;
  projectId: string;
  versionId: string;
  exportType: StoryboardExportType;
  status: StoryboardExportTaskStatus;
  progress: number;
  message: string;
  fileName: string;
  downloadUrl: string;
  outputFilePath: string;
  startedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  error: string;
};

type ExportStoryboardShot = {
  shotIndex: number;
  shotNo: string;
  mediaType: 'image' | 'video';
  mediaPath: string;
  audioPath: string;
  subtitleTimeline: Array<{ start_ms: number; end_ms: number; text: string }>;
  subtitleText: string;
};

type AuthRole = 'user' | 'admin';
type AttachmentFormat = 'pdf' | 'docx' | 'md' | 'txt';
type ParsedAttachmentContent = {
  fileName: string;
  format: AttachmentFormat;
  text: string;
};
type AttachmentSource = {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
};

class AttachmentValidationError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AttachmentValidationError';
    this.status = status;
  }
}

const SUPPORTED_ATTACHMENT_MIME_TO_FORMAT: Record<string, AttachmentFormat> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/markdown': 'md',
  'text/plain': 'txt'
};

function normalizeBase64Content(raw: unknown) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  if (value.startsWith('data:')) {
    const idx = value.indexOf('base64,');
    if (idx >= 0) return value.slice(idx + 'base64,'.length).trim();
  }
  return value;
}

function resolveAttachmentFormat(fileName: string, mimeType: string): AttachmentFormat | '' {
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.md' || ext === '.markdown') return 'md';
  if (ext === '.txt') return 'txt';
  if (ext) return '';
  const normalizedMime = String(mimeType || '').toLowerCase().trim();
  return SUPPORTED_ATTACHMENT_MIME_TO_FORMAT[normalizedMime] || '';
}

function normalizeAttachmentText(text: string) {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

async function extractPdfText(buffer: Buffer) {
  const mod: any = await import('pdf-parse');
  const PDFParseCtor = mod?.PDFParse || mod?.default?.PDFParse || mod?.default;
  if (typeof PDFParseCtor !== 'function') {
    throw new Error('pdf parser constructor not found');
  }
  const parser = new PDFParseCtor({ data: buffer });
  try {
    const parsed = await parser.getText();
    return normalizeAttachmentText(parsed?.text || '');
  } finally {
    await parser.destroy?.().catch(() => {});
  }
}

async function extractDocxText(buffer: Buffer) {
  const mod: any = await import('mammoth');
  const mammoth = mod?.default || mod;
  const parsed = await mammoth.extractRawText({ buffer });
  return normalizeAttachmentText(parsed?.value || '');
}

async function parseAttachmentContent(source: AttachmentSource): Promise<ParsedAttachmentContent> {
  const fileName = String(source.fileName || '').trim();
  const mimeType = String(source.mimeType || '').trim();
  const format = resolveAttachmentFormat(fileName, mimeType);
  if (!format) {
    throw new AttachmentValidationError('Unsupported attachment format. Only pdf/docx/md/txt are allowed.');
  }

  let text = '';
  try {
    if (format === 'pdf') text = await extractPdfText(source.buffer);
    if (format === 'docx') text = await extractDocxText(source.buffer);
    if (format === 'md' || format === 'txt') text = normalizeAttachmentText(source.buffer.toString('utf8'));
  } catch {
    throw new AttachmentValidationError('Failed to parse attachment content.');
  }

  if (!text) {
    throw new AttachmentValidationError('Attachment content is empty after parsing.');
  }

  return { fileName, format, text };
}

function extractAttachmentFromJsonBody(body: any): AttachmentSource | null {
  if (!body || typeof body !== 'object') return null;
  const attachment = body.attachment;
  if (!attachment || typeof attachment !== 'object') return null;

  const fileName = String(attachment.fileName || attachment.name || '').trim();
  const mimeType = String(attachment.mimeType || attachment.type || '').trim();
  const base64Content = normalizeBase64Content(
    attachment.contentBase64 ?? attachment.base64 ?? attachment.dataBase64 ?? attachment.data
  );
  if (!fileName || !base64Content) {
    throw new AttachmentValidationError('Invalid attachment payload.');
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64Content, 'base64');
  } catch {
    throw new AttachmentValidationError('Invalid attachment base64 payload.');
  }
  if (!buffer.length) {
    throw new AttachmentValidationError('Invalid attachment payload.');
  }
  return { fileName, mimeType, buffer };
}

function extractAttachmentFromRequest(req: express.Request): AttachmentSource | null {
  const uploadFile = (req as any).file as Express.Multer.File | undefined;
  if (uploadFile && Buffer.isBuffer(uploadFile.buffer) && uploadFile.buffer.length > 0) {
    return {
      fileName: String(uploadFile.originalname || '').trim(),
      mimeType: String(uploadFile.mimetype || '').trim(),
      buffer: uploadFile.buffer
    };
  }
  return extractAttachmentFromJsonBody(req.body);
}

function buildProjectInputContent(inspiration: string, attachmentText: string) {
  if (attachmentText && inspiration) return `${attachmentText}\n\n补充需求：${inspiration}`;
  if (attachmentText) return attachmentText;
  return inspiration;
}

function signAccessToken(userId: number, role: AuthRole) {
  return jwt.sign({ sub: String(userId), role }, JWT_SECRET, { expiresIn: AUTH_TOKEN_EXPIRES_IN });
}

function parseBearerToken(authHeader: unknown) {
  if (typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice('bearer '.length).trim();
  return token || null;
}

async function getUserById(userId: number) {
  const [rows] = await pool.query('SELECT id, username, role FROM users WHERE id = ? LIMIT 1', [userId]);
  const user = (rows as any[])[0];
  return user
    ? { id: Number(user.id), username: String(user.username), role: (String(user.role || 'user') as AuthRole) }
    : null;
}

async function authRequired(req: express.Request, res: express.Response, next: express.NextFunction) {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    const userId = Number(payload?.sub);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const user = await getUserById(userId);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    (req as any).user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

async function adminRequired(req: express.Request, res: express.Response, next: express.NextFunction) {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    if (payload?.role !== 'admin') return res.status(401).json({ error: 'Unauthorized' });
    const userId = Number(payload?.sub);
    if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
    const user = await getUserById(userId);
    if (!user || user.role !== 'admin') return res.status(401).json({ error: 'Unauthorized' });
    (req as any).user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

const SCRIPT_PLANNING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    项目名称: { type: 'string' },
    策划文档: {
      type: 'object',
      additionalProperties: false,
      properties: {
        视觉风格: {
          type: 'object',
          additionalProperties: false,
          properties: {
            风格名称: {
              type: 'string',
              enum: ['写实风格', '国漫风格', '日漫二次元', '韩漫二次元', '油画风格', '电影风格']
            },
            风格描述: { type: 'string' }
          },
          required: ['风格名称', '风格描述']
        },
        角色列表: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              角色名称: { type: 'string' },
              角色配音: { type: 'string' },
              角色提示词: { type: 'string' },
              角色费名: { type: 'string' }
            },
            required: ['角色名称', '角色配音', '角色提示词', '角色费名']
          },
          minItems: 1
        },
        场景列表: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              场景名称: { type: 'string' },
              场景提示词: { type: 'string' }
            },
            required: ['场景名称', '场景提示词']
          },
          minItems: 1
        },
        旁白音色: { type: 'string' },
        分镜列表: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              分镜序号: { type: 'string' },
              画面描述: { type: 'string' },
              配音角色: { type: 'string' },
              台词内容: { type: 'string' },
              角色场景: { type: 'array', items: { type: 'string' } },
              图生视频提示词: { type: 'string' }
            },
            required: ['分镜序号', '画面描述', '配音角色', '台词内容', '角色场景', '图生视频提示词']
          },
          minItems: 1
        },
        背景音乐: { type: 'string' }
      },
      required: ['视觉风格', '角色列表', '场景列表', '旁白音色', '分镜列表', '背景音乐']
    }
  },
  required: ['项目名称', '策划文档']
} as const;

function getPlanningRequirementText(doc: any) {
  if (!doc || typeof doc !== 'object') return '';
  const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : null;
  if (!plan) return '';
  return typeof plan.剧本需求 === 'string' ? plan.剧本需求.trim() : '';
}

function assignPlanningRequirementText(doc: any, requirementText: string) {
  if (!doc || typeof doc !== 'object') return;
  if (!doc.策划文档 || typeof doc.策划文档 !== 'object') {
    doc.策划文档 = {};
  }
  doc.策划文档.剧本需求 = String(requirementText || '').trim();
}

function ensurePlanningRequirementText(doc: any, fallbackRequirementText: string) {
  const current = getPlanningRequirementText(doc);
  assignPlanningRequirementText(doc, current || fallbackRequirementText);
}

const SCRIPT_PLANNING_AGENT_EDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    updatedPlanningDoc: SCRIPT_PLANNING_SCHEMA,
    agentReport: {
      type: 'object',
      additionalProperties: false,
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              stepKey: { type: 'string', enum: ['视觉风格', '角色形象', '场景画面', '镜头语言'] },
              status: { type: 'string', enum: ['completed', 'failed', 'skipped'] },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    name: { type: 'string' },
                    status: { type: 'string', enum: ['completed', 'failed', 'skipped'] }
                  },
                  required: ['name', 'status']
                }
              }
            },
            required: ['stepKey', 'status']
          }
        },
        summary: { type: 'string' }
      },
      required: ['steps']
    }
    ,
    imageActions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scope: { type: 'string', enum: ['role', 'scene'] },
          itemName: { type: 'string' },
          itemId: { type: 'integer', minimum: 1 },
          prompt: { type: 'string' }
        },
        required: ['scope', 'itemName']
      }
    },
    imageResults: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scope: { type: 'string', enum: ['role', 'scene'] },
          item_id: { type: 'integer', minimum: 1 },
          index: { type: 'integer', minimum: 0 },
          name: { type: 'string' },
          status: { type: 'string', enum: ['submitting', 'generating', 'done', 'failed'] },
          task_id: { type: 'string' },
          image_url: { type: 'string' },
          error: { type: 'string' }
        },
        required: ['scope', 'item_id', 'name', 'status']
      }
    }
  },
  required: ['updatedPlanningDoc', 'agentReport']
} as const;

function writeSse(res: express.Response, data: string, event?: string) {
  if (event) res.write(`event: ${event}\n`);
  const lines = data.split('\n');
  for (const line of lines) {
    res.write(`data: ${line}\n`);
  }
  res.write('\n');
}

function safeWriteSse(res: express.Response, data: string, event?: string) {
  try {
    if ((res as any).writableEnded || (res as any).destroyed) return false;
    writeSse(res, data, event);
    return true;
  } catch {
    return false;
  }
}

async function appendLlmLog(entry: Record<string, any>) {
  const logDir = path.join(__dirname, 'logs');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir);
  const logPath = path.join(logDir, 'llm-calls.jsonl');
  await fs.promises.appendFile(logPath, JSON.stringify(entry) + '\n', 'utf8');
}

function truncateForLog(text: string, limit: number) {
  const s = String(text || '');
  if (s.length <= limit) return { text: s, truncated: false, length: s.length };
  return { text: s.slice(0, limit), truncated: true, length: s.length };
}

function safeJsonStringify(value: any) {
  try {
    return JSON.stringify(value);
  } catch {
    return '[Unserializable]';
  }
}

function extractOutputTextFromArkResponse(response: any) {
  const out: string[] = [];
  const outputItems = Array.isArray(response?.output) ? response.output : [];
  for (const item of outputItems) {
    const content = Array.isArray(item?.content) ? item.content : [];
    for (const c of content) {
      if (c?.type === 'output_text' && typeof c?.text === 'string') out.push(c.text);
    }
  }
  if (out.length > 0) return out.join('');
  if (typeof response?.output_text === 'string') return response.output_text;
  if (typeof response?.text === 'string') return response.text;
  return '';
}

function extractJsonCandidate(text: string) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();

  const startObj = raw.indexOf('{');
  const endObj = raw.lastIndexOf('}');
  if (startObj !== -1 && endObj !== -1 && endObj > startObj) return raw.slice(startObj, endObj + 1);

  const startArr = raw.indexOf('[');
  const endArr = raw.lastIndexOf(']');
  if (startArr !== -1 && endArr !== -1 && endArr > startArr) return raw.slice(startArr, endArr + 1);

  return null;
}

function parseJsonWithFallback(text: string) {
  const raw = String(text ?? '').trim();
  const candidates = [raw, extractJsonCandidate(raw)].filter(Boolean) as string[];
  const tried = new Set<string>();
  for (const c of candidates) {
    if (tried.has(c)) continue;
    tried.add(c);
    try {
      return { ok: true as const, value: JSON.parse(c), candidate: c };
    } catch {
    }
  }
  return { ok: false as const, error: 'JSON parse failed' };
}

async function getPromptByUsage(usage: string) {
  const [rows] = await pool.query(
    'SELECT purpose, prompt, updated_at FROM prompts WHERE purpose = ? LIMIT 1',
    [usage]
  );
  const list = rows as any[];
  const row = list[0];
  if (!row) return null;
  return { usage: row.purpose, prompt: row.prompt, updated_at: row.updated_at };
}

function normalizeKey(s: any) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function escapeSsmlText(value: string) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parsePauseTokenToMs(raw: string) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return null;
  if (value.endsWith('ms')) {
    const ms = Number(value.slice(0, -2));
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return Math.round(ms);
  }
  if (value.endsWith('s')) {
    const seconds = Number(value.slice(0, -1));
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.round(seconds * 1000);
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.round(seconds * 1000);
}

function normalizePauseMs(ms: number) {
  const rounded = Math.round(ms / 500) * 500;
  return Math.max(500, Math.min(10000, rounded));
}

function convertPauseMarkersToSsml(text: string) {
  const source = String(text || '');
  const markerPattern = /\[停顿\s*([0-9]+(?:\.[0-9]+)?)s\]/g;
  let cursor = 0;
  let hasPause = false;
  const parts: string[] = [];
  let matched: RegExpExecArray | null = null;
  while ((matched = markerPattern.exec(source)) !== null) {
    hasPause = true;
    const start = matched.index;
    if (start > cursor) {
      parts.push(escapeSsmlText(source.slice(cursor, start)));
    }
    const ms = parsePauseTokenToMs(`${String(matched[1] || '')}s`);
    if (!ms) {
      parts.push(escapeSsmlText(matched[0]));
    } else {
      parts.push(`<break time="${normalizePauseMs(ms)}ms"/>`);
    }
    cursor = start + matched[0].length;
  }
  if (cursor < source.length) parts.push(escapeSsmlText(source.slice(cursor)));
  if (!hasPause) return null;
  return `<speak>${parts.join('')}</speak>`;
}

function resolveTtsInputText(params: { text: string; ttsText?: string; textType?: string }) {
  const text = String(params.text || '').trim();
  const ttsText = String(params.ttsText || '').trim();
  const normalizedTextType = String(params.textType || '').trim().toLowerCase() === 'ssml' ? 'ssml' : 'plain';
  if (ttsText) {
    return {
      ttsText,
      textType: normalizedTextType
    } as const;
  }
  if (normalizedTextType === 'ssml' && text) {
    return {
      ttsText: text,
      textType: 'ssml' as const
    };
  }
  if (text.includes('<break') || /^<speak[\s>]/i.test(text)) {
    return {
      ttsText: text,
      textType: 'ssml' as const
    };
  }
  const fromMarker = convertPauseMarkersToSsml(text);
  if (fromMarker) {
    return {
      ttsText: fromMarker,
      textType: 'ssml' as const
    };
  }
  return {
    ttsText: text,
    textType: 'plain' as const
  };
}

type VolcCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
};

type SpeakerClientConfig = {
  host: string;
  region: string;
  service: string;
  version: string;
  resourceIds: string[];
  credentials: VolcCredentials;
};

type ApiSpeakerItem = {
  voice_type: string;
  name: string;
  avatar: string;
  gender: string;
  age: string;
  languages: string[];
  language_texts: string[];
  categories: string[];
  normal_labels: string[];
  special_labels: string[];
  tags: string[];
  emotions: string[];
  emotion_options?: Array<{ label: string; value: string }>;
  trial_url: string;
  short_trial_url: string;
  description: string;
  resource_id: string;
};

type AudioSpeakerConfigItem = {
  id: number;
  resource_id: string;
  voice_type: string;
  name: string;
  gender: string;
  age: string;
  language: string;
  features: string;
  emotions_json: string;
  emotions: string[];
  emotion_options: Array<{ label: string; value: string }>;
  description: string;
  trial_url: string;
  avatar: string;
  sort_order: number;
  created_at?: string | Date | null;
  updated_at?: string | Date | null;
};

function requireEnvValue(name: string, value: unknown) {
  const v = String(value ?? '').trim();
  if (!v || v === 'REPLACE_ME' || v === 'replace_me') throw new Error(`Missing ${name} in .env`);
  return v;
}

function splitEnvList(raw: unknown) {
  return String(raw ?? '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean);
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
  return { signedHeaders, canonicalHeaders };
}

function signVolcRequest(params: {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  credentials: VolcCredentials;
}) {
  const xDate = formatXDate(new Date());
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
  return { headers: { ...headers, Authorization: authorization } };
}

function getSpeakerClientConfigFromEnv(): SpeakerClientConfig {
  const accessKeyId = requireEnvValue('VOLC_SPEAKER_ACCESS_KEY_ID', process.env.VOLC_SPEAKER_ACCESS_KEY_ID);
  const secretAccessKey = requireEnvValue('VOLC_SPEAKER_SECRET_ACCESS_KEY', process.env.VOLC_SPEAKER_SECRET_ACCESS_KEY);
  const resourceIds = splitEnvList(process.env.VOLC_SPEAKER_RESOURCE_IDS);
  if (resourceIds.length === 0) throw new Error('Missing VOLC_SPEAKER_RESOURCE_IDS in .env');
  const host = String(process.env.VOLC_SPEAKER_HOST || 'open.volcengineapi.com').trim() || 'open.volcengineapi.com';
  const region = String(process.env.VOLC_SPEAKER_REGION || 'cn-beijing').trim() || 'cn-beijing';
  const service = String(process.env.VOLC_SPEAKER_SERVICE || 'speech_saas_prod').trim() || 'speech_saas_prod';
  const version = String(process.env.VOLC_SPEAKER_VERSION || '2025-05-20').trim() || '2025-05-20';
  return { host, region, service, version, resourceIds, credentials: { accessKeyId, secretAccessKey } };
}

function parseQueryStringArray(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input
      .flatMap(it => String(it ?? '').split(','))
      .map(v => v.trim())
      .filter(Boolean);
  }
  if (typeof input === 'string') {
    return input
      .split(',')
      .map(v => v.trim())
      .filter(Boolean);
  }
  return [];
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

type ProjectMediaRow = {
  id: string;
  image_url?: string | null;
  remote_url?: string | null;
  local_url?: string | null;
  generated_at?: string | Date | null;
  remote_expires_at?: string | Date | null;
  created_at?: string | Date | null;
  sync_status?: string | null;
};

function trimMediaUrl(value: unknown) {
  return String(value ?? '').trim();
}

function parseDateValue(value: unknown) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

function resolveMediaStorageDir() {
  return path.join(uploadDir, LOCAL_MEDIA_SUBDIR);
}

function detectImageFileExtension(remoteUrl: string, contentType: string) {
  const lowerType = String(contentType || '').toLowerCase();
  if (lowerType.includes('image/png')) return '.png';
  if (lowerType.includes('image/jpeg') || lowerType.includes('image/jpg')) return '.jpg';
  if (lowerType.includes('image/webp')) return '.webp';
  if (lowerType.includes('image/gif')) return '.gif';
  if (lowerType.includes('image/bmp')) return '.bmp';
  if (lowerType.includes('image/svg')) return '.svg';
  try {
    const pathname = new URL(remoteUrl).pathname || '';
    const ext = path.extname(pathname).toLowerCase();
    if (ext && ext.length <= 10) return ext;
  } catch {
  }
  return '.jpg';
}

function sanitizeStorageSegment(value: string) {
  const cleaned = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'unknown';
}

function detectVideoFileExtension(remoteUrl: string, contentType: string) {
  const lowerType = String(contentType || '').toLowerCase();
  if (lowerType.includes('video/mp4')) return '.mp4';
  if (lowerType.includes('video/webm')) return '.webm';
  if (lowerType.includes('video/quicktime')) return '.mov';
  if (lowerType.includes('video/x-matroska')) return '.mkv';
  try {
    const pathname = new URL(remoteUrl).pathname || '';
    const ext = path.extname(pathname).toLowerCase();
    if (ext && ext.length <= 10) return ext;
  } catch {
  }
  return '.mp4';
}

async function probeRemoteUrlReachable(url: string) {
  const now = Date.now();
  const cached = remoteUrlProbeCache.get(url);
  if (cached && cached.expiresAt > now) return cached.ok;

  let ok = false;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort();
  }, REMOTE_URL_PROBE_TIMEOUT_MS);

  try {
    const headResp = await fetch(url, { method: 'HEAD', signal: controller.signal, redirect: 'follow' });
    if (headResp.status === 405) {
      const getResp = await fetch(url, { method: 'GET', signal: controller.signal, redirect: 'follow' });
      ok = getResp.ok;
    } else {
      ok = headResp.ok;
    }
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }

  remoteUrlProbeCache.set(url, { ok, expiresAt: now + REMOTE_URL_PROBE_CACHE_MS });
  return ok;
}

async function resolveMediaUrlByStrategy(row: ProjectMediaRow, now = new Date()) {
  const remoteUrl = trimMediaUrl(row.remote_url || row.image_url);
  const localUrl = trimMediaUrl(row.local_url);
  if (!remoteUrl && !localUrl) return '';
  if (!remoteUrl) return localUrl;
  if (!localUrl) return remoteUrl;

  const generatedAt = parseDateValue(row.generated_at || row.created_at);
  const remoteExpiresAt = parseDateValue(row.remote_expires_at) || (generatedAt ? new Date(generatedAt.getTime() + REMOTE_URL_EXPIRES_IN_MS) : null);
  if (remoteExpiresAt && now.getTime() >= remoteExpiresAt.getTime()) {
    return localUrl || remoteUrl;
  }

  const reachable = await probeRemoteUrlReachable(remoteUrl);
  if (reachable) return remoteUrl;
  console.warn(`[project_media] remote_url unreachable, fallback local_url, media_id=${row.id}`);
  return localUrl || remoteUrl;
}

async function saveRemoteImageToLocal(mediaId: string, remoteUrl: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort();
  }, 15000);
  try {
    const response = await fetch(remoteUrl, { method: 'GET', signal: controller.signal, redirect: 'follow' });
    if (!response.ok) {
      throw new Error(`download_failed_${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1) throw new Error('download_empty');

    const storageDir = resolveMediaStorageDir();
    await fs.promises.mkdir(storageDir, { recursive: true });
    const ext = detectImageFileExtension(remoteUrl, response.headers.get('content-type') || '');
    const fileName = `${mediaId}${ext}`;
    const filePath = path.join(storageDir, fileName);
    await fs.promises.writeFile(filePath, bytes);
    return `/uploads/${LOCAL_MEDIA_SUBDIR}/${fileName}`;
  } finally {
    clearTimeout(timer);
  }
}

async function saveRemoteStoryboardVideoToLocal(params: {
  projectId: string;
  versionId: string;
  shotId: number;
  remoteUrl: string;
  taskId?: string;
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort();
  }, 60000);
  try {
    const response = await fetch(params.remoteUrl, { method: 'GET', signal: controller.signal, redirect: 'follow' });
    if (!response.ok) {
      throw new Error(`video_download_failed_${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1) throw new Error('video_download_empty');

    const projectSegment = sanitizeStorageSegment(params.projectId);
    const versionSegment = sanitizeStorageSegment(params.versionId);
    const shotSegment = `shot-${Math.max(1, Math.trunc(params.shotId || 0))}`;
    const storageDir = path.join(resolveMediaStorageDir(), 'projects', projectSegment, 'versions', versionSegment, 'shots', shotSegment);
    await fs.promises.mkdir(storageDir, { recursive: true });

    const ext = detectVideoFileExtension(params.remoteUrl, response.headers.get('content-type') || '');
    const taskSegment = sanitizeStorageSegment(String(params.taskId || randomUUID()));
    const fileName = `${Date.now()}-${taskSegment}${ext}`;
    const filePath = path.join(storageDir, fileName);
    await fs.promises.writeFile(filePath, bytes);

    return `/uploads/${LOCAL_MEDIA_SUBDIR}/projects/${projectSegment}/versions/${versionSegment}/shots/${shotSegment}/${fileName}`;
  } finally {
    clearTimeout(timer);
  }
}

async function syncMediaToLocal(mediaId: string, trigger: string) {
  const [rows] = await pool.query(
    'SELECT id, image_url, remote_url, local_url, sync_status FROM project_media WHERE id = ? LIMIT 1',
    [mediaId]
  );
  const row = (rows as any[])[0] as ProjectMediaRow | undefined;
  if (!row) return;
  const existingLocal = trimMediaUrl(row.local_url);
  if (existingLocal && String(row.sync_status || '') === 'synced') return;

  const remoteUrl = trimMediaUrl(row.remote_url || row.image_url);
  if (!remoteUrl) {
    await pool.query('UPDATE project_media SET sync_status = ?, sync_error = ? WHERE id = ? LIMIT 1', ['failed', 'missing_remote_url', mediaId]);
    return;
  }

  try {
    const localUrl = await saveRemoteImageToLocal(mediaId, remoteUrl);
    await pool.query(
      'UPDATE project_media SET local_url = ?, sync_status = ?, sync_error = NULL WHERE id = ? LIMIT 1',
      [localUrl, 'synced', mediaId]
    );
  } catch (error: any) {
    const msg = String(error?.message || error || 'sync_failed').slice(0, 500);
    await pool.query(
      'UPDATE project_media SET sync_status = ?, sync_error = ? WHERE id = ? LIMIT 1',
      ['failed', msg, mediaId]
    );
    console.error(`[project_media] local sync failed (${trigger}), media_id=${mediaId}:`, msg);
  }
}

async function drainMediaBackupQueue() {
  if (mediaBackupDraining) return;
  mediaBackupDraining = true;
  try {
    while (pendingMediaBackupIds.size > 0) {
      const first = pendingMediaBackupIds.values().next().value;
      const mediaId = typeof first === 'string' ? first : '';
      if (!mediaId) {
        pendingMediaBackupIds.clear();
        break;
      }
      pendingMediaBackupIds.delete(mediaId);
      await syncMediaToLocal(mediaId, 'queue');
    }
  } finally {
    mediaBackupDraining = false;
  }
}

function enqueueMediaBackup(mediaId: string) {
  const id = String(mediaId || '').trim();
  if (!id) return;
  pendingMediaBackupIds.add(id);
  void drainMediaBackupQueue();
}

async function scheduleMediaCompensationBatch(trigger: string) {
  const limit = toSafePositiveInt(process.env.MEDIA_SYNC_RETRY_BATCH_SIZE, 50, 1, 200);
  const [rows] = await pool.query(
    `SELECT id
     FROM project_media
     WHERE TRIM(COALESCE(remote_url, '')) <> ''
       AND (TRIM(COALESCE(local_url, '')) = '' OR sync_status = 'failed')
     ORDER BY created_at DESC
     LIMIT ?`,
    [limit]
  );
  for (const row of rows as any[]) {
    const mediaId = String(row?.id || '').trim();
    if (!mediaId) continue;
    pendingMediaBackupIds.add(mediaId);
  }
  if ((rows as any[]).length > 0) {
    console.log(`[project_media] compensation enqueued (${trigger}), count=${(rows as any[]).length}`);
  }
  void drainMediaBackupQueue();
}

function dedupeStringList(values: unknown[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const s = String(v ?? '').trim();
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function parseJsonStringArray(raw: unknown) {
  const text = String(raw ?? '').trim();
  if (!text) return [] as string[];
  try {
    const value = JSON.parse(text);
    return dedupeStringList(Array.isArray(value) ? value : []);
  } catch {
    return [] as string[];
  }
}

function dedupeEmotionOptions(values: Array<{ label: string; value: string }>) {
  const out: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  for (const item of values) {
    const label = String(item?.label || '').trim();
    const value = String(item?.value || '').trim();
    if (!label || !value) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ label, value });
  }
  return out;
}

function parseJsonEmotionOptions(raw: unknown) {
  const text = String(raw ?? '').trim();
  if (!text) return [] as Array<{ label: string; value: string }>;
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [] as Array<{ label: string; value: string }>;
    const normalized = parsed.map((item: any) => {
      if (typeof item === 'string') {
        const value = String(item || '').trim();
        return { label: value, value };
      }
      const label = String(item?.label ?? item?.Label ?? item?.value ?? item?.Value ?? '').trim();
      const value = String(item?.value ?? item?.Value ?? item?.label ?? item?.Label ?? '').trim();
      return { label, value };
    });
    return dedupeEmotionOptions(normalized);
  } catch {
    return [] as Array<{ label: string; value: string }>;
  }
}

function parseSpeakerEmotionLabels(raw: unknown) {
  if (!Array.isArray(raw)) return [] as string[];
  return dedupeStringList(
    raw.map((item: any) => {
      if (typeof item === 'string') return item;
      return item?.Label;
    })
  );
}

function parseSpeakerEmotionOptions(raw: unknown) {
  if (!Array.isArray(raw)) return [] as Array<{ label: string; value: string }>;
  return dedupeEmotionOptions(
    raw.map((item: any) => {
      if (typeof item === 'string') {
        const value = String(item || '').trim();
        return { label: value, value };
      }
      const label = String(item?.Label ?? item?.label ?? item?.Value ?? item?.value ?? '').trim();
      const value = String(item?.Value ?? item?.value ?? item?.Label ?? item?.label ?? '').trim();
      return { label, value };
    })
  );
}

function normalizeEmotionLabelsInput(raw: unknown) {
  if (Array.isArray(raw)) {
    const normalized = raw.map((item: any) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') return item?.Label || item?.label || item?.value;
      return '';
    });
    return dedupeStringList(normalized);
  }
  const text = String(raw ?? '').trim();
  if (!text) return [] as string[];
  return dedupeStringList(
    text
      .split(/[、,，/|;；\n]/)
      .map(item => String(item || '').trim())
      .filter(Boolean)
  );
}

function normalizeEmotionOptionsInput(raw: unknown) {
  if (Array.isArray(raw)) {
    const normalized = raw.map((item: any) => {
      if (typeof item === 'string') {
        const value = String(item || '').trim();
        return { label: value, value };
      }
      const label = String(item?.label ?? item?.Label ?? item?.value ?? item?.Value ?? '').trim();
      const value = String(item?.value ?? item?.Value ?? item?.label ?? item?.Label ?? '').trim();
      return { label, value };
    });
    return dedupeEmotionOptions(normalized);
  }
  const text = String(raw ?? '').trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return normalizeEmotionOptionsInput(parsed);
    } catch {
    }
  }
  const labels = normalizeEmotionLabelsInput(raw);
  return dedupeEmotionOptions(labels.map(item => ({ label: item, value: item })));
}

function mapVolcSpeakerToApiItem(speaker: any): ApiSpeakerItem {
  const gender = String(speaker?.Gender || '').trim();
  const age = String(speaker?.Age || '').trim();
  const languages = Array.isArray(speaker?.Languages) ? speaker.Languages : [];
  const categories = Array.isArray(speaker?.Categories) ? speaker.Categories : [];
  const languageCodes = dedupeStringList(languages.map((it: any) => it?.Language));
  const languageTexts = dedupeStringList(languages.map((it: any) => it?.Text));
  const normalLabels = dedupeStringList(Array.isArray(speaker?.NormalLabels) ? speaker.NormalLabels : []);
  const specialLabels = dedupeStringList(Array.isArray(speaker?.SpecialLabels) ? speaker.SpecialLabels : []);
  const categoryLabels = dedupeStringList(
    categories.flatMap((it: any) => (Array.isArray(it?.Categories) ? it.Categories : []))
  );
  const resourceId = String(speaker?.ResourceID || '').trim();
  const sourceVoiceType = String(speaker?.VoiceType || '').trim();
  const voiceType = sourceVoiceType || `fallback_${sha256HexOfBytes(`${resourceId}:${String(speaker?.Name || '').trim()}`)}`;
  const tags = dedupeStringList([gender, age, ...languageCodes, ...categoryLabels, ...normalLabels, ...specialLabels]);
  const emotionOptions = parseSpeakerEmotionOptions(speaker?.Emotions);
  const emotions = emotionOptions.map(item => item.label);
  return {
    voice_type: voiceType,
    name: String(speaker?.Name || '').trim(),
    avatar: String(speaker?.Avatar || '').trim(),
    gender,
    age,
    languages: languageCodes,
    language_texts: languageTexts,
    categories: categoryLabels,
    normal_labels: normalLabels,
    special_labels: specialLabels,
    tags,
    emotions,
    emotion_options: emotionOptions,
    trial_url: String(speaker?.TrialURL || speaker?.ShortTrialURL || '').trim(),
    short_trial_url: String(speaker?.ShortTrialURL || '').trim(),
    description: String(speaker?.Description || '').trim(),
    resource_id: resourceId
  };
}

function mapCachedSpeakerRowToApiItem(row: any): ApiSpeakerItem {
  const emotionOptions = parseJsonEmotionOptions(row?.emotions_json);
  const emotionLabels = emotionOptions.length > 0 ? emotionOptions.map(item => item.label) : parseJsonStringArray(row?.emotions_json);
  return {
    voice_type: String(row?.voice_type || '').trim(),
    name: String(row?.name || '').trim(),
    avatar: String(row?.avatar || '').trim(),
    gender: String(row?.gender || '').trim(),
    age: String(row?.age || '').trim(),
    languages: parseJsonStringArray(row?.languages_json),
    language_texts: parseJsonStringArray(row?.language_texts_json),
    categories: parseJsonStringArray(row?.categories_json),
    normal_labels: parseJsonStringArray(row?.normal_labels_json),
    special_labels: parseJsonStringArray(row?.special_labels_json),
    tags: parseJsonStringArray(row?.tags_json),
    emotions: emotionLabels,
    emotion_options: emotionOptions,
    trial_url: String(row?.trial_url || '').trim(),
    short_trial_url: String(row?.short_trial_url || '').trim(),
    description: String(row?.description || '').trim(),
    resource_id: String(row?.resource_id || '').trim()
  };
}

function mapAudioSpeakerRow(row: any): AudioSpeakerConfigItem {
  const emotionOptions = parseJsonEmotionOptions(row?.emotions_json);
  const emotionLabels = emotionOptions.length > 0 ? emotionOptions.map(item => item.label) : parseJsonStringArray(row?.emotions_json);
  return {
    id: Number(row?.id || 0),
    resource_id: String(row?.resource_id || '').trim(),
    voice_type: String(row?.voice_type || '').trim(),
    name: String(row?.name || '').trim(),
    gender: String(row?.gender || '').trim(),
    age: String(row?.age || '').trim(),
    language: String(row?.language || '').trim(),
    features: String(row?.features || '').trim(),
    emotions_json: String(row?.emotions_json || '').trim(),
    emotions: emotionLabels,
    emotion_options: emotionOptions,
    description: String(row?.description || '').trim(),
    trial_url: String(row?.trial_url || '').trim(),
    avatar: String(row?.avatar || '').trim(),
    sort_order: Number(row?.sort_order || 0),
    created_at: row?.created_at ?? null,
    updated_at: row?.updated_at ?? null
  };
}

function mapAudioSpeakerConfigToApiItem(row: AudioSpeakerConfigItem): ApiSpeakerItem {
  const language = String(row.language || '').trim();
  const categories = dedupeStringList(
    String(row.features || '')
      .split(/[、,，/|;；]/)
      .map(item => String(item || '').trim())
      .filter(Boolean)
  );
  const tags = dedupeStringList([row.gender, row.age, language, ...categories]);
  return {
    voice_type: String(row.voice_type || '').trim(),
    name: String(row.name || '').trim(),
    avatar: String(row.avatar || '').trim(),
    gender: String(row.gender || '').trim(),
    age: String(row.age || '').trim(),
    languages: language ? [language] : [],
    language_texts: language ? [language] : [],
    categories,
    normal_labels: [],
    special_labels: [],
    tags,
    emotions: row.emotions,
    emotion_options: row.emotion_options,
    trial_url: String(row.trial_url || '').trim(),
    short_trial_url: String(row.trial_url || '').trim(),
    description: String(row.description || '').trim(),
    resource_id: String(row.resource_id || '').trim()
  };
}

function mapApiSpeakerToAudioConfig(item: ApiSpeakerItem) {
  const language = String(item.languages[0] || '').trim();
  const features = dedupeStringList([...item.categories, ...item.normal_labels, ...item.special_labels]).join('、');
  const emotionOptions = normalizeEmotionOptionsInput(item.emotion_options && item.emotion_options.length > 0 ? item.emotion_options : item.emotions);
  const emotions = emotionOptions.map(item => item.label);
  const emotions_json = JSON.stringify(emotionOptions);
  return {
    resource_id: item.resource_id,
    voice_type: item.voice_type,
    name: item.name,
    gender: item.gender,
    age: item.age,
    language,
    features,
    emotions,
    emotions_json,
    description: item.description,
    trial_url: item.trial_url,
    avatar: item.avatar
  };
}

function normalizeAudioSpeakerInput(input: any) {
  const resourceId = String(input?.resource_id ?? '').trim();
  const voiceType = String(input?.voice_type ?? '').trim();
  const name = String(input?.name ?? '').trim();
  const gender = String(input?.gender ?? '').trim();
  const age = String(input?.age ?? '').trim();
  const language = String(input?.language ?? '').trim();
  const features = String(input?.features ?? '').trim();
  const emotionOptions = normalizeEmotionOptionsInput(input?.emotion_options ?? input?.emotions ?? input?.emotions_json);
  const emotions = emotionOptions.map(item => item.label);
  const description = String(input?.description ?? '').trim();
  const trialUrl = String(input?.trial_url ?? '').trim();
  const avatar = String(input?.avatar ?? '').trim();
  const sortOrderRaw = coerceInt(input?.sort_order);
  const sortOrder = sortOrderRaw === null ? 0 : Math.max(0, Math.min(999999, sortOrderRaw));
  return {
    resource_id: resourceId,
    voice_type: voiceType,
    name,
    gender,
    age,
    language,
    features,
    emotions,
    emotions_json: JSON.stringify(emotionOptions),
    description,
    trial_url: trialUrl,
    avatar,
    sort_order: sortOrder
  };
}

function validateAudioSpeakerPayload(payload: ReturnType<typeof normalizeAudioSpeakerInput>) {
  if (!payload.resource_id || payload.resource_id.length > 128) return 'Invalid resource_id';
  if (!payload.voice_type || payload.voice_type.length > 255) return 'Invalid voice_type';
  if (payload.name.length > 255) return 'Invalid name';
  if (payload.gender.length > 64) return 'Invalid gender';
  if (payload.age.length > 64) return 'Invalid age';
  if (payload.language.length > 255) return 'Invalid language';
  if (payload.features.length > 512) return 'Invalid features';
  if (payload.emotions.some(item => item.length > 64)) return 'Invalid emotions';
  if (payload.trial_url.length > 2048) return 'Invalid trial_url';
  if (payload.avatar.length > 2048) return 'Invalid avatar';
  return '';
}

async function listAudioSpeakersFromDb() {
  const [rows] = await pool.query(
    'SELECT id, resource_id, voice_type, name, gender, age, language, features, emotions_json, description, trial_url, avatar, sort_order, created_at, updated_at FROM audio_speaker_configs ORDER BY sort_order ASC, id ASC'
  );
  return (rows as any[]).map(mapAudioSpeakerRow);
}

async function listSpeakersFromCache(params: { page: number; limit: number; voiceTypes?: string[] }) {
  const page = toSafePositiveInt(params.page, 1, 1, 9999);
  const limit = toSafePositiveInt(params.limit, 30, 1, 200);
  const offset = (page - 1) * limit;
  const whereParts: string[] = ['is_active = 1'];
  const values: any[] = [];
  if (params.voiceTypes && params.voiceTypes.length > 0) {
    whereParts.push(`voice_type IN (${params.voiceTypes.map(() => '?').join(',')})`);
    values.push(...params.voiceTypes);
  }
  const whereClause = whereParts.join(' AND ');
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM voice_speakers WHERE ${whereClause}`, values);
  const total = Number((countRows as any[])[0]?.total || 0);
  const [rows] = await pool.query(
    `SELECT voice_type, name, avatar, gender, age, languages_json, language_texts_json, categories_json, normal_labels_json, special_labels_json, tags_json, emotions_json, trial_url, short_trial_url, description, resource_id
     FROM voice_speakers
     WHERE ${whereClause}
     ORDER BY name ASC, updated_at DESC
     LIMIT ?
     OFFSET ?`,
    [...values, limit, offset]
  );
  const items = (rows as any[]).map(mapCachedSpeakerRowToApiItem);
  return { total, items };
}

async function fetchAllSpeakersFromVolc() {
  const limit = toSafePositiveInt(process.env.VOLC_SPEAKER_SYNC_PAGE_LIMIT, 200, 1, 200);
  const result: any[] = [];
  let page = 1;
  let total = 0;
  while (page <= 100) {
    const upstream = await listSpeakersFromVolc({ page, limit });
    if (!upstream.ok) {
      const message = String(
        upstream.json?.ResponseMetadata?.Error?.Message ||
        upstream.json?.ResponseMetadata?.Error?.CodeN ||
        'ListSpeakers request failed'
      ).trim();
      throw new Error(message || 'ListSpeakers request failed');
    }
    const speakers = Array.isArray(upstream.json?.Result?.Speakers) ? upstream.json.Result.Speakers : [];
    total = Number(upstream.json?.Result?.Total || 0);
    result.push(...speakers);
    if (speakers.length < limit) break;
    if (total > 0 && result.length >= total) break;
    page += 1;
  }
  return result;
}

async function syncSpeakerCacheFromUpstream(trigger: string) {
  const upstreamSpeakers = await fetchAllSpeakersFromVolc();
  const uniqueMap = new Map<string, ApiSpeakerItem>();
  for (const raw of upstreamSpeakers) {
    const mapped = mapVolcSpeakerToApiItem(raw);
    const key = `${mapped.voice_type}::${mapped.resource_id}`;
    uniqueMap.set(key, mapped);
  }
  const speakers = Array.from(uniqueMap.values());
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query('UPDATE voice_speakers SET is_active = 0');
    for (const item of speakers) {
      await connection.query(
        `INSERT INTO voice_speakers
          (voice_type, name, avatar, gender, age, languages_json, language_texts_json, categories_json, normal_labels_json, special_labels_json, tags_json, emotions_json, trial_url, short_trial_url, description, resource_id, is_active, last_synced_at)
         VALUES
          (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
         ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          avatar = VALUES(avatar),
          gender = VALUES(gender),
          age = VALUES(age),
          languages_json = VALUES(languages_json),
          language_texts_json = VALUES(language_texts_json),
          categories_json = VALUES(categories_json),
          normal_labels_json = VALUES(normal_labels_json),
          special_labels_json = VALUES(special_labels_json),
          tags_json = VALUES(tags_json),
          emotions_json = VALUES(emotions_json),
          trial_url = VALUES(trial_url),
          short_trial_url = VALUES(short_trial_url),
          description = VALUES(description),
          is_active = 1,
          last_synced_at = NOW()`,
        [
          item.voice_type,
          item.name,
          item.avatar,
          item.gender,
          item.age,
          JSON.stringify(item.languages || []),
          JSON.stringify(item.language_texts || []),
          JSON.stringify(item.categories || []),
          JSON.stringify(item.normal_labels || []),
          JSON.stringify(item.special_labels || []),
          JSON.stringify(item.tags || []),
          JSON.stringify(item.emotions || []),
          item.trial_url,
          item.short_trial_url,
          item.description,
          item.resource_id
        ]
      );
    }
    await connection.commit();
    return { trigger, total: speakers.length };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listSpeakersFromVolc(params: { page: number; limit: number; voiceTypes?: string[]; resourceIds?: string[] }) {
  const client = getSpeakerClientConfigFromEnv();
  const resourceIds = Array.isArray(params.resourceIds) && params.resourceIds.length > 0
    ? dedupeStringList(params.resourceIds)
    : client.resourceIds;
  const body: any = {
    ResourceIDs: resourceIds,
    Page: params.page,
    Limit: params.limit
  };
  if (params.voiceTypes && params.voiceTypes.length > 0) {
    body.VoiceTypes = params.voiceTypes;
  }
  const query = { Action: 'ListSpeakers', Version: client.version };
  const bodyText = JSON.stringify(body);
  const url = `https://${client.host}/?${canonicalQueryString(query)}`;
  const headersBase: Record<string, string> = {
    Host: client.host,
    'Content-Type': 'application/json; charset=UTF-8'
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
  const response = await fetch(url, {
    method: 'POST',
    headers: signed.headers,
    body: bodyText
  });
  const responseText = await response.text().catch(() => '');
  let responseJson: any = null;
  try {
    responseJson = responseText ? JSON.parse(responseText) : null;
  } catch {
    responseJson = null;
  }
  return {
    ok: response.ok,
    status: response.status,
    json: responseJson
  };
}

async function getProjectRow(projectId: string, userId: number) {
  const [rows] = await pool.query('SELECT id, user_id, title, status, current_version_id, current_version_no, created_at, updated_at FROM projects WHERE id = ? AND user_id = ? LIMIT 1', [
    projectId,
    userId
  ]);
  return (rows as any[])[0] || null;
}

async function getProjectVersions(projectId: string, userId: number) {
  const project = await getProjectRow(projectId, userId);
  if (!project) return null;
  const [rows] = await pool.query(
    'SELECT id, project_id, version_no, status, change_type, base_version_id, created_at, updated_at FROM project_versions WHERE project_id = ? ORDER BY version_no DESC',
    [projectId]
  );
  return { project, versions: rows as any[] };
}

async function getProjectVersionRow(projectId: string, versionId: string, userId: number) {
  const project = await getProjectRow(projectId, userId);
  if (!project) return null;
  const [rows] = await pool.query(
    'SELECT id, project_id, version_no, status, change_type, base_version_id, planning_doc_json, selected_state_json, llm_response_id, error_json, created_at, updated_at FROM project_versions WHERE id = ? AND project_id = ? LIMIT 1',
    [versionId, projectId]
  );
  const version = (rows as any[])[0] || null;
  if (!version) return null;
  return { project, version };
}

async function getNextVersionNo(projectId: string) {
  const [rows] = await pool.query('SELECT MAX(version_no) AS max_no FROM project_versions WHERE project_id = ? LIMIT 1', [projectId]);
  const maxNo = Number((rows as any[])[0]?.max_no || 0);
  return (Number.isFinite(maxNo) ? maxNo : 0) + 1;
}

async function insertProjectMedia(params: {
  projectId: string;
  scope: 'role' | 'scene';
  itemName: string;
  prompt: string;
  imageUrl: string;
  sourceVersionId?: string;
}) {
  const id = randomUUID();
  const generatedAt = new Date();
  const remoteExpiresAt = new Date(generatedAt.getTime() + REMOTE_URL_EXPIRES_IN_MS);
  await pool.query(
    `INSERT INTO project_media
      (id, project_id, scope, item_name, prompt, image_url, remote_url, local_url, generated_at, remote_expires_at, sync_status, sync_error, source_version_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.projectId,
      params.scope,
      params.itemName,
      params.prompt,
      params.imageUrl,
      params.imageUrl,
      null,
      generatedAt,
      remoteExpiresAt,
      'pending',
      null,
      params.sourceVersionId || null
    ]
  );
  enqueueMediaBackup(id);
  return id;
}

async function insertProjectChatMessage(params: {
  projectId: string;
  userId: number;
  role: 'user' | 'ai';
  text: string;
  agentReport?: any;
}) {
  const agentReportJson = params.agentReport ? JSON.stringify(params.agentReport) : null;
  const [r] = await pool.query(
    'INSERT INTO project_chat_messages (project_id, user_id, role, text, agent_report_json) VALUES (?, ?, ?, ?, ?)',
    [params.projectId, params.userId, params.role, params.text, agentReportJson]
  );
  return String((r as any)?.insertId || '');
}

async function getProjectChatMessages(projectId: string, userId: number, limit: number) {
  const project = await getProjectRow(projectId, userId);
  if (!project) return null;
  const safeLimit = Math.min(Math.max(limit || 0, 1), 5000);
  const [rows] = await pool.query(
    'SELECT id, role, text, agent_report_json, created_at FROM project_chat_messages WHERE project_id = ? AND user_id = ? ORDER BY id ASC LIMIT ?',
    [projectId, userId, safeLimit]
  );
  return { project, messages: rows as any[] };
}

type StoryboardImageWindowMessageRole = 'user' | 'ai';
type StoryboardImageWindowMessageType = 'user_text' | 'status' | 'result';
type StoryboardImageWindowMode = 'chat' | 'text-to-image' | 'video';

async function insertStoryboardImageWindowMessage(params: {
  projectId: string;
  versionId: string;
  shotId: number;
  role: StoryboardImageWindowMessageRole;
  messageType: StoryboardImageWindowMessageType;
  mode?: string;
  content?: string;
  payload?: any;
}) {
  const payloadJson = params.payload ? JSON.stringify(params.payload) : null;
  const [r] = await pool.query(
    `INSERT INTO storyboard_image_window_messages
      (project_id, version_id, shot_id, role, message_type, mode, content, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.projectId,
      params.versionId,
      Math.trunc(params.shotId),
      params.role,
      params.messageType,
      String(params.mode || ''),
      params.content || null,
      payloadJson
    ]
  );
  return Number((r as any)?.insertId || 0);
}

async function listStoryboardImageWindowMessages(params: {
  projectId: string;
  versionId: string;
  shotId: number;
  limit: number;
}) {
  const safeLimit = Math.min(Math.max(Math.trunc(params.limit || 0), 1), 5000);
  const [rows] = await pool.query(
    `SELECT id, role, message_type, mode, content, payload_json, created_at
     FROM storyboard_image_window_messages
     WHERE project_id = ? AND version_id = ? AND shot_id = ?
     ORDER BY id ASC
     LIMIT ?`,
    [params.projectId, params.versionId, Math.trunc(params.shotId), safeLimit]
  );
  return rows as any[];
}

function parseImageWindowPayload(input: unknown) {
  if (!input) return null;
  const text = String(input || '').trim();
  if (!text) return null;
  const parsed = parseJsonWithFallback(text);
  return parsed.ok ? parsed.value : null;
}

function pickImageWindowMessageMaterial(payload: any) {
  if (!payload || typeof payload !== 'object') return null;
  const mediaTypeRaw = String(payload?.media_type || '').trim().toLowerCase();
  const imageUrl = String(payload?.image_url || '').trim();
  const videoUrl = String(payload?.video_url || '').trim();
  const mediaUrl = String(payload?.media_url || '').trim();
  const pickedType = mediaTypeRaw === 'video'
    ? 'video'
    : (videoUrl ? 'video' : 'image');
  const pickedUrl = mediaUrl || videoUrl || imageUrl;
  if (!pickedUrl) return null;
  return {
    url: pickedUrl,
    type: pickedType as 'image' | 'video'
  };
}

type ImageGenConfig = {
  purpose: string;
  width: number;
  height: number;
  scale: number;
  force_single: boolean;
  return_url: boolean;
  watermark: {
    add_logo: boolean;
    position: number;
    language: number;
    opacity: number;
    text: string;
  };
  updated_at?: string | null;
};

type VideoGenConfig = {
  purpose: string;
  seed: number;
  updated_at?: string | null;
};

function getDefaultImageGenConfig(purpose: string): ImageGenConfig {
  return {
    purpose,
    width: 2048,
    height: 2048,
    scale: 0.5,
    force_single: true,
    return_url: true,
    watermark: { add_logo: true, position: 0, language: 0, opacity: 1, text: 'AI生成' },
    updated_at: null
  };
}

function getDefaultVideoGenConfig(purpose: string): VideoGenConfig {
  return {
    purpose,
    seed: -1,
    updated_at: null
  };
}

function coerceInt(value: any) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function coerceNumber(value: any) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n)) return null;
  return n;
}

function coerceBoolean(value: any) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
  }
  return null;
}

const STORYBOARD_RATIO_TO_SIZE: Record<string, { width: number; height: number }> = {
  '4:3': { width: 2304, height: 1728 },
  '3:4': { width: 1728, height: 2304 },
  '16:9': { width: 2560, height: 1440 },
  '9:16': { width: 1440, height: 2560 }
};

function normalizeStoryboardRatio(input: unknown) {
  return String(input || '')
    .trim()
    .replace(/\s+/g, '')
    .replace('：', ':');
}

function getStoryboardSizeByRatio(input: unknown) {
  const ratio = normalizeStoryboardRatio(input);
  const size = STORYBOARD_RATIO_TO_SIZE[ratio];
  if (!size) return null;
  return { ratio, width: size.width, height: size.height };
}

function getStoryboardRatioBySize(width: number, height: number) {
  for (const [ratio, size] of Object.entries(STORYBOARD_RATIO_TO_SIZE)) {
    if (size.width === width && size.height === height) return ratio;
  }
  return null;
}

function getStoryboardSizeFromRequestBody(body: any) {
  const width = coerceInt(body?.width);
  const height = coerceInt(body?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || !width || !height || width <= 0 || height <= 0) return null;
  const ratio = getStoryboardRatioBySize(width, height);
  if (!ratio) return null;
  return { width, height, ratio };
}

function escapeRegExpLiteral(input: string) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewriteStoryboardPromptWithImageMarks(rawPrompt: string, orderedRefs: string[]) {
  const prompt = String(rawPrompt || '').trim();
  if (!prompt) return '';
  const refPairs = orderedRefs
    .map((name, index) => ({ name: normalizeKey(name), mark: `图${index + 1}` }))
    .filter(item => !!item.name)
    .sort((a, b) => b.name.length - a.name.length);
  let rewritten = prompt;
  for (const item of refPairs) {
    const pattern = new RegExp(`${escapeRegExpLiteral(item.name)}(?!（图\\d+）)`, 'g');
    rewritten = rewritten.replace(pattern, `${item.name}（${item.mark}）`);
  }
  return rewritten;
}

function rewriteAtReferencesForTextToImagePrompt(rawPrompt: string, orderedRefs: string[]) {
  const prompt = String(rawPrompt || '').trim();
  if (!prompt) return '';
  const normalizedRefs = orderedRefs
    .map(name => normalizeKey(name))
    .filter(Boolean)
    .filter((name, index, arr) => arr.indexOf(name) === index);
  let rewritten = prompt;
  normalizedRefs.forEach((name, index) => {
    const atPattern = new RegExp(`@${escapeRegExpLiteral(name)}\\b`, 'g');
    rewritten = rewritten.replace(atPattern, name);
    const plainPattern = new RegExp(`${escapeRegExpLiteral(name)}(?!（图\\d+）)`, 'g');
    rewritten = rewritten.replace(plainPattern, `${name}（图${index + 1}）`);
  });
  return rewritten;
}

async function buildStoryboardReferenceMaps(projectId: string, state: any) {
  const [mediaRows] = await pool.query(
    `SELECT id, scope, item_name, prompt, image_url, remote_url, local_url, generated_at, remote_expires_at, sync_status, created_at, source_version_id
     FROM project_media
     WHERE project_id = ?
     ORDER BY created_at DESC`,
    [projectId]
  );
  const mediaResolvedMap = new Map<string, string>();
  await Promise.all((mediaRows as any[]).map(async (r) => {
    const mediaId = String(r?.id || '').trim();
    if (!mediaId) return;
    const resolved = await resolveMediaUrlByStrategy(r as ProjectMediaRow);
    if (resolved) mediaResolvedMap.set(mediaId, resolved);
  }));

  const roleUrlMap = new Map<string, string>();
  const sceneUrlMap = new Map<string, string>();
  const readSelectedUrl = (entry: any) => {
    const selectedMediaId = String(entry?.selected_media_id || '').trim();
    if (selectedMediaId) {
      const resolved = String(mediaResolvedMap.get(selectedMediaId) || '').trim();
      if (resolved) return resolved;
    }
    return String(entry?.selected_resolved_url || entry?.selected_image_url || '').trim();
  };

  for (const [nameRaw, entry] of Object.entries(state.roles || {})) {
    const name = normalizeKey(nameRaw);
    const url = readSelectedUrl(entry);
    if (name && url) roleUrlMap.set(name, url);
  }
  for (const [nameRaw, entry] of Object.entries(state.scenes || {})) {
    const name = normalizeKey(nameRaw);
    const url = readSelectedUrl(entry);
    if (name && url) sceneUrlMap.set(name, url);
  }
  for (const row of mediaRows as any[]) {
    const scope = String(row?.scope || '').trim();
    const name = normalizeKey(row?.item_name);
    if (!name) continue;
    const resolved = String(mediaResolvedMap.get(String(row?.id || '').trim()) || row?.local_url || row?.remote_url || row?.image_url || '').trim();
    if (!resolved) continue;
    if (scope === 'role' && !roleUrlMap.has(name)) roleUrlMap.set(name, resolved);
    if (scope === 'scene' && !sceneUrlMap.has(name)) sceneUrlMap.set(name, resolved);
  }

  return { roleUrlMap, sceneUrlMap };
}

function preprocessStoryboardShots(params: { shotList: any[]; state: any; roleUrlMap: Map<string, string>; sceneUrlMap: Map<string, string> }) {
  const shotPreprocess: any[] = [];
  for (let index = 0; index < params.shotList.length; index++) {
    const shot = params.shotList[index] || {};
    const shotNoRaw = normalizeKey((shot as any)?.分镜序号) || `SHOT-${index + 1}`;
    const shotNo = shotNoRaw.length > 64 ? shotNoRaw.slice(0, 64) : shotNoRaw;
    const roleScene = Array.isArray((shot as any)?.角色场景)
      ? (shot as any).角色场景.map((x: any) => normalizeKey(x)).filter((x: string) => !!x)
      : [];
    const referenceNames: string[] = [];
    const imageUrls: string[] = [];
    for (const name of roleScene) {
      const hit = params.roleUrlMap.get(name) || params.sceneUrlMap.get(name) || '';
      if (!hit) continue;
      referenceNames.push(name);
      imageUrls.push(hit);
    }
    const originalPrompt = normalizeKey((shot as any)?.画面描述);
    const rewrittenPrompt = rewriteStoryboardPromptWithImageMarks(originalPrompt, referenceNames);

    (shot as any).prompt = rewrittenPrompt;
    (shot as any).image_urls = imageUrls;
    (shot as any).画面提示词 = rewrittenPrompt;

    const prev = params.state.shots[String(index)] && typeof params.state.shots[String(index)] === 'object'
      ? params.state.shots[String(index)]
      : {};
    params.state.shots[String(index)] = {
      ...prev,
      shot_no: shotNo,
      selected_prompt: rewrittenPrompt,
      image_urls: imageUrls
    };

    if (!rewrittenPrompt) {
      shotPreprocess.push({ shot_index: index, shot_no: shotNo, status: 'failed', error: '缺少画面描述', image_urls: imageUrls, prompt: rewrittenPrompt });
      continue;
    }
    if (imageUrls.length < 1) {
      shotPreprocess.push({ shot_index: index, shot_no: shotNo, status: 'failed', error: '缺少可用参考图', image_urls: imageUrls, prompt: rewrittenPrompt });
      continue;
    }

    shotPreprocess.push({
      shot_index: index,
      shot_no: shotNo,
      status: 'ready',
      image_urls: imageUrls,
      prompt: rewrittenPrompt,
      references: referenceNames.map((name, idx) => ({ name, image_no: idx + 1 }))
    });
  }
  return shotPreprocess;
}

async function runWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
) {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 100));
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runner = async () => {
    while (true) {
      const current = cursor;
      cursor += 1;
      if (current >= items.length) return;
      const item = items[current];
      if (item === undefined) continue;
      results[current] = await worker(item, current);
    }
  };
  const workers = Array.from({ length: Math.min(safeLimit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function normalizeShotNo(shot: any, index: number) {
  const raw = normalizeKey(shot?.分镜序号) || `SHOT-${index + 1}`;
  return raw.length > 64 ? raw.slice(0, 64) : raw;
}

function escapeFileName(value: string) {
  const cleaned = String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ');
  return cleaned || '未命名项目';
}

function parseExportStartedAt(input: unknown) {
  const raw = String(input || '').trim();
  if (!raw) return new Date();
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return new Date();
  return parsed;
}

function padTwoDigits(value: number) {
  return String(Math.max(0, Math.trunc(value))).padStart(2, '0');
}

function buildExportTimestampText(date: Date) {
  const year = date.getFullYear();
  const month = padTwoDigits(date.getMonth() + 1);
  const day = padTwoDigits(date.getDate());
  const hour = padTwoDigits(date.getHours());
  const minute = padTwoDigits(date.getMinutes());
  const second = padTwoDigits(date.getSeconds());
  return `${year}-${month}-${day}-${hour}-${minute}-${second}`;
}

function buildExportFileName(projectName: string, startedAt: Date, ext: 'mp4' | 'zip') {
  const safeName = escapeFileName(projectName);
  const timeText = buildExportTimestampText(startedAt);
  return `${safeName}-${timeText}.${ext}`;
}

function padShotSequence(value: number) {
  return String(Math.max(1, Math.trunc(value))).padStart(3, '0');
}

function getStoryboardExportTaskKey(taskId: string) {
  return String(taskId || '').trim();
}

function updateStoryboardExportTask(
  taskId: string,
  patch: Partial<Pick<StoryboardExportTaskRecord, 'status' | 'progress' | 'message' | 'downloadUrl' | 'outputFilePath' | 'error'>>
) {
  const key = getStoryboardExportTaskKey(taskId);
  const current = storyboardExportTasks.get(key);
  if (!current) return;
  storyboardExportTasks.set(key, {
    ...current,
    ...patch,
    updatedAt: new Date()
  });
}

function toExportPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function mediaUrlToLocalPath(url: string) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return '';
  let relative = '';
  if (raw.startsWith('/uploads/')) relative = raw.slice('/uploads/'.length);
  else if (raw.startsWith('uploads/')) relative = raw.slice('uploads/'.length);
  else if (path.isAbsolute(raw)) return raw;
  else return '';
  const safeRelative = relative.replace(/^[/\\]+/, '');
  const localPath = path.resolve(uploadDir, safeRelative);
  const root = path.resolve(uploadDir) + path.sep;
  if (!localPath.startsWith(root)) return '';
  return localPath;
}

function isHttpMediaUrl(url: string) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

function detectAudioFileExtension(remoteUrl: string, contentType: string) {
  const lowerType = String(contentType || '').toLowerCase();
  if (lowerType.includes('audio/mpeg')) return '.mp3';
  if (lowerType.includes('audio/wav') || lowerType.includes('audio/x-wav')) return '.wav';
  if (lowerType.includes('audio/mp4') || lowerType.includes('audio/aac')) return '.m4a';
  if (lowerType.includes('audio/ogg')) return '.ogg';
  if (lowerType.includes('audio/flac')) return '.flac';
  try {
    const pathname = new URL(remoteUrl).pathname || '';
    const ext = path.extname(pathname).toLowerCase();
    if (ext && ext.length <= 10) return ext;
  } catch {
  }
  return '.mp3';
}

async function downloadExportAssetToLocal(params: {
  remoteUrl: string;
  targetDir: string;
  filePrefix: string;
  fallbackExt: '.mp4' | '.png' | '.mp3';
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort();
  }, 60000);
  try {
    const response = await fetch(params.remoteUrl, { method: 'GET', signal: controller.signal, redirect: 'follow' });
    if (!response.ok) {
      throw new Error(`download_failed_${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1) throw new Error('download_empty');
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    let ext = params.fallbackExt;
    if (params.fallbackExt === '.mp4') ext = detectVideoFileExtension(params.remoteUrl, contentType) as '.mp4';
    if (params.fallbackExt === '.png') ext = detectImageFileExtension(params.remoteUrl, contentType) as '.png';
    if (params.fallbackExt === '.mp3') ext = detectAudioFileExtension(params.remoteUrl, contentType) as '.mp3';
    const fileName = `${params.filePrefix}-${randomUUID()}${ext}`;
    const filePath = path.join(params.targetDir, fileName);
    await fs.promises.writeFile(filePath, bytes);
    return filePath;
  } finally {
    clearTimeout(timer);
  }
}

function buildSrtTimestamp(ms: number) {
  const safeMs = Math.max(0, Math.trunc(ms));
  const hours = Math.floor(safeMs / 3600000);
  const minutes = Math.floor((safeMs % 3600000) / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  const millis = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function toSrtText(value: string) {
  return String(value || '')
    .replace(/\r?\n+/g, ' ')
    .trim();
}

function writeSrtFile(filePath: string, cues: Array<{ start_ms: number; end_ms: number; text: string }>) {
  const lines: string[] = [];
  let index = 1;
  for (const cue of cues) {
    const text = toSrtText(cue.text);
    const startMs = Math.max(0, Math.trunc(Number(cue.start_ms)));
    const endMs = Math.max(startMs + 200, Math.trunc(Number(cue.end_ms)));
    if (!text || !Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    lines.push(String(index));
    lines.push(`${buildSrtTimestamp(startMs)} --> ${buildSrtTimestamp(endMs)}`);
    lines.push(text);
    lines.push('');
    index += 1;
  }
  return fs.promises.writeFile(filePath, lines.join('\n'), 'utf-8');
}

async function runCommandBinary(command: string, args: string[], cwd?: string) {
  const resolveCommand = () => {
    const raw = String(command || '').trim();
    if (!raw) return raw;
    if (!FFMPEG_BIN_DIR) return raw;
    if (raw === 'ffmpeg' || raw === 'ffprobe') {
      const fileName = process.platform === 'win32' ? `${raw}.exe` : raw;
      const candidate = path.join(FFMPEG_BIN_DIR, fileName);
      if (fs.existsSync(candidate)) return candidate;
    }
    return raw;
  };
  const commandEnv = (() => {
    if (!FFMPEG_BIN_DIR) return process.env;
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') || 'PATH';
    const currentPath = String((process.env as any)[pathKey] || '');
    const nextPath = currentPath
      ? `${FFMPEG_BIN_DIR}${path.delimiter}${currentPath}`
      : FFMPEG_BIN_DIR;
    return {
      ...process.env,
      [pathKey]: nextPath
    };
  })();
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(resolveCommand(), args, {
      cwd: cwd || process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: commandEnv
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk || '');
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk || '');
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error(`${command} exit code ${code}: ${stderr || stdout}`));
    });
  });
}

async function ensureFfmpegAvailable() {
  if (ffmpegAvailabilityChecked && !ffmpegAvailabilityError) return;
  if (ffmpegAvailabilityChecked && ffmpegAvailabilityError) throw new Error(ffmpegAvailabilityError);
  try {
    await runCommandBinary('ffmpeg', ['-version']);
    await runCommandBinary('ffprobe', ['-version']);
    ffmpegAvailabilityChecked = true;
    ffmpegAvailabilityError = '';
  } catch {
    ffmpegAvailabilityChecked = true;
    ffmpegAvailabilityError = 'FFmpeg/FFprobe 不可用，请在服务器安装并配置到 PATH 后重试';
    throw new Error(ffmpegAvailabilityError);
  }
}

async function probeMediaDurationSeconds(filePath: string, stream: 'format' | 'video' | 'audio' = 'format') {
  const streamSelector = stream === 'video' ? 'v:0' : stream === 'audio' ? 'a:0' : '';
  const args = streamSelector
    ? ['-v', 'error', '-select_streams', streamSelector, '-show_entries', 'stream=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath]
    : ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath];
  try {
    const result = await runCommandBinary('ffprobe', args);
    const duration = Number(String(result.stdout || '').trim().split(/\r?\n/).find(Boolean) || 0);
    if (!Number.isFinite(duration) || duration <= 0) return 0;
    return duration;
  } catch {
    return 0;
  }
}

function normalizeSubtitleTimeline(input: any): Array<{ start_ms: number; end_ms: number; text: string }> {
  if (!Array.isArray(input)) return [];
  const result: Array<{ start_ms: number; end_ms: number; text: string }> = [];
  for (const item of input) {
    const startMs = Math.max(0, Math.trunc(Number(item?.start_ms)));
    const endMs = Math.max(startMs + 200, Math.trunc(Number(item?.end_ms)));
    const text = toSrtText(String(item?.text || ''));
    if (!text) continue;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    result.push({ start_ms: startMs, end_ms: endMs, text });
  }
  return result;
}

function resolveShotStateItem(shotsState: any, index: number, shotNo: string) {
  const byIndex = shotsState?.[String(index)];
  if (byIndex && typeof byIndex === 'object') return byIndex;
  const entries = shotsState && typeof shotsState === 'object' ? Object.values(shotsState) : [];
  for (const entry of entries as any[]) {
    if (!entry || typeof entry !== 'object') continue;
    if (normalizeKey(entry?.shot_no) === shotNo) return entry;
  }
  return {};
}

async function collectStoryboardShotsForExport(params: {
  doc: any;
  state: any;
  assetCacheDir: string;
}) {
  const plan = params.doc?.策划文档 && typeof params.doc?.策划文档 === 'object' ? params.doc.策划文档 : {};
  const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
  const shotsState = params.state?.shots && typeof params.state?.shots === 'object' ? params.state.shots : {};
  const results: ExportStoryboardShot[] = [];
  const downloadedAssetCache = new Map<string, string>();
  await fs.promises.mkdir(params.assetCacheDir, { recursive: true });
  for (let index = 0; index < shotList.length; index += 1) {
    const shot = shotList[index];
    const shotNo = normalizeShotNo(shot, index);
    const stateItem = resolveShotStateItem(shotsState, index, shotNo);
    const mediaTypeRaw = String(stateItem?.selected_media_type || shot?.media_type || 'image').trim().toLowerCase();
    const mediaType = mediaTypeRaw === 'video' ? 'video' : 'image';
    const mediaUrl = String(
      stateItem?.selected_resolved_url ||
      stateItem?.selected_image_url ||
      shot?.resolved_url ||
      shot?.image_url ||
      ''
    ).trim();
    const audioUrl = String(stateItem?.selected_audio_url || shot?.audio_url || '').trim();
    const subtitleTimeline = normalizeSubtitleTimeline(stateItem?.selected_subtitle_timeline || shot?.subtitle_timeline);
    const subtitleText = String(shot?.台词内容 || '').trim();
    let mediaPath = mediaUrlToLocalPath(mediaUrl);
    let audioPath = mediaUrlToLocalPath(audioUrl);
    if (!mediaPath && mediaUrl && isHttpMediaUrl(mediaUrl)) {
      const cacheKey = `media:${mediaUrl}`;
      mediaPath = downloadedAssetCache.get(cacheKey) || '';
      if (!mediaPath) {
        mediaPath = await downloadExportAssetToLocal({
          remoteUrl: mediaUrl,
          targetDir: params.assetCacheDir,
          filePrefix: `shot-${String(index + 1).padStart(3, '0')}-media`,
          fallbackExt: mediaType === 'video' ? '.mp4' : '.png'
        });
        downloadedAssetCache.set(cacheKey, mediaPath);
      }
    }
    if (!audioPath && audioUrl && isHttpMediaUrl(audioUrl)) {
      const cacheKey = `audio:${audioUrl}`;
      audioPath = downloadedAssetCache.get(cacheKey) || '';
      if (!audioPath) {
        audioPath = await downloadExportAssetToLocal({
          remoteUrl: audioUrl,
          targetDir: params.assetCacheDir,
          filePrefix: `shot-${String(index + 1).padStart(3, '0')}-audio`,
          fallbackExt: '.mp3'
        });
        downloadedAssetCache.set(cacheKey, audioPath);
      }
    }
    if (!mediaPath) {
      throw new Error(`分镜${index + 1}缺少可用画面素材`);
    }
    const mediaExists = await fs.promises.stat(mediaPath).then(() => true).catch(() => false);
    if (!mediaExists) {
      throw new Error(`分镜${index + 1}画面文件不存在`);
    }
    if (audioPath) {
      const audioExists = await fs.promises.stat(audioPath).then(() => true).catch(() => false);
      if (!audioExists) {
        throw new Error(`分镜${index + 1}配音文件不存在`);
      }
    }
    results.push({
      shotIndex: index,
      shotNo,
      mediaType,
      mediaPath,
      audioPath,
      subtitleTimeline,
      subtitleText
    });
  }
  if (results.length < 1) {
    throw new Error('当前版本不存在可导出的分镜');
  }
  return results;
}

function buildFfmpegScaleFilter() {
  return 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p';
}

function escapeSubtitlePathForFilter(filePath: string) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

async function createShotSegmentVideo(params: {
  shot: ExportStoryboardShot;
  segmentFilePath: string;
  defaultImageDurationSec: number;
}) {
  const scaleFilter = buildFfmpegScaleFilter();
  const audioDuration = params.shot.audioPath ? await probeMediaDurationSeconds(params.shot.audioPath, 'audio') : 0;
  const videoDuration = params.shot.mediaType === 'video' ? await probeMediaDurationSeconds(params.shot.mediaPath, 'video') : 0;
  const subtitleDuration = params.shot.subtitleTimeline.length > 0
    ? Math.max(...params.shot.subtitleTimeline.map(item => Math.max(0, Number(item.end_ms || 0)))) / 1000
    : 0;
  const baseDuration = Math.max(audioDuration, subtitleDuration, videoDuration, params.defaultImageDurationSec, 0.5);

  if (params.shot.mediaType === 'video') {
    const args = ['-y', '-i', params.shot.mediaPath];
    if (params.shot.audioPath) {
      args.push('-i', params.shot.audioPath);
      args.push('-map', '0:v:0', '-map', '1:a:0');
    } else {
      args.push('-map', '0:v:0');
    }
    args.push('-vf', scaleFilter, '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
    if (params.shot.audioPath) {
      args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
    } else {
      args.push('-an');
    }
    args.push(params.segmentFilePath);
    await runCommandBinary('ffmpeg', args);
    const segmentDuration = await probeMediaDurationSeconds(params.segmentFilePath, 'video');
    return Math.max(0.5, segmentDuration || baseDuration);
  }

  const args = ['-y', '-loop', '1', '-t', String(baseDuration), '-i', params.shot.mediaPath];
  if (params.shot.audioPath) {
    args.push('-i', params.shot.audioPath, '-map', '0:v:0', '-map', '1:a:0');
  } else {
    args.push('-map', '0:v:0');
  }
  args.push('-vf', scaleFilter, '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
  if (params.shot.audioPath) {
    args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  } else {
    args.push('-an');
  }
  args.push(params.segmentFilePath);
  await runCommandBinary('ffmpeg', args);
  const segmentDuration = await probeMediaDurationSeconds(params.segmentFilePath, 'video');
  return Math.max(0.5, segmentDuration || baseDuration);
}

async function runFullVideoExportTask(params: {
  taskId: string;
  userId: number;
  projectId: string;
  versionId: string;
  exportStartedAt: Date;
}) {
  const taskId = params.taskId;
  const temporaryDir = path.join(resolveMediaStorageDir(), 'exports', params.projectId, params.versionId, taskId, 'temp');
  const outputDir = path.join(resolveMediaStorageDir(), 'exports', params.projectId, params.versionId, taskId);
  const assetCacheDir = path.join(temporaryDir, 'asset-cache');
  try {
    updateStoryboardExportTask(taskId, { status: 'processing', progress: toExportPercent(12), message: '正在校验导出环境...' });
    await ensureFfmpegAvailable();

    const data = await getProjectVersionRow(params.projectId, params.versionId, params.userId);
    if (!data) {
      throw new Error('项目版本不存在或无权限');
    }
    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) throw new Error('缺少可导出的分镜数据');
    const doc = parsedDoc.value;
    const parsedState = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = parsedState.ok ? parsedState.value : { roles: {}, scenes: {}, shots: {} };
    const projectName = normalizeKey(doc?.项目名称) || normalizeKey(data.project?.title) || '未命名项目';
    const fileName = buildExportFileName(projectName, params.exportStartedAt, 'mp4');

    await fs.promises.mkdir(temporaryDir, { recursive: true });
    await fs.promises.mkdir(outputDir, { recursive: true });
    const shots = await collectStoryboardShotsForExport({ doc, state, assetCacheDir });
    updateStoryboardExportTask(taskId, { progress: toExportPercent(20), message: `已加载${shots.length}条分镜，开始合成...` });

    const segmentDurations: number[] = [];
    const segmentFiles: string[] = [];
    const globalSubtitleCues: Array<{ start_ms: number; end_ms: number; text: string }> = [];
    let timelineOffsetMs = 0;
    for (let idx = 0; idx < shots.length; idx += 1) {
      const shot = shots[idx];
      if (!shot) continue;
      updateStoryboardExportTask(taskId, {
        progress: toExportPercent(20 + ((idx + 1) / shots.length) * 45),
        message: `正在合成第${idx + 1}/${shots.length}条分镜...`
      });
      const segmentFilePath = path.join(temporaryDir, `segment-${String(idx + 1).padStart(3, '0')}.mp4`);
      const durationSec = await createShotSegmentVideo({
        shot,
        segmentFilePath,
        defaultImageDurationSec: 3
      });
      segmentDurations.push(durationSec);
      segmentFiles.push(segmentFilePath);
      if (shot.subtitleTimeline.length > 0) {
        for (const cue of shot.subtitleTimeline) {
          globalSubtitleCues.push({
            start_ms: timelineOffsetMs + Math.max(0, Math.trunc(Number(cue.start_ms || 0))),
            end_ms: timelineOffsetMs + Math.max(200, Math.trunc(Number(cue.end_ms || 0))),
            text: cue.text
          });
        }
      } else if (shot.subtitleText) {
        globalSubtitleCues.push({
          start_ms: timelineOffsetMs,
          end_ms: timelineOffsetMs + Math.max(500, Math.trunc(durationSec * 1000)),
          text: shot.subtitleText
        });
      }
      timelineOffsetMs += Math.max(500, Math.trunc(durationSec * 1000));
    }

    const concatListPath = path.join(temporaryDir, 'concat-list.txt');
    const concatLines = segmentFiles.map(filePath => `file '${filePath.replace(/\\/g, '/')}'`);
    await fs.promises.writeFile(concatListPath, concatLines.join('\n'), 'utf-8');
    const mergedPath = path.join(temporaryDir, 'merged.mp4');
    updateStoryboardExportTask(taskId, { progress: toExportPercent(72), message: '正在拼接完整视频...' });
    await runCommandBinary('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', mergedPath]);

    const outputPath = path.join(outputDir, fileName);
    if (globalSubtitleCues.length > 0) {
      const subtitlePath = path.join(temporaryDir, 'subtitles.srt');
      await writeSrtFile(subtitlePath, globalSubtitleCues);
      updateStoryboardExportTask(taskId, { progress: toExportPercent(86), message: '正在写入字幕轨道...' });
      const filterPath = escapeSubtitlePathForFilter(subtitlePath);
      await runCommandBinary('ffmpeg', [
        '-y',
        '-i',
        mergedPath,
        '-vf',
        `subtitles='${filterPath}'`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-c:a',
        'copy',
        outputPath
      ]);
    } else {
      await fs.promises.copyFile(mergedPath, outputPath);
    }

    const safeProjectId = sanitizeStorageSegment(params.projectId);
    const safeVersionId = sanitizeStorageSegment(params.versionId);
    const safeTaskId = sanitizeStorageSegment(taskId);
    const downloadUrl = `/uploads/${LOCAL_MEDIA_SUBDIR}/exports/${safeProjectId}/${safeVersionId}/${safeTaskId}/${fileName}`;
    updateStoryboardExportTask(taskId, {
      status: 'completed',
      progress: 100,
      message: '导出完成',
      downloadUrl,
      outputFilePath: outputPath,
      error: ''
    });
    await fs.promises.rm(temporaryDir, { recursive: true, force: true }).catch(() => {});
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || '导出失败') || '导出失败';
    updateStoryboardExportTask(taskId, {
      status: 'failed',
      progress: 100,
      message,
      error: message
    });
    await fs.promises.rm(temporaryDir, { recursive: true, force: true }).catch(() => {});
  }
}

function resolveExportMediaExtension(filePath: string, fallbackExt: '.mp4' | '.png' | '.mp3') {
  const ext = path.extname(String(filePath || '').trim()).toLowerCase();
  if (/^\.[a-z0-9]{2,10}$/.test(ext)) return ext;
  return fallbackExt;
}

function toPowerShellSingleQuoted(value: string) {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

async function createZipArchiveFromDirectory(sourceDir: string, destinationZipPath: string) {
  if (process.platform === 'win32') {
    const sourcePattern = path.join(sourceDir, '*');
    const command = `Compress-Archive -Path ${toPowerShellSingleQuoted(sourcePattern)} -DestinationPath ${toPowerShellSingleQuoted(destinationZipPath)} -Force`;
    await runCommandBinary('powershell', ['-NoProfile', '-NonInteractive', '-Command', command]);
    return;
  }
  await runCommandBinary('zip', ['-r', '-q', destinationZipPath, '.'], sourceDir);
}

async function runAllShotsExportTask(params: {
  taskId: string;
  userId: number;
  projectId: string;
  versionId: string;
  exportStartedAt: Date;
}) {
  const taskId = params.taskId;
  const outputDir = path.join(resolveMediaStorageDir(), 'exports', params.projectId, params.versionId, taskId);
  const packageDir = path.join(outputDir, 'all-shots');
  const assetCacheDir = path.join(outputDir, 'asset-cache');
  try {
    updateStoryboardExportTask(taskId, { status: 'processing', progress: toExportPercent(12), message: '正在准备分镜素材...' });
    const data = await getProjectVersionRow(params.projectId, params.versionId, params.userId);
    if (!data) {
      throw new Error('项目版本不存在或无权限');
    }
    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) throw new Error('缺少可导出的分镜数据');
    const doc = parsedDoc.value;
    const parsedState = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = parsedState.ok ? parsedState.value : { roles: {}, scenes: {}, shots: {} };
    const projectName = normalizeKey(doc?.项目名称) || normalizeKey(data.project?.title) || '未命名项目';
    const fileName = buildExportFileName(projectName, params.exportStartedAt, 'zip');
    await fs.promises.rm(packageDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(assetCacheDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.mkdir(packageDir, { recursive: true });
    await fs.promises.mkdir(outputDir, { recursive: true });
    await fs.promises.mkdir(assetCacheDir, { recursive: true });
    const shots = await collectStoryboardShotsForExport({ doc, state, assetCacheDir });
    updateStoryboardExportTask(taskId, { progress: toExportPercent(22), message: `已加载${shots.length}条分镜，正在整理素材...` });
    let copiedCount = 0;
    for (let idx = 0; idx < shots.length; idx += 1) {
      const shot = shots[idx];
      if (!shot) continue;
      const sequence = padShotSequence(idx + 1);
      const mediaExt = resolveExportMediaExtension(shot.mediaPath, shot.mediaType === 'video' ? '.mp4' : '.png');
      const mediaOutputPath = path.join(packageDir, `${sequence}${mediaExt}`);
      await fs.promises.copyFile(shot.mediaPath, mediaOutputPath);
      copiedCount += 1;
      if (shot.audioPath) {
        const audioExt = resolveExportMediaExtension(shot.audioPath, '.mp3');
        const audioOutputPath = path.join(packageDir, `${sequence}${audioExt}`);
        await fs.promises.copyFile(shot.audioPath, audioOutputPath);
        copiedCount += 1;
      }
      updateStoryboardExportTask(taskId, {
        progress: toExportPercent(22 + ((idx + 1) / shots.length) * 58),
        message: `正在整理第${idx + 1}/${shots.length}条分镜素材...`
      });
    }
    if (copiedCount < 1) {
      throw new Error('当前版本不存在可导出的分镜素材');
    }
    updateStoryboardExportTask(taskId, { progress: toExportPercent(85), message: '正在打包 ZIP 文件...' });
    const outputPath = path.join(outputDir, fileName);
    await createZipArchiveFromDirectory(packageDir, outputPath);
    const safeProjectId = sanitizeStorageSegment(params.projectId);
    const safeVersionId = sanitizeStorageSegment(params.versionId);
    const safeTaskId = sanitizeStorageSegment(taskId);
    const downloadUrl = `/uploads/${LOCAL_MEDIA_SUBDIR}/exports/${safeProjectId}/${safeVersionId}/${safeTaskId}/${fileName}`;
    updateStoryboardExportTask(taskId, {
      status: 'completed',
      progress: 100,
      message: '导出完成',
      downloadUrl,
      outputFilePath: outputPath,
      error: ''
    });
    await fs.promises.rm(packageDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(assetCacheDir, { recursive: true, force: true }).catch(() => {});
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || '导出失败') || '导出失败';
    updateStoryboardExportTask(taskId, {
      status: 'failed',
      progress: 100,
      message,
      error: message
    });
    await fs.promises.rm(packageDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(assetCacheDir, { recursive: true, force: true }).catch(() => {});
  }
}

function resolveShotVoiceMapping(params: { shot: any; plan: any; speakersByName: Map<string, AudioSpeakerConfigItem> }) {
  const roleName = normalizeKey(params.shot?.配音角色) || '旁白';
  const narrationVoice = normalizeKey(params.plan?.旁白音色);
  const roles = Array.isArray(params.plan?.角色列表) ? params.plan.角色列表 : [];
  const roleItem = roles.find((it: any) => normalizeKey(it?.角色名称) === roleName) || null;
  const roleVoice = normalizeKey(roleItem?.角色配音);
  const preferredVoice = roleName === '旁白' ? narrationVoice : (roleVoice || narrationVoice);
  if (!preferredVoice) return { ok: false as const, roleName, reason: 'missing_voice_mapping' };
  const speaker = params.speakersByName.get(preferredVoice);
  if (!speaker) return { ok: false as const, roleName, reason: 'missing_voice_mapping' };
  const voiceType = normalizeKey(speaker.voice_type);
  const modelType = normalizeKey(speaker.resource_id);
  if (!voiceType || !modelType) return { ok: false as const, roleName, reason: 'invalid_speaker_config' };
  return {
    ok: true as const,
    roleName,
    voiceName: preferredVoice,
    speaker: voiceType,
    modelType
  };
}

function resolvePreferredVoiceNameByShotAndState(params: {
  shot: any;
  stateItem: any;
  plan: any;
}) {
  const selectedVoiceName = normalizeKey(params.stateItem?.selected_voice_name);
  if (selectedVoiceName) return selectedVoiceName;
  const roleName = normalizeKey(params.shot?.配音角色) || '旁白';
  const narrationVoice = normalizeKey(params.plan?.旁白音色);
  const roles = Array.isArray(params.plan?.角色列表) ? params.plan.角色列表 : [];
  const roleItem = roles.find((it: any) => normalizeKey(it?.角色名称) === roleName) || null;
  const roleVoice = normalizeKey(roleItem?.角色配音);
  return roleName === '旁白' ? narrationVoice : (roleVoice || narrationVoice);
}

async function saveBase64AudioToLocal(base64Audio: string) {
  const cleaned = String(base64Audio || '').trim().replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '');
  const bytes = Buffer.from(cleaned, 'base64');
  if (bytes.length < 1) throw new Error('audio_decode_failed');
  const storageDir = resolveMediaStorageDir();
  await fs.promises.mkdir(storageDir, { recursive: true });
  const fileName = `${randomUUID()}.mp3`;
  const filePath = path.join(storageDir, fileName);
  await fs.promises.writeFile(filePath, bytes);
  return `/uploads/${LOCAL_MEDIA_SUBDIR}/${fileName}`;
}

type StoryboardAudioResult = {
  shot_index: number;
  shot_no: string;
  status: 'done' | 'failed';
  audio_url?: string;
  subtitle_timeline?: Array<{ start_ms: number; end_ms: number; text: string }>;
  speaker?: string;
  model_type?: string;
  voice_name?: string;
  role_name?: string;
  text?: string;
  session_id?: string;
  error?: string;
};

async function generateStoryboardShotAudios(params: {
  projectId: string;
  versionId: string;
  runId: string;
  shotList: any[];
  plan: any;
  concurrency: number;
}) {
  const speakers = await listAudioSpeakersFromDb();
  const speakersByName = new Map<string, AudioSpeakerConfigItem>();
  for (const item of speakers) {
    const name = normalizeKey(item.name);
    if (!name || speakersByName.has(name)) continue;
    speakersByName.set(name, item);
  }
  const client = getDoubaoTtsClientConfigFromEnv();
  const results = await runWithConcurrencyLimit(params.shotList, params.concurrency, async (shot, index) => {
    const shotNo = normalizeShotNo(shot, index);
    const text = normalizeKey(shot?.台词内容);
    const requestSummary = {
      run_id: params.runId,
      project_id: params.projectId,
      version_id: params.versionId,
      shot_index: index,
      shot_no: shotNo,
      role_name: normalizeKey(shot?.配音角色) || '旁白',
      text_length: text.length
    };
    if (!text) {
      const failed = { shot_index: index, shot_no: shotNo, status: 'failed' as const, error: 'missing_text' };
      await appendStoryboardAudioGenLog({
        ...requestSummary,
        status: 'failed',
        request: { text_length: 0 },
        response: { error: 'missing_text' }
      }).catch(() => {});
      return failed;
    }
    const voiceMapping = resolveShotVoiceMapping({ shot, plan: params.plan, speakersByName });
    if (!voiceMapping.ok) {
      const failed = {
        shot_index: index,
        shot_no: shotNo,
        status: 'failed' as const,
        error: voiceMapping.reason,
        role_name: voiceMapping.roleName
      };
      await appendStoryboardAudioGenLog({
        ...requestSummary,
        status: 'failed',
        request: { text_length: text.length },
        response: { error: voiceMapping.reason }
      }).catch(() => {});
      return failed;
    }
    try {
      const ttsResult = await synthesizeDoubaoTtsBase64({
        client,
        text,
        speaker: voiceMapping.speaker,
        modelType: voiceMapping.modelType,
        uid: `storyboard-${index + 1}`
      });
      const audioUrl = await saveBase64AudioToLocal(ttsResult.audioBase64);
      const done: StoryboardAudioResult = {
        shot_index: index,
        shot_no: shotNo,
        status: 'done',
        audio_url: audioUrl,
        ...(Array.isArray(ttsResult.timeline) && ttsResult.timeline.length > 0 ? { subtitle_timeline: ttsResult.timeline } : {}),
        speaker: voiceMapping.speaker,
        model_type: voiceMapping.modelType,
        voice_name: voiceMapping.voiceName,
        role_name: voiceMapping.roleName,
        text,
        session_id: ttsResult.sessionId
      };
      await appendStoryboardAudioGenLog({
        ...requestSummary,
        status: 'done',
        request: {
          text_length: text.length,
          speaker: voiceMapping.speaker,
          model_type: voiceMapping.modelType,
          voice_name: voiceMapping.voiceName
        },
        response: {
          session_id: ttsResult.sessionId,
          sentence_count: ttsResult.sentenceCount,
          usage_text_words: ttsResult.usageTextWords || 0
        },
        audio_url: audioUrl
      }).catch(() => {});
      return done;
    } catch (error: any) {
      const message = normalizeKey(error?.message || error || 'tts_failed') || 'tts_failed';
      const failed: StoryboardAudioResult = {
        shot_index: index,
        shot_no: shotNo,
        status: 'failed',
        error: message,
        speaker: voiceMapping.speaker,
        model_type: voiceMapping.modelType,
        voice_name: voiceMapping.voiceName,
        role_name: voiceMapping.roleName,
        text
      };
      await appendStoryboardAudioGenLog({
        ...requestSummary,
        status: 'failed',
        request: {
          text_length: text.length,
          speaker: voiceMapping.speaker,
          model_type: voiceMapping.modelType,
          voice_name: voiceMapping.voiceName
        },
        response: { error: message }
      }).catch(() => {});
      return failed;
    }
  });
  return results;
}

async function getImageGenConfigByUsage(usage: string) {
  const [rows] = await pool.query('SELECT * FROM image_generation_configs WHERE purpose = ? LIMIT 1', [usage]);
  const row = (rows as any[])[0];
  if (!row) return null;

  const cfg: ImageGenConfig = {
    purpose: String(row.purpose),
    width: Number(row.width ?? 2048),
    height: Number(row.height ?? 2048),
    scale: Number(row.scale ?? 0.5),
    force_single: Boolean(row.force_single ?? 1),
    return_url: Boolean(row.return_url ?? 1),
    watermark: {
      add_logo: Boolean(row.watermark_add_logo ?? 1),
      position: Number(row.watermark_position ?? 0),
      language: Number(row.watermark_language ?? 0),
      opacity: Number(row.watermark_opacity ?? 1),
      text: String(row.watermark_text ?? 'AI生成')
    },
    updated_at: row.updated_at ? String(row.updated_at) : null
  };
  return cfg;
}

async function getVideoGenConfigByUsage(usage: string) {
  const [rows] = await pool.query('SELECT * FROM video_generation_configs WHERE purpose = ? LIMIT 1', [usage]);
  const row = (rows as any[])[0];
  if (!row) return null;
  return {
    purpose: String(row.purpose || ''),
    seed: Number.isFinite(Number(row.seed)) ? Math.trunc(Number(row.seed)) : -1,
    updated_at: row.updated_at ? String(row.updated_at) : null
  } as VideoGenConfig;
}

async function createScriptPlanningRun(params: {
  purpose: string;
  model: string;
  inputText: string;
  inputLength: number;
}) {
  const id = randomUUID();
  await pool.query(
    'INSERT INTO script_planning_runs (id, purpose, model, input_text, input_length, output_raw, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, params.purpose, params.model, params.inputText, params.inputLength, '', 'streaming']
  );
  return id;
}

async function appendScriptPlanningRunDelta(runId: string, delta: string) {
  if (!delta) return;
  await pool.query(
    'UPDATE script_planning_runs SET output_raw = CONCAT(output_raw, ?) WHERE id = ?',
    [delta, runId]
  );
}

async function completeScriptPlanningRun(params: {
  runId: string;
  status: string;
  responseId?: string;
  outputJson?: any;
  errorInfo?: any;
}) {
  const outputJsonText = params.outputJson ? JSON.stringify(params.outputJson) : null;
  const errorJsonText = params.errorInfo ? JSON.stringify(params.errorInfo) : null;
  await pool.query(
    'UPDATE script_planning_runs SET status = ?, response_id = ?, output_json = ?, error_json = ? WHERE id = ?',
    [params.status, params.responseId || null, outputJsonText, errorJsonText, params.runId]
  );
}

async function runInitialProjectGeneration(params: {
  projectId: string;
  versionId: string;
  userId: number;
  content: string;
  requirementText: string;
  signal: AbortSignal;
}) {
  const startedAt = new Date();
  const logBase: Record<string, any> = {
    ts: startedAt.toISOString(),
    purpose: SCRIPT_PLANNING_USAGE,
    model: ARK_MODEL_ID,
    endpoint: 'project-initial',
    project_id: params.projectId,
    version_id: params.versionId,
    input_length: params.content.length
  };
  const inputForLog = truncateForLog(params.content, 8000);

  await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['generating', params.projectId, params.userId]);
  await pool.query('UPDATE project_versions SET status = ? WHERE id = ? AND project_id = ? LIMIT 1', ['generating', params.versionId, params.projectId]);

  if (!ARK_API_KEY) {
    await pool.query(
      'UPDATE project_versions SET status = ?, error_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
      ['failed', JSON.stringify({ message: 'Missing ARK_API_KEY in .env' }), params.versionId, params.projectId]
    );
    await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['failed', params.projectId, params.userId]);
    await appendLlmLog({ ...logBase, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: { message: 'Missing ARK_API_KEY in .env' } });
    return;
  }

  let responseId: string | undefined;
  let tokenUsage: any;
  let rawText = '';

  try {
    const promptRow = await getPromptByUsage(SCRIPT_PLANNING_USAGE).catch(() => null);
    const instructions = String(promptRow?.prompt || '').trim() || undefined;

    await appendLlmLog({ ...logBase, status: 'started', input: inputForLog.text, input_truncated: inputForLog.truncated });

    const payload = {
      model: ARK_MODEL_ID,
      input: params.content,
      instructions,
      stream: false,
      thinking: { type: 'enabled' },
      max_output_tokens: 32768,
      text: {
        format: {
          type: 'json_schema',
          name: 'script_planning_project_initial',
          schema: SCRIPT_PLANNING_SCHEMA,
          strict: true
        }
      }
    };

    const upstream = await fetch(ARK_RESPONSES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${ARK_API_KEY}` },
      body: JSON.stringify(payload),
      signal: params.signal
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      await pool.query(
        'UPDATE project_versions SET status = ?, error_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
        ['failed', JSON.stringify({ http_status: upstream.status, body: truncateForLog(errText, 8000).text }), params.versionId, params.projectId]
      );
      await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['failed', params.projectId, params.userId]);
      await appendLlmLog({ ...logBase, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: { http_status: upstream.status, body: truncateForLog(errText, 8000).text } });
      return;
    }

    const upstreamText = await upstream.text().catch(() => '');
    let upstreamJson: any;
    try {
      upstreamJson = JSON.parse(upstreamText);
    } catch {
      await pool.query(
        'UPDATE project_versions SET status = ?, error_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
        ['failed', JSON.stringify({ message: 'Upstream returned non-JSON', body: truncateForLog(upstreamText, 8000).text }), params.versionId, params.projectId]
      );
      await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['failed', params.projectId, params.userId]);
      await appendLlmLog({ ...logBase, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: { message: 'Upstream returned non-JSON' } });
      return;
    }

    responseId = typeof upstreamJson?.id === 'string' ? upstreamJson.id : undefined;
    tokenUsage = upstreamJson?.usage;
    rawText = extractOutputTextFromArkResponse(upstreamJson);
    const outputForLog = truncateForLog(rawText, 8000);
    const parsed = parseJsonWithFallback(rawText);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
      await pool.query(
        'UPDATE project_versions SET status = ?, error_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
        ['failed', JSON.stringify({ message: 'Invalid JSON output', rawTextSnippet: truncateForLog(rawText, 2000).text }), params.versionId, params.projectId]
      );
      await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['failed', params.projectId, params.userId]);
      await appendLlmLog({ ...logBase, response_id: responseId, status: 'failed', token_usage: tokenUsage, input: inputForLog.text, input_truncated: inputForLog.truncated, output: outputForLog.text, output_truncated: outputForLog.truncated, output_json_valid: false });
      return;
    }

    const doc = parsed.value as any;
    assignPlanningRequirementText(doc, params.requirementText);
    const planningDocJson = JSON.stringify(doc);

    const selectedState: any = { roles: {}, scenes: {}, shots: {} };
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const roleList = Array.isArray(plan?.角色列表) ? plan.角色列表 : [];
    const sceneList = Array.isArray(plan?.场景列表) ? plan.场景列表 : [];

    const title = normalizeKey(doc?.项目名称) || '';
    await pool.query(
      'UPDATE project_versions SET planning_doc_json = ?, selected_state_json = ?, llm_response_id = ?, error_json = NULL WHERE id = ? AND project_id = ? LIMIT 1',
      [planningDocJson, JSON.stringify(selectedState), responseId || null, params.versionId, params.projectId]
    );
    await pool.query(
      'UPDATE projects SET title = ?, current_version_id = ?, current_version_no = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? LIMIT 1',
      [title, params.versionId, 1, params.projectId, params.userId]
    );

    let cfg: ImageGenConfig | null = null;
    try {
      cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    } catch {
      cfg = getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    }
    const watermark = {
      add_logo: cfg.watermark.add_logo,
      position: cfg.watermark.position,
      language: cfg.watermark.language,
      opacity: cfg.watermark.opacity,
      logo_text_content: cfg.watermark.text
    };

    for (let i = 0; i < roleList.length; i++) {
      if (params.signal.aborted) throw new Error('Aborted');
      const item = roleList[i] || {};
      const name = normalizeKey(item?.角色名称);
      const prompt = normalizeKey(item?.角色提示词);
      if (!name || !prompt) continue;
      try {
        let lastTaskId = '';
        let lastImageUrl = '';
        await jimengGenerateSingleImage({
          prompt,
          width: cfg.width,
          height: cfg.height,
          scale: cfg.scale,
          watermark,
          signal: params.signal,
          onEvent: evt => {
            if (evt.status === 'generating') lastTaskId = String(evt.task_id || '');
            if (evt.status === 'done') {
              lastTaskId = String(evt.task_id || '');
              lastImageUrl = String(evt.image_url || '');
            }
          }
        });
        if (lastImageUrl) {
          const mediaId = await insertProjectMedia({ projectId: params.projectId, scope: 'role', itemName: name, prompt, imageUrl: lastImageUrl, sourceVersionId: params.versionId });
          selectedState.roles[name] = { selected_media_id: mediaId, selected_prompt: prompt, selected_image_url: lastImageUrl, task_id: lastTaskId || null };
          await pool.query(
            'UPDATE project_versions SET selected_state_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
            [JSON.stringify(selectedState), params.versionId, params.projectId]
          );
        }
      } catch (e: any) {
        if (params.signal.aborted || e?.name === 'AbortError' || String(e?.message || '') === 'Aborted') throw e;
      }
    }

    for (let i = 0; i < sceneList.length; i++) {
      if (params.signal.aborted) throw new Error('Aborted');
      const item = sceneList[i] || {};
      const name = normalizeKey(item?.场景名称);
      const prompt = normalizeKey(item?.场景提示词);
      if (!name || !prompt) continue;
      try {
        let lastTaskId = '';
        let lastImageUrl = '';
        await jimengGenerateSingleImage({
          prompt,
          width: cfg.width,
          height: cfg.height,
          scale: cfg.scale,
          watermark,
          signal: params.signal,
          onEvent: evt => {
            if (evt.status === 'generating') lastTaskId = String(evt.task_id || '');
            if (evt.status === 'done') {
              lastTaskId = String(evt.task_id || '');
              lastImageUrl = String(evt.image_url || '');
            }
          }
        });
        if (lastImageUrl) {
          const mediaId = await insertProjectMedia({ projectId: params.projectId, scope: 'scene', itemName: name, prompt, imageUrl: lastImageUrl, sourceVersionId: params.versionId });
          selectedState.scenes[name] = { selected_media_id: mediaId, selected_prompt: prompt, selected_image_url: lastImageUrl, task_id: lastTaskId || null };
          await pool.query(
            'UPDATE project_versions SET selected_state_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
            [JSON.stringify(selectedState), params.versionId, params.projectId]
          );
        }
      } catch (e: any) {
        if (params.signal.aborted || e?.name === 'AbortError' || String(e?.message || '') === 'Aborted') throw e;
      }
    }

    await pool.query(
      'UPDATE project_versions SET status = ?, planning_doc_json = ?, selected_state_json = ?, llm_response_id = ?, error_json = NULL WHERE id = ? AND project_id = ? LIMIT 1',
      ['completed', planningDocJson, JSON.stringify(selectedState), responseId || null, params.versionId, params.projectId]
    );

    await pool.query(
      'UPDATE projects SET status = ?, title = ?, current_version_id = ?, current_version_no = ? WHERE id = ? AND user_id = ? LIMIT 1',
      ['completed', title, params.versionId, 1, params.projectId, params.userId]
    );

    await appendLlmLog({
      ...logBase,
      response_id: responseId,
      status: 'completed',
      token_usage: tokenUsage,
      input: inputForLog.text,
      input_truncated: inputForLog.truncated,
      output: truncateForLog(rawText, 8000).text,
      output_truncated: truncateForLog(rawText, 8000).truncated,
      output_json_valid: true
    });
  } catch (error: any) {
    if (params.signal.aborted || error?.name === 'AbortError' || String(error?.message || '') === 'Aborted') return;
    const errInfo = { message: error?.message || String(error), name: error?.name, stack: error?.stack };
    await pool.query(
      'UPDATE project_versions SET status = ?, error_json = ? WHERE id = ? AND project_id = ? LIMIT 1',
      ['failed', JSON.stringify(errInfo), params.versionId, params.projectId]
    );
    await pool.query('UPDATE projects SET status = ? WHERE id = ? AND user_id = ? LIMIT 1', ['failed', params.projectId, params.userId]);
    await appendLlmLog({ ...logBase, response_id: responseId, status: 'failed', token_usage: tokenUsage, input: inputForLog.text, input_truncated: inputForLog.truncated, output: truncateForLog(rawText, 8000).text, output_truncated: truncateForLog(rawText, 8000).truncated, error: errInfo });
  }
}

// 中间件配置
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态文件服务 - 用于访问上传的预览图
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}
app.use('/uploads', express.static(uploadDir));

// Multer 配置 - 图片上传
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage: storage });
const createProjectAttachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CREATE_PROJECT_ATTACHMENT_MAX_SIZE }
});

const handleCreateProjectAttachmentUpload: express.RequestHandler = (req, res, next) => {
  createProjectAttachmentUpload.single('attachment')(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: `Attachment too large. Max size is ${Math.floor(CREATE_PROJECT_ATTACHMENT_MAX_SIZE / (1024 * 1024))}MB.` });
    }
    return res.status(400).json({ error: 'Invalid attachment upload payload.' });
  });
};

/**
 * 初始化数据库
 */
initDatabase()
  .then(() => {
    startMediaCompensationScheduler();
  })
  .catch(err => {
    console.error('Failed to initialize database:', err);
  });

// --- API 路由 ---

app.post('/api/auth/register', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!username || username.length > 255 || password.length < 8) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.query('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [
      username,
      passwordHash,
      'user'
    ]);
    const userId = Number((result as any).insertId);
    const token = signAccessToken(userId, 'user');
    res.json({ token, user: { id: userId, username, role: 'user' } });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already exists' });
    }
    console.error('Register error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!username || username.length > 255 || !password) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, username, password_hash, role FROM users WHERE username = ? LIMIT 1',
      [username]
    );
    const userRow = (rows as any[])[0];
    if (!userRow?.password_hash) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const ok = await bcrypt.compare(password, String(userRow.password_hash));
    if (!ok) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const userId = Number(userRow.id);
    const role = (String(userRow.role || 'user') as AuthRole);
    const token = signAccessToken(userId, role);
    res.json({ token, user: { id: userId, username: String(userRow.username), role } });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/auth/me', authRequired, async (req, res) => {
  res.json({ user: (req as any).user });
});

app.post('/api/projects', authRequired, handleCreateProjectAttachmentUpload, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  const inspiration = String(req.body?.inspiration || '').trim();
  let attachmentText = '';
  try {
    const attachmentSource = extractAttachmentFromRequest(req);
    if (attachmentSource) {
      const parsedAttachment = await parseAttachmentContent(attachmentSource);
      attachmentText = parsedAttachment.text;
    }
  } catch (error: any) {
    if (error instanceof AttachmentValidationError) {
      return res.status(error.status).json({ error: error.message });
    }
    return res.status(400).json({ error: 'Failed to parse attachment content.' });
  }

  if (!inspiration && !attachmentText) {
    return res.status(400).json({ error: 'Invalid inspiration or attachment' });
  }

  const projectId = randomUUID();
  const versionId = randomUUID();
  const content = buildProjectInputContent(inspiration, attachmentText);
  const requirementText = inspiration || attachmentText;

  try {
    await pool.query(
      'INSERT INTO projects (id, user_id, title, status, current_version_id, current_version_no) VALUES (?, ?, ?, ?, ?, ?)',
      [projectId, userId, '', 'creating', versionId, 1]
    );
    await pool.query(
      'INSERT INTO project_versions (id, project_id, version_no, status, change_type, base_version_id, planning_doc_json, selected_state_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [versionId, projectId, 1, 'creating', 'initial', null, null, JSON.stringify({ roles: {}, scenes: {}, shots: {} })]
    );

    const abortController = new AbortController();
    projectAbortControllers.set(projectId, abortController);
    setTimeout(() => {
      runInitialProjectGeneration({ projectId, versionId, userId, content, requirementText, signal: abortController.signal })
        .catch(() => {})
        .finally(() => {
          if (projectAbortControllers.get(projectId) === abortController) projectAbortControllers.delete(projectId);
        });
    }, 0);

    return res.status(200).json({ projectId, versionId, versionNo: 1, status: 'creating' });
  } catch (error: any) {
    console.error('Create project error:', error);
    return res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/projects', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const [rows] = await pool.query(
      'SELECT id, title, status, current_version_id, current_version_no, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC',
      [userId]
    );
    const projects = rows as any[];
    const versionIds = Array.from(
      new Set(
        projects
          .map(p => String(p?.current_version_id || '').trim())
          .filter(Boolean)
      )
    );
    const versionMap = new Map<string, any>();
    if (versionIds.length > 0) {
      const placeholders = versionIds.map(() => '?').join(',');
      const [vrows] = await pool.query(
        `SELECT id, planning_doc_json, selected_state_json FROM project_versions WHERE id IN (${placeholders})`,
        versionIds
      );
      for (const v of vrows as any[]) versionMap.set(String(v.id), v);
    }

    const projectDrafts = projects.map(p => {
      const curVid = String(p?.current_version_id || '').trim();
      const v = curVid ? versionMap.get(curVid) : null;
      let coverImageUrl = '';
      let requirementExcerpt = '';
      let selectedMediaId = '';
      try {
        const planningDoc = v?.planning_doc_json ? parseJsonWithFallback(String(v.planning_doc_json)).value : null;
        const selectedState = v?.selected_state_json ? parseJsonWithFallback(String(v.selected_state_json)).value : null;
        const plan = planningDoc?.策划文档 && typeof planningDoc.策划文档 === 'object' ? planningDoc.策划文档 : null;
        const req = plan && typeof plan.剧本需求 === 'string' ? plan.剧本需求.trim() : '';
        requirementExcerpt = req;

        const roleList = plan && Array.isArray(plan.角色列表) ? plan.角色列表 : [];
        const firstRoleName = roleList.length > 0 ? normalizeKey(roleList[0]?.角色名称) : '';
        const rolesState = selectedState?.roles && typeof selectedState.roles === 'object' ? selectedState.roles : null;
        const firstSelectedMediaId = firstRoleName && rolesState?.[firstRoleName]?.selected_media_id
          ? String(rolesState[firstRoleName].selected_media_id)
          : '';
        const firstSelectedUrl = firstRoleName && rolesState?.[firstRoleName]?.selected_image_url
          ? String(rolesState[firstRoleName].selected_image_url)
          : '';
        selectedMediaId = firstSelectedMediaId;
        coverImageUrl = firstSelectedUrl;
      } catch {
      }
      return { ...p, cover_image_url: coverImageUrl, requirement_excerpt: requirementExcerpt, __selected_media_id: selectedMediaId };
    });

    const selectedMediaIds = Array.from(
      new Set(
        projectDrafts
          .map((it: any) => String(it?.__selected_media_id || '').trim())
          .filter(Boolean)
      )
    );
    const mediaResolvedMap = new Map<string, string>();
    if (selectedMediaIds.length > 0) {
      const placeholders = selectedMediaIds.map(() => '?').join(',');
      const [mediaRows] = await pool.query(
        `SELECT id, image_url, remote_url, local_url, generated_at, remote_expires_at, created_at
         FROM project_media
         WHERE id IN (${placeholders})`,
        selectedMediaIds
      );
      const rowsList = mediaRows as any[];
      await Promise.all(rowsList.map(async (r) => {
        const id = String(r?.id || '').trim();
        if (!id) return;
        const resolved = await resolveMediaUrlByStrategy(r as ProjectMediaRow);
        if (resolved) mediaResolvedMap.set(id, resolved);
      }));
    }
    const enhanced = projectDrafts.map((it: any) => {
      const mediaId = String(it?.__selected_media_id || '').trim();
      const resolvedCover = mediaId ? String(mediaResolvedMap.get(mediaId) || '') : '';
      const cover = resolvedCover || String(it?.cover_image_url || '');
      const { __selected_media_id, ...rest } = it;
      return { ...rest, cover_image_url: cover };
    });

    res.json({ projects: enhanced });
  } catch (error) {
    console.error('List projects error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/projects/:projectId', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  if (!projectId) return res.status(400).json({ error: 'Invalid projectId' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectVersions(projectId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });
    res.json({ project: data.project, versions: data.versions });
  } catch (error) {
    console.error('Fetch project error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/projects/:projectId/chats', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const limit = Number(String(req.query?.limit || '').trim() || '500');
  if (!projectId) return res.status(400).json({ error: 'Invalid projectId' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectChatMessages(projectId, userId, limit);
    if (!data) return res.status(404).json({ error: 'Not found' });
    const messages = (data.messages || []).map((m: any) => {
      const agentReport = m?.agent_report_json ? parseJsonWithFallback(String(m.agent_report_json)).value : null;
      return {
        id: String(m.id),
        role: String(m.role || ''),
        text: String(m.text || ''),
        agentReport,
        created_at: m.created_at
      };
    });
    res.json({ project: data.project, messages });
  } catch (error) {
    console.error('Fetch chats error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/shots/:shotId/preview-audio', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const shotId = toSafePositiveInt(req.params.shotId, 0, 1, 99999);
  if (!projectId || !versionId || !shotId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  const text = normalizeKey(req.body?.text);
  const ttsTextRaw = normalizeKey(req.body?.tts_text);
  const textTypeRaw = normalizeKey(req.body?.text_type);
  const roleNameRaw = normalizeKey(req.body?.role_name);
  const voiceType = normalizeKey(req.body?.voice_type);
  const emotion = normalizeKey(req.body?.emotion);
  const speedRaw = Number(req.body?.speed);
  const volumeRaw = Number(req.body?.volume);
  const normalizePreviewRatioValue = (value: number, fallback = 0) => {
    if (!Number.isFinite(value)) return fallback;
    if (value >= 0.5 && value <= 2) {
      return Math.max(-50, Math.min(100, Math.round((value - 1) * 100)));
    }
    return Math.max(-50, Math.min(100, Math.round(value)));
  };
  if (!text) return res.status(400).json({ error: 'Missing text' });
  if (!voiceType) return res.status(400).json({ error: 'Missing voice_type' });
  const ttsInput = resolveTtsInputText({ text, ttsText: ttsTextRaw, textType: textTypeRaw });
  const speed = normalizePreviewRatioValue(speedRaw, 0);
  const volume = normalizePreviewRatioValue(volumeRaw, 0);

  const runId = randomUUID();
  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    const shotIndex = shotId - 1;
    const shot = shotList[shotIndex];
    if (!shot || typeof shot !== 'object') return res.status(404).json({ error: 'Shot not found' });

    const [speakerRows] = await pool.query(
      'SELECT resource_id, voice_type, name, emotions_json FROM audio_speaker_configs WHERE voice_type = ? LIMIT 1',
      [voiceType]
    );
    const speakerRow = (speakerRows as any[])[0];
    if (!speakerRow) return res.status(400).json({ error: 'Invalid voice_type' });
    const modelType = normalizeKey(speakerRow?.resource_id);
    if (!modelType) return res.status(400).json({ error: 'Invalid speaker model_type' });

    const allowedEmotionOptions = parseJsonEmotionOptions(speakerRow?.emotions_json);
    const normalizedEmotion = (() => {
      if (!emotion) return '';
      if (allowedEmotionOptions.length < 1) return '';
      const byValue = allowedEmotionOptions.find(item => item.value === emotion);
      if (byValue) return byValue.value;
      const byLabel = allowedEmotionOptions.find(item => item.label === emotion);
      return byLabel?.value || '';
    })();
    const normalizedEmotionLabel = (() => {
      if (!normalizedEmotion) return '';
      const hit = allowedEmotionOptions.find(item => item.value === normalizedEmotion);
      return hit?.label || '';
    })();

    const requestSummary = {
      run_id: runId,
      project_id: projectId,
      version_id: versionId,
      shot_index: shotIndex,
      shot_no: normalizeShotNo(shot, shotIndex),
      role_name: roleNameRaw || normalizeKey((shot as any)?.配音角色) || '旁白',
      text_length: ttsInput.ttsText.length,
      text_type: ttsInput.textType,
      emotion: normalizedEmotion || null,
      emotion_label: normalizedEmotionLabel || null
    };

    const client = getDoubaoTtsClientConfigFromEnv();
    const ttsResult = await synthesizeDoubaoTtsBase64({
      client,
      text: ttsInput.ttsText,
      textType: ttsInput.textType,
      speaker: voiceType,
      modelType,
      ...(normalizedEmotion ? { emotion: normalizedEmotion } : {}),
      speed,
      volume,
      uid: `preview-${shotId}`
    });
    const audioUrl = await saveBase64AudioToLocal(ttsResult.audioBase64);

    await appendStoryboardAudioGenLog({
      ...requestSummary,
      status: 'done',
      request: {
        text_length: text.length,
        text_type: ttsInput.textType,
        speaker: voiceType,
        model_type: modelType,
        voice_name: String(speakerRow?.name || '').trim(),
        emotion: normalizedEmotion || null,
        emotion_label: normalizedEmotionLabel || null,
        speed,
        volume
      },
      response: {
        session_id: ttsResult.sessionId,
        sentence_count: ttsResult.sentenceCount,
        usage_text_words: ttsResult.usageTextWords || 0
      },
      audio_url: audioUrl
    }).catch(() => {});

    res.json({
      projectId,
      versionId,
      shot_id: shotId,
      shot_index: shotIndex,
      audio_url: audioUrl,
      voice_name: String(speakerRow?.name || '').trim(),
      emotion: normalizedEmotion || null,
      emotion_label: normalizedEmotionLabel || null,
      speed,
      volume
    });
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || 'tts_failed') || 'tts_failed';
    const upstreamError = normalizeKey(error?.upstreamError || error?.cause?.message || '') || '';
    const rawError = normalizeKey(error?.raw || error?.stack || '') || '';
    await appendStoryboardAudioGenLog({
      run_id: runId,
      project_id: projectId,
      version_id: versionId,
      shot_index: shotId - 1,
      status: 'failed',
      request: {
        text_length: text.length,
        text_type: ttsInput.textType,
        speaker: voiceType,
        emotion: emotion || null,
        speed,
        volume
      },
      response: {
        error: message,
        upstream_error: upstreamError || null,
        raw_error: rawError || null
      }
    }).catch(() => {});
    console.error('Preview storyboard audio error:', error);
    res.status(500).json({ error: message || '试听重生成失败' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/shots/:shotId/apply-audio', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const shotId = toSafePositiveInt(req.params.shotId, 0, 1, 99999);
  if (!projectId || !versionId || !shotId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  const text = normalizeKey(req.body?.text);
  const ttsTextRaw = normalizeKey(req.body?.tts_text);
  const textTypeRaw = normalizeKey(req.body?.text_type);
  const roleName = normalizeKey(req.body?.role_name) || '旁白';
  const voiceType = normalizeKey(req.body?.voice_type);
  const emotion = normalizeKey(req.body?.emotion);
  const speedRaw = Number(req.body?.speed);
  const volumeRaw = Number(req.body?.volume);
  const currentAudioUrl = normalizeKey(req.body?.current_audio_url);
  const applyToRoleRaw = req.body?.apply_to_role && typeof req.body.apply_to_role === 'object' ? req.body.apply_to_role : {};
  const applyToRole = {
    timbre: Boolean((applyToRoleRaw as any)?.timbre),
    volume: Boolean((applyToRoleRaw as any)?.volume),
    speed: Boolean((applyToRoleRaw as any)?.speed)
  };
  const normalizePreviewRatioValue = (value: number, fallback = 0) => {
    if (!Number.isFinite(value)) return fallback;
    if (value >= 0.5 && value <= 2) {
      return Math.max(-50, Math.min(100, Math.round((value - 1) * 100)));
    }
    return Math.max(-50, Math.min(100, Math.round(value)));
  };
  if (!text) return res.status(400).json({ error: 'Missing text' });
  if (!voiceType) return res.status(400).json({ error: 'Missing voice_type' });
  const currentShotTtsInput = resolveTtsInputText({ text, ttsText: ttsTextRaw, textType: textTypeRaw });
  const speed = normalizePreviewRatioValue(speedRaw, 0);
  const volume = normalizePreviewRatioValue(volumeRaw, 0);
  const runId = randomUUID();

  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    const shotIndex = shotId - 1;
    const currentShot = shotList[shotIndex];
    if (!currentShot || typeof currentShot !== 'object') return res.status(404).json({ error: 'Shot not found' });

    const [selectedSpeakerRows] = await pool.query(
      'SELECT resource_id, voice_type, name, emotions_json FROM audio_speaker_configs WHERE voice_type = ? LIMIT 1',
      [voiceType]
    );
    const selectedSpeaker = (selectedSpeakerRows as any[])[0];
    if (!selectedSpeaker) return res.status(400).json({ error: 'Invalid voice_type' });
    const selectedModelType = normalizeKey(selectedSpeaker?.resource_id);
    const selectedVoiceName = normalizeKey(selectedSpeaker?.name);
    if (!selectedModelType || !selectedVoiceName) return res.status(400).json({ error: 'Invalid speaker config' });

    const allowedEmotionOptions = parseJsonEmotionOptions(selectedSpeaker?.emotions_json);
    const normalizedEmotion = (() => {
      if (!emotion) return '';
      if (allowedEmotionOptions.length < 1) return '';
      const byValue = allowedEmotionOptions.find(item => item.value === emotion);
      if (byValue) return byValue.value;
      const byLabel = allowedEmotionOptions.find(item => item.label === emotion);
      return byLabel?.value || '';
    })();
    const normalizedEmotionLabel = (() => {
      if (!normalizedEmotion) return '';
      const hit = allowedEmotionOptions.find(item => item.value === normalizedEmotion);
      return hit?.label || '';
    })();

    const allSpeakers = await listAudioSpeakersFromDb();
    const speakersByName = new Map<string, AudioSpeakerConfigItem>();
    for (const item of allSpeakers) {
      const key = normalizeKey(item?.name);
      if (!key || speakersByName.has(key)) continue;
      speakersByName.set(key, item);
    }

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles || typeof state.roles !== 'object') state.roles = {};
    if (!state.scenes || typeof state.scenes !== 'object') state.scenes = {};
    if (!state.shots || typeof state.shots !== 'object') state.shots = {};

    (currentShot as any).台词内容 = text;
    (currentShot as any).配音角色 = roleName;
    if (normalizedEmotion) {
      (currentShot as any).配音情绪 = normalizedEmotion;
    } else if ((currentShot as any).配音情绪) {
      delete (currentShot as any).配音情绪;
    }

    const targetIndexSet = new Set<number>([shotIndex]);
    if (applyToRole.timbre || applyToRole.volume || applyToRole.speed) {
      for (let i = 0; i < shotList.length; i += 1) {
        const shot = shotList[i];
        const shotRoleName = normalizeKey((shot as any)?.配音角色) || '旁白';
        if (shotRoleName === roleName) targetIndexSet.add(i);
      }
    }
    const targetIndexes = Array.from(targetIndexSet.values()).sort((a, b) => a - b);
    const client = getDoubaoTtsClientConfigFromEnv();

    const outputs = await runWithConcurrencyLimit(targetIndexes, 10, async (targetIndex) => {
      const shot = shotList[targetIndex];
      const isCurrentShot = targetIndex === shotIndex;
      const shotNo = normalizeShotNo(shot, targetIndex);
      const targetText = normalizeKey((shot as any)?.台词内容);
      const targetRoleName = normalizeKey((shot as any)?.配音角色) || '旁白';
      const requestSummary = {
        run_id: runId,
        project_id: projectId,
        version_id: versionId,
        shot_index: targetIndex,
        shot_no: shotNo,
        role_name: targetRoleName,
        text_length: targetText.length
      };

      if (!targetText) {
        const error = 'missing_text';
        await appendStoryboardAudioGenLog({
          ...requestSummary,
          status: 'failed',
          request: { text_length: 0 },
          response: { error }
        }).catch(() => {});
        return { shot_index: targetIndex, shot_no: shotNo, status: 'failed' as const, error, role_name: targetRoleName };
      }

      const resolveSpeakerForTarget = () => {
        if (isCurrentShot || applyToRole.timbre) {
          return {
            voiceType,
            modelType: selectedModelType,
            voiceName: selectedVoiceName
          };
        }
        const stateItem = state.shots[String(targetIndex)] && typeof state.shots[String(targetIndex)] === 'object' ? state.shots[String(targetIndex)] : {};
        const preferredVoice = resolvePreferredVoiceNameByShotAndState({ shot, stateItem, plan });
        const speaker = preferredVoice ? speakersByName.get(preferredVoice) : null;
        if (!speaker) return null;
        const fallbackVoiceType = normalizeKey(speaker.voice_type);
        const fallbackModelType = normalizeKey(speaker.resource_id);
        const fallbackVoiceName = normalizeKey(speaker.name);
        if (!fallbackVoiceType || !fallbackModelType || !fallbackVoiceName) return null;
        return {
          voiceType: fallbackVoiceType,
          modelType: fallbackModelType,
          voiceName: fallbackVoiceName
        };
      };
      const targetSpeaker = resolveSpeakerForTarget();
      if (!targetSpeaker) {
        const error = 'missing_voice_mapping';
        await appendStoryboardAudioGenLog({
          ...requestSummary,
          status: 'failed',
          request: { text_length: targetText.length },
          response: { error }
        }).catch(() => {});
        return { shot_index: targetIndex, shot_no: shotNo, status: 'failed' as const, error, role_name: targetRoleName };
      }

      if (isCurrentShot && currentAudioUrl) {
        (shot as any).audio_url = currentAudioUrl;
        (shot as any).audio_error = '';
        const prev = state.shots[String(targetIndex)] && typeof state.shots[String(targetIndex)] === 'object' ? state.shots[String(targetIndex)] : {};
        const nextStateItem: any = {
          ...prev,
          selected_audio_url: currentAudioUrl,
          selected_audio_error: null,
          selected_voice_name: targetSpeaker.voiceName,
          selected_voice_role: targetRoleName,
          selected_emotion: normalizedEmotion || null,
          selected_speed: speed,
          selected_volume: volume,
          shot_no: shotNo
        };
        state.shots[String(targetIndex)] = nextStateItem;
        return {
          shot_index: targetIndex,
          shot_no: shotNo,
          status: 'done' as const,
          audio_url: currentAudioUrl,
          role_name: targetRoleName,
          voice_name: targetSpeaker.voiceName
        };
      }

      const requestForTts: any = {
        client,
        speaker: targetSpeaker.voiceType,
        modelType: targetSpeaker.modelType,
        uid: `apply-${shotId}-${targetIndex + 1}`
      };
      const targetTtsInput = isCurrentShot
        ? currentShotTtsInput
        : resolveTtsInputText({ text: targetText });
      requestForTts.text = targetTtsInput.ttsText;
      requestForTts.textType = targetTtsInput.textType;
      if (isCurrentShot && normalizedEmotion) requestForTts.emotion = normalizedEmotion;
      if (isCurrentShot || applyToRole.speed) requestForTts.speed = speed;
      if (isCurrentShot || applyToRole.volume) requestForTts.volume = volume;

      try {
        const ttsResult = await synthesizeDoubaoTtsBase64(requestForTts);
        const audioUrl = await saveBase64AudioToLocal(ttsResult.audioBase64);
        (shot as any).audio_url = audioUrl;
        (shot as any).audio_error = '';
        if (Array.isArray(ttsResult.timeline) && ttsResult.timeline.length > 0) {
          (shot as any).subtitle_timeline = ttsResult.timeline;
        }

        const prev = state.shots[String(targetIndex)] && typeof state.shots[String(targetIndex)] === 'object' ? state.shots[String(targetIndex)] : {};
        const nextStateItem: any = {
          ...prev,
          selected_audio_url: audioUrl,
          selected_audio_error: null,
          selected_voice_name: targetSpeaker.voiceName,
          selected_voice_role: targetRoleName,
          shot_no: shotNo
        };
        if (Array.isArray(ttsResult.timeline) && ttsResult.timeline.length > 0) {
          nextStateItem.selected_subtitle_timeline = ttsResult.timeline;
        }
        if (isCurrentShot) {
          nextStateItem.selected_emotion = normalizedEmotion || null;
          nextStateItem.selected_speed = speed;
          nextStateItem.selected_volume = volume;
        } else {
          if (applyToRole.speed) nextStateItem.selected_speed = speed;
          if (applyToRole.volume) nextStateItem.selected_volume = volume;
        }
        state.shots[String(targetIndex)] = nextStateItem;

        await appendStoryboardAudioGenLog({
          ...requestSummary,
          status: 'done',
          request: {
            text_length: targetText.length,
            text_type: targetTtsInput.textType,
            speaker: targetSpeaker.voiceType,
            model_type: targetSpeaker.modelType,
            voice_name: targetSpeaker.voiceName,
            emotion: isCurrentShot ? (normalizedEmotion || null) : null,
            speed: (isCurrentShot || applyToRole.speed) ? speed : null,
            volume: (isCurrentShot || applyToRole.volume) ? volume : null
          },
          response: {
            session_id: ttsResult.sessionId,
            sentence_count: ttsResult.sentenceCount,
            usage_text_words: ttsResult.usageTextWords || 0
          },
          audio_url: audioUrl
        }).catch(() => {});

        return {
          shot_index: targetIndex,
          shot_no: shotNo,
          status: 'done' as const,
          audio_url: audioUrl,
          role_name: targetRoleName,
          voice_name: targetSpeaker.voiceName
        };
      } catch (error: any) {
        const message = normalizeKey(error?.message || error || 'tts_failed') || 'tts_failed';
        (shot as any).audio_error = message;
        const prev = state.shots[String(targetIndex)] && typeof state.shots[String(targetIndex)] === 'object' ? state.shots[String(targetIndex)] : {};
        state.shots[String(targetIndex)] = {
          ...prev,
          selected_audio_error: message,
          shot_no: shotNo
        };
        await appendStoryboardAudioGenLog({
          ...requestSummary,
          status: 'failed',
          request: {
            text_length: targetText.length,
            text_type: targetTtsInput.textType,
            speaker: targetSpeaker.voiceType,
            model_type: targetSpeaker.modelType,
            voice_name: targetSpeaker.voiceName
          },
          response: { error: message }
        }).catch(() => {});
        return {
          shot_index: targetIndex,
          shot_no: shotNo,
          status: 'failed' as const,
          error: message,
          role_name: targetRoleName,
          voice_name: targetSpeaker.voiceName
        };
      }
    });

    await pool.query(
      'UPDATE project_versions SET planning_doc_json = ?, selected_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? LIMIT 1',
      [JSON.stringify(doc), JSON.stringify(state), versionId, projectId]
    );

    const doneCount = outputs.filter(item => item.status === 'done').length;
    const failedCount = outputs.length - doneCount;
    res.json({
      projectId,
      versionId,
      shot_id: shotId,
      role_name: roleName,
      apply_to_role: applyToRole,
      speed,
      volume,
      emotion: normalizedEmotion || null,
      emotion_label: normalizedEmotionLabel || null,
      affected_total: outputs.length,
      affected_done: doneCount,
      affected_failed: failedCount,
      affected_shots: outputs
    });
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || 'apply_audio_failed') || 'apply_audio_failed';
    console.error('Apply storyboard audio error:', error);
    res.status(500).json({ error: message || '确认修改失败' });
  }
});

app.get('/api/projects/:projectId/versions/:versionId', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  if (!projectId || !versionId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });
    const planningDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)).value : null;
    const selectedState = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)).value : { roles: {}, scenes: {}, shots: {} };
    const [mediaRows] = await pool.query(
      `SELECT id, scope, item_name, prompt, image_url, remote_url, local_url, generated_at, remote_expires_at, sync_status, created_at, source_version_id
       FROM project_media
       WHERE project_id = ?
       ORDER BY created_at DESC`,
      [projectId]
    );
    const mediaResolvedMap = new Map<string, string>();
    await Promise.all((mediaRows as any[]).map(async (r) => {
      const mediaId = String(r?.id || '').trim();
      if (!mediaId) return;
      const resolved = await resolveMediaUrlByStrategy(r as ProjectMediaRow);
      if (resolved) mediaResolvedMap.set(mediaId, resolved);
    }));
    const media = { roles: {} as any, scenes: {} as any };
    for (const r of mediaRows as any[]) {
      const scope = String(r.scope || '');
      const name = String(r.item_name || '');
      if (!name) continue;
      const bucket = scope === 'scene' ? media.scenes : media.roles;
      if (!bucket[name]) bucket[name] = [];
      const mediaId = String(r.id);
      const resolvedUrl = String(mediaResolvedMap.get(mediaId) || r.local_url || r.remote_url || r.image_url || '');
      bucket[name].push({
        id: mediaId,
        prompt: String(r.prompt || ''),
        image_url: String(r.image_url || ''),
        resolved_url: resolvedUrl,
        remote_url: String(r.remote_url || r.image_url || ''),
        local_url: String(r.local_url || ''),
        generated_at: r.generated_at || null,
        remote_expires_at: r.remote_expires_at || null,
        sync_status: String(r.sync_status || ''),
        created_at: r.created_at,
        source_version_id: r.source_version_id || null
      });
    }
    const normalizeSelectedState = (input: any) => {
      const out = input && typeof input === 'object' ? JSON.parse(JSON.stringify(input)) : { roles: {}, scenes: {}, shots: {} };
      if (!out.roles || typeof out.roles !== 'object') out.roles = {};
      if (!out.scenes || typeof out.scenes !== 'object') out.scenes = {};
      if (!out.shots || typeof out.shots !== 'object') out.shots = {};
      for (const bucketKey of ['roles', 'scenes', 'shots']) {
        const bucket = out[bucketKey];
        for (const name of Object.keys(bucket)) {
          const item = bucket[name] && typeof bucket[name] === 'object' ? bucket[name] : {};
          const selectedMediaId = String(item.selected_media_id || '').trim();
          const resolved = selectedMediaId ? String(mediaResolvedMap.get(selectedMediaId) || '') : '';
          if (resolved) {
            item.selected_image_url = resolved;
            item.selected_resolved_url = resolved;
          }
          bucket[name] = item;
        }
      }
      return out;
    };
    const normalizedSelectedState = normalizeSelectedState(selectedState);
    res.json({ project: data.project, version: data.version, planningDoc, selectedState: normalizedSelectedState, media });
  } catch (error) {
    console.error('Fetch version error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/projects/:projectId/versions/:versionId/storyboard/shots/:shotId/image-window/messages', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const shotId = Math.trunc(Number(req.params.shotId || 0));
  const limit = Math.trunc(Number(req.query.limit || 200));
  if (!projectId || !versionId || !Number.isFinite(shotId) || shotId <= 0) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });
    const rows = await listStoryboardImageWindowMessages({ projectId, versionId, shotId, limit });
    const messages = rows.map(row => ({
      id: Number(row.id),
      role: String(row.role || ''),
      message_type: String(row.message_type || ''),
      mode: String(row.mode || ''),
      content: String(row.content || ''),
      payload: parseImageWindowPayload(row.payload_json),
      created_at: row.created_at || null
    }));
    res.json({ projectId, versionId, shot_id: shotId, messages });
  } catch (error) {
    console.error('Fetch storyboard image window messages error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/shots/:shotId/image-window/generate', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const runId = randomUUID();
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const shotId = Math.trunc(Number(req.params.shotId || 0));
  const mode = String(req.body?.mode || '').trim() as StoryboardImageWindowMode;
  const prompt = String(req.body?.prompt || '').trim();
  const singleReferenceUrl = String(req.body?.reference_image_url || '').trim();
  const referenceImageUrlsRaw = Array.isArray(req.body?.reference_image_urls) ? req.body.reference_image_urls : [];
  const referenceNamesRaw = Array.isArray(req.body?.reference_names) ? req.body.reference_names : [];
  const aspectRatioRaw = String(req.body?.aspect_ratio || '').trim();
  const framesRaw = Number(req.body?.frames);
  const videoFrames = Number.isFinite(framesRaw) ? Math.trunc(framesRaw) : 0;
  let resolvedVideoSeed = -1;
  const videoAspectRatio = aspectRatioRaw;
  if (!projectId || !versionId || !Number.isFinite(shotId) || shotId <= 0) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  if (mode !== 'chat' && mode !== 'text-to-image' && mode !== 'video') return res.status(400).json({ error: 'Invalid mode' });
  if (!prompt) return res.status(400).json({ error: 'Prompt is required' });
  if (mode === 'video') {
    if (!singleReferenceUrl) return res.status(400).json({ error: 'Missing reference image url' });
    if (!/^\d+:\d+$/.test(videoAspectRatio)) return res.status(400).json({ error: 'Invalid aspect_ratio' });
    if (!Number.isFinite(videoFrames) || videoFrames <= 0) return res.status(400).json({ error: 'Invalid frames' });
  }

  const size = getStoryboardSizeFromRequestBody(req.body);
  if (!size) return res.status(400).json({ error: 'Invalid width/height' });

  try {
    const toRequestAbsoluteUrl = (rawUrl: string) => {
      const value = String(rawUrl || '').trim();
      if (!value) return '';
      if (/^https?:\/\//i.test(value)) return value;
      const host = String(req.get('host') || '').trim();
      if (!host) return value;
      if (value.startsWith('/')) return `${req.protocol}://${host}${value}`;
      return `${req.protocol}://${host}/${value}`;
    };
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    if (shotId < 1 || shotId > shotList.length) return res.status(404).json({ error: 'Shot not found' });

    const references: Array<{ name: string; url: string }> = [];
    if (mode === 'chat' || mode === 'video') {
      if (!singleReferenceUrl) return res.status(400).json({ error: 'Missing reference image url' });
      references.push({ name: '参考图', url: singleReferenceUrl });
    } else {
      for (let index = 0; index < referenceImageUrlsRaw.length; index++) {
        const url = String(referenceImageUrlsRaw[index] || '').trim();
        if (!url) continue;
        const name = normalizeKey(referenceNamesRaw[index]) || `图${index + 1}`;
        references.push({ name, url });
      }
    }
    const dedupRefs: Array<{ name: string; url: string }> = [];
    const seenRefName = new Set<string>();
    for (const item of references) {
      const key = `${normalizeKey(item.name)}|${item.url}`;
      if (seenRefName.has(key)) continue;
      seenRefName.add(key);
      dedupRefs.push(item);
    }
    const orderedRefNames = dedupRefs.map(item => normalizeKey(item.name)).filter(Boolean);
    const orderedRefUrls = dedupRefs
      .map(item => toRequestAbsoluteUrl(String(item.url || '').trim()))
      .filter(Boolean);
    const promptForSubmit = mode === 'text-to-image'
      ? rewriteAtReferencesForTextToImagePrompt(prompt, orderedRefNames)
      : prompt;
    const logType = mode === 'chat' ? '对话改图' : (mode === 'text-to-image' ? '文本生图' : '视频生成');
    if (mode === 'video') {
      try {
        const videoCfg = (await getVideoGenConfigByUsage(STORYBOARD_VIDEO_GEN_USAGE)) || getDefaultVideoGenConfig(STORYBOARD_VIDEO_GEN_USAGE);
        resolvedVideoSeed = Number.isFinite(Number(videoCfg.seed)) ? Math.trunc(Number(videoCfg.seed)) : -1;
      } catch {
        resolvedVideoSeed = -1;
      }
    }
    const videoRequestPayload = mode === 'video'
      ? {
        prompt: promptForSubmit,
        reference_image_url: orderedRefUrls[0] || '',
        aspect_ratio: videoAspectRatio,
        frames: videoFrames,
        seed: resolvedVideoSeed
      }
      : null;

    let cfg: ImageGenConfig | null = null;
    try {
      cfg = (await getImageGenConfigByUsage(STORYBOARD_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    } catch {
      cfg = getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    }
    const watermark = {
      add_logo: cfg.watermark.add_logo,
      position: cfg.watermark.position,
      language: cfg.watermark.language,
      opacity: cfg.watermark.opacity,
      logo_text_content: cfg.watermark.text
    };

    const userPayload = {
      mode,
      prompt,
      width: size.width,
      height: size.height,
      reference_image_url: mode === 'chat' ? (orderedRefUrls[0] || '') : null,
      reference_image_urls: mode === 'text-to-image' ? orderedRefUrls : [],
      video_request: videoRequestPayload
    };
    await insertStoryboardImageWindowMessage({
      projectId,
      versionId,
      shotId,
      role: 'user',
      messageType: 'user_text',
      mode,
      content: prompt,
      payload: userPayload
    });

    const statusContent = '正在生成...';
    await insertStoryboardImageWindowMessage({
      projectId,
      versionId,
      shotId,
      role: 'ai',
      messageType: 'status',
      mode,
      content: statusContent,
      payload: { status: 'submitting' }
    });

    void appendStoryboardImageWindowLog({
      type: logType,
      stage: 'request',
      run_id: runId,
      project_id: projectId,
      version_id: versionId,
      shot_id: shotId,
      request: {
        mode,
        prompt_original: prompt,
        prompt_submit: promptForSubmit,
        reference_image_url: mode === 'chat' ? (orderedRefUrls[0] || '') : null,
        reference_image_urls: mode === 'text-to-image' ? orderedRefUrls : [],
        width: size.width,
        height: size.height,
        video: videoRequestPayload
      },
      request_content: mode === 'video'
        ? videoRequestPayload
        : { prompt: promptForSubmit, reference_image_urls: orderedRefUrls }
    }).catch(() => {});

    if (mode === 'video') {
      let taskId = '';
      let videoUrl = '';
      await jimengGenerateSingleVideo({
        prompt: promptForSubmit,
        reference_image_url: orderedRefUrls[0] || '',
        aspect_ratio: videoAspectRatio,
        frames: videoFrames,
        seed: resolvedVideoSeed,
        req_key: 'jimeng_ti2v_v30_pro',
        onEvent: evt => {
          if (evt.status === 'generating') taskId = String(evt.task_id || '');
          if (evt.status === 'done') {
            taskId = String(evt.task_id || '');
            videoUrl = String(evt.video_url || '');
          }
        }
      });
      if (!videoUrl) throw new Error('Video generation failed');
      const localVideoUrl = await saveRemoteStoryboardVideoToLocal({
        projectId,
        versionId,
        shotId,
        remoteUrl: videoUrl,
        taskId
      });

      await insertStoryboardImageWindowMessage({
        projectId,
        versionId,
        shotId,
        role: 'ai',
        messageType: 'result',
        mode,
        content: '生成完成',
        payload: {
          status: 'done',
          media_type: 'video',
          media_url: localVideoUrl,
          video_url: localVideoUrl,
          remote_video_url: videoUrl,
          task_id: taskId,
          prompt_original: prompt,
          prompt_submit: promptForSubmit,
          reference_image_url: orderedRefUrls[0] || '',
          aspect_ratio: videoAspectRatio,
          frames: videoFrames,
          seed: resolvedVideoSeed
        }
      });
      void appendStoryboardImageWindowLog({
        type: logType,
        stage: 'response',
        run_id: runId,
        project_id: projectId,
        version_id: versionId,
        shot_id: shotId,
        request: {
          mode,
          prompt_original: prompt,
          prompt_submit: promptForSubmit,
          reference_image_url: orderedRefUrls[0] || '',
          reference_image_urls: [],
          width: size.width,
          height: size.height,
          video: videoRequestPayload
        },
        request_content: videoRequestPayload,
        response: { status: 'done', task_id: taskId, video_url: localVideoUrl, remote_video_url: videoUrl },
        response_content: { task_id: taskId, video_url: localVideoUrl, remote_video_url: videoUrl }
      }).catch(() => {});
      return res.json({
        projectId,
        versionId,
        shot_id: shotId,
        mode,
        prompt_original: prompt,
        prompt_submit: promptForSubmit,
        reference_image_url: orderedRefUrls[0] || '',
        video_url: localVideoUrl,
        media_url: localVideoUrl,
        remote_video_url: videoUrl,
        media_type: 'video',
        task_id: taskId
      });
    }

    let taskId = '';
    let imageUrl = '';
    await jimengGenerateSingleImage({
      prompt: promptForSubmit,
      width: size.width,
      height: size.height,
      scale: cfg.scale,
      watermark,
      image_urls: orderedRefUrls,
      onEvent: evt => {
        if (evt.status === 'generating') taskId = String(evt.task_id || '');
        if (evt.status === 'done') {
          taskId = String(evt.task_id || '');
          imageUrl = String(evt.image_url || '');
        }
      }
    });
    if (!imageUrl) throw new Error('Image generation failed');

    await insertStoryboardImageWindowMessage({
      projectId,
      versionId,
      shotId,
      role: 'ai',
      messageType: 'result',
      mode,
      content: '生成完成',
      payload: {
        status: 'done',
        image_url: imageUrl,
        task_id: taskId,
        prompt_original: prompt,
        prompt_submit: promptForSubmit,
        prompt_rewritten: mode === 'text-to-image' ? promptForSubmit : '',
        reference_image_url: mode === 'chat' ? (orderedRefUrls[0] || '') : null,
        reference_image_urls: mode === 'text-to-image' ? orderedRefUrls : [],
        width: size.width,
        height: size.height
      }
    });

    void appendStoryboardImageWindowLog({
      type: logType,
      stage: 'response',
      run_id: runId,
      project_id: projectId,
      version_id: versionId,
      shot_id: shotId,
      request: {
        mode,
        prompt_original: prompt,
        prompt_submit: promptForSubmit,
        reference_image_url: mode === 'chat' ? (orderedRefUrls[0] || '') : null,
        reference_image_urls: mode === 'text-to-image' ? orderedRefUrls : [],
        width: size.width,
        height: size.height,
        video: videoRequestPayload
      },
      request_content: { prompt: promptForSubmit, reference_image_urls: orderedRefUrls },
      response: {
        status: 'done',
        task_id: taskId,
        image_url: imageUrl
      },
      response_content: { task_id: taskId, image_url: imageUrl }
    }).catch(() => {});

    res.json({
      projectId,
      versionId,
      shot_id: shotId,
      mode,
      prompt_original: prompt,
      prompt_submit: promptForSubmit,
      prompt_rewritten: mode === 'text-to-image' ? promptForSubmit : '',
      reference_image_url: mode === 'chat' ? (orderedRefUrls[0] || '') : null,
      reference_image_urls: mode === 'text-to-image' ? orderedRefUrls : [],
      image_url: imageUrl,
      task_id: taskId
    });
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || 'generate_failed') || 'generate_failed';
    void appendStoryboardImageWindowLog({
      type: mode === 'chat' ? '对话改图' : (mode === 'text-to-image' ? '文本生图' : '视频生成'),
      stage: 'error',
      run_id: runId,
      project_id: projectId,
      version_id: versionId,
      shot_id: shotId,
      request: {
        mode,
        prompt_original: prompt,
        reference_image_url: singleReferenceUrl || null,
        reference_image_urls: referenceImageUrlsRaw,
        width: size.width,
        height: size.height,
        video: mode === 'video'
          ? {
            prompt,
            reference_image_url: singleReferenceUrl || '',
            aspect_ratio: videoAspectRatio,
            frames: videoFrames || 0,
            seed: resolvedVideoSeed
          }
          : null
      },
      request_content: mode === 'video'
        ? {
          prompt,
          reference_image_url: singleReferenceUrl || '',
          aspect_ratio: videoAspectRatio,
          frames: videoFrames || 0,
          seed: resolvedVideoSeed
        }
        : { prompt, reference_image_urls: referenceImageUrlsRaw },
      response: { status: 'failed', error: message },
      response_content: { error: message }
    }).catch(() => {});
    await insertStoryboardImageWindowMessage({
      projectId,
      versionId,
      shotId,
      role: 'ai',
      messageType: 'result',
      mode,
      content: `生成失败：${message}`,
      payload: { status: 'failed', error: message }
    }).catch(() => {});
    console.error('Generate storyboard image window error:', error);
    res.status(500).json({ error: message || '生成失败' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/shots/:shotId/image-window/apply-material', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const shotId = Math.trunc(Number(req.params.shotId || 0));
  const materialUrlInput = String(req.body?.material_url || req.body?.url || '').trim();
  const materialTypeInput = String(req.body?.material_type || '').trim().toLowerCase();
  if (!projectId || !versionId || !Number.isFinite(shotId) || shotId <= 0) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  if (!materialUrlInput) return res.status(400).json({ error: 'Missing material_url' });
  if (materialTypeInput && materialTypeInput !== 'image' && materialTypeInput !== 'video') return res.status(400).json({ error: 'Invalid material_type' });
  try {
    const toRequestAbsoluteUrl = (rawUrl: string) => {
      const value = String(rawUrl || '').trim();
      if (!value) return '';
      if (/^https?:\/\//i.test(value)) return value;
      const host = String(req.get('host') || '').trim();
      if (!host) return value;
      if (value.startsWith('/')) return `${req.protocol}://${host}${value}`;
      return `${req.protocol}://${host}/${value}`;
    };
    const toComparableUrlKey = (rawUrl: string) => {
      const value = String(rawUrl || '').trim();
      if (!value) return '';
      try {
        const u = new URL(value, 'http://localhost');
        return `${u.pathname}${u.search}`;
      } catch {
        return value;
      }
    };
    const isSameMaterialUrl = (a: string, b: string) => {
      if (!a || !b) return false;
      if (a === b) return true;
      return toComparableUrlKey(a) === toComparableUrlKey(b);
    };
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    const shotIndex = shotId - 1;
    if (shotIndex < 0 || shotIndex >= shotList.length) return res.status(404).json({ error: 'Shot not found' });

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles || typeof state.roles !== 'object') state.roles = {};
    if (!state.scenes || typeof state.scenes !== 'object') state.scenes = {};
    if (!state.shots || typeof state.shots !== 'object') state.shots = {};

    const historyRows = await listStoryboardImageWindowMessages({
      projectId,
      versionId,
      shotId,
      limit: 5000
    });
    const inputAbsoluteUrl = toRequestAbsoluteUrl(materialUrlInput);
    const matched = (() => {
      for (let idx = historyRows.length - 1; idx >= 0; idx--) {
        const row = historyRows[idx];
        const payload = parseImageWindowPayload(row?.payload_json);
        const picked = pickImageWindowMessageMaterial(payload);
        if (!picked) continue;
        const pickedAbsoluteUrl = toRequestAbsoluteUrl(picked.url);
        if (isSameMaterialUrl(picked.url, materialUrlInput) || isSameMaterialUrl(pickedAbsoluteUrl, inputAbsoluteUrl)) {
          return { payload, pickedUrl: picked.url, pickedType: picked.type };
        }
      }
      return null as null | { payload: any; pickedUrl: string; pickedType: 'image' | 'video' };
    })();
    const shotNoRaw = normalizeKey((shotList[shotIndex] as any)?.分镜序号) || `SHOT-${shotId}`;
    const shotNo = shotNoRaw.length > 64 ? shotNoRaw.slice(0, 64) : shotNoRaw;
    const stateItem = state.shots[String(shotIndex)] && typeof state.shots[String(shotIndex)] === 'object' ? state.shots[String(shotIndex)] : {};
    const findInitialMedia = async () => {
      const itemName = `分镜#${shotNo}`;
      const [rows] = await pool.query(
        `SELECT id, scope, item_name, prompt, image_url, remote_url, local_url, generated_at, remote_expires_at, created_at
         FROM project_media
         WHERE project_id = ? AND scope = 'scene' AND item_name = ?
         ORDER BY COALESCE(generated_at, created_at) ASC
         LIMIT 1`,
        [projectId, itemName]
      );
      const row = (rows as any[])[0];
      if (!row) return null;
      const resolved = await resolveMediaUrlByStrategy(row as ProjectMediaRow);
      return { row, resolvedUrl: resolved };
    };
    const ensureInitial = async () => {
      const hasInitial = !!String(stateItem?.initial_resolved_url || stateItem?.initial_image_url || '').trim();
      if (hasInitial) return;
      const initial = await findInitialMedia();
      if (!initial?.resolvedUrl) return;
      state.shots[String(shotIndex)] = {
        ...(stateItem && typeof stateItem === 'object' ? stateItem : {}),
        initial_media_id: String(initial.row.id || ''),
        initial_image_url: String(initial.resolvedUrl || '').trim(),
        initial_resolved_url: String(initial.resolvedUrl || '').trim(),
        shot_no: shotNo
      };
    };
    await ensureInitial();
    const updatedStateItem = state.shots[String(shotIndex)] && typeof state.shots[String(shotIndex)] === 'object'
      ? state.shots[String(shotIndex)]
      : stateItem;
    const fallbackCandidates = [
      String(updatedStateItem?.initial_resolved_url || ''),
      String(updatedStateItem?.initial_image_url || ''),
      String(updatedStateItem?.selected_resolved_url || ''),
      String(updatedStateItem?.selected_image_url || ''),
      String((shotList[shotIndex] as any)?.resolved_url || ''),
      String((shotList[shotIndex] as any)?.image_url || ''),
      String((shotList[shotIndex] as any)?.remote_url || '')
    ]
      .map(x => String(x || '').trim())
      .filter(Boolean);
    const canApplyFromFallback = !matched && fallbackCandidates.some(url => isSameMaterialUrl(url, materialUrlInput) || isSameMaterialUrl(toRequestAbsoluteUrl(url), inputAbsoluteUrl));
    if (!matched && !canApplyFromFallback) return res.status(400).json({ error: 'Material not found in current shot history' });
    const appliedType = (materialTypeInput || matched?.pickedType || 'image') as 'image' | 'video';
    const appliedUrl = toRequestAbsoluteUrl(matched?.pickedUrl || materialUrlInput);
    const resolveAppliedMediaId = async () => {
      try {
        const itemName = `分镜#${shotNo}`;
        const [rows] = await pool.query(
          `SELECT id, image_url, remote_url, local_url
           FROM project_media
           WHERE project_id = ? AND scope = 'scene' AND item_name = ?
           ORDER BY COALESCE(generated_at, created_at) DESC
           LIMIT 500`,
          [projectId, itemName]
        );
        const list = Array.isArray(rows) ? rows : [];
        for (const row of list as any[]) {
          const candidates = [
            String(row?.local_url || ''),
            String(row?.remote_url || ''),
            String(row?.image_url || '')
          ].map(x => String(x || '').trim()).filter(Boolean);
          if (candidates.some(url => isSameMaterialUrl(url, appliedUrl) || isSameMaterialUrl(toRequestAbsoluteUrl(url), appliedUrl))) {
            const id = String(row?.id || '').trim();
            if (id) return id;
          }
        }
      } catch {
      }
      return '';
    };
    const appliedMediaId = await resolveAppliedMediaId();

    state.shots[String(shotIndex)] = {
      ...(state.shots[String(shotIndex)] && typeof state.shots[String(shotIndex)] === 'object' ? state.shots[String(shotIndex)] : {}),
      selected_media_id: appliedMediaId,
      selected_image_url: appliedUrl,
      selected_resolved_url: appliedUrl,
      selected_media_type: appliedType,
      shot_no: shotNo
    };
    const shot = shotList[shotIndex];
    if (shot && typeof shot === 'object') {
      (shot as any).image_url = appliedUrl;
      (shot as any).resolved_url = appliedUrl;
      (shot as any).media_type = appliedType;
      const existingPrompt = String((shot as any)?.prompt || (shot as any)?.画面提示词 || '').trim();
      const shouldRestoreStoryboardPrompt = !!existingPrompt && existingPrompt.includes('@');
      if (shouldRestoreStoryboardPrompt) {
        const originalPrompt = normalizeKey((shot as any)?.画面描述);
        const roleScene = Array.isArray((shot as any)?.角色场景)
          ? (shot as any).角色场景.map((x: any) => normalizeKey(x)).filter((x: string) => !!x)
          : [];
        const restored = rewriteStoryboardPromptWithImageMarks(originalPrompt, roleScene);
        if (restored) {
          (shot as any).prompt = restored;
          (shot as any).画面提示词 = restored;
        }
      }
    }

    await pool.query(
      'UPDATE project_versions SET planning_doc_json = ?, selected_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? LIMIT 1',
      [JSON.stringify(doc), JSON.stringify(state), versionId, projectId]
    );
    res.json({
      projectId,
      versionId,
      shot_id: shotId,
      shot_index: shotIndex,
      material_url: appliedUrl,
      material_type: appliedType
    });
  } catch (error) {
    console.error('Apply storyboard image window material error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.delete('/api/projects/:projectId', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  if (!projectId) return res.status(400).json({ error: 'Invalid projectId' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const project = await getProjectRow(projectId, userId);
    if (!project) return res.status(404).json({ error: 'Not found' });
    const abort = projectAbortControllers.get(projectId);
    if (abort) abort.abort();

    await pool.query('DELETE FROM project_chat_messages WHERE project_id = ?', [projectId]);
    await pool.query('DELETE FROM storyboard_image_window_messages WHERE project_id = ?', [projectId]);
    await pool.query('DELETE FROM project_media WHERE project_id = ?', [projectId]);
    await pool.query('DELETE FROM project_versions WHERE project_id = ?', [projectId]);
    await pool.query('DELETE FROM projects WHERE id = ? AND user_id = ? LIMIT 1', [projectId, userId]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete project error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/media/select', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const scope = String(req.body?.scope || '').trim();
  const itemName = String(req.body?.itemName || '').trim();
  const mediaId = String(req.body?.mediaId || '').trim();
  if (!projectId || !versionId || !itemName || !mediaId) return res.status(400).json({ error: 'Invalid params' });
  if (scope !== 'role' && scope !== 'scene') return res.status(400).json({ error: 'Invalid scope' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const [mediaRows] = await pool.query(
      `SELECT id, scope, item_name, prompt, image_url, remote_url, local_url, generated_at, remote_expires_at, created_at
       FROM project_media
       WHERE id = ? AND project_id = ? LIMIT 1`,
      [mediaId, projectId]
    );
    const media = (mediaRows as any[])[0];
    if (!media) return res.status(404).json({ error: 'Media not found' });
    if (String(media.scope) !== scope || String(media.item_name) !== itemName) return res.status(400).json({ error: 'Media mismatch' });
    const resolvedUrl = await resolveMediaUrlByStrategy(media as ProjectMediaRow);

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const list = scope === 'role' ? (Array.isArray(plan?.角色列表) ? plan.角色列表 : []) : (Array.isArray(plan?.场景列表) ? plan.场景列表 : []);
    for (const it of list) {
      if (scope === 'role' && normalizeKey(it?.角色名称) === itemName) it.角色提示词 = String(media.prompt || '');
      if (scope === 'scene' && normalizeKey(it?.场景名称) === itemName) it.场景提示词 = String(media.prompt || '');
    }

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles) state.roles = {};
    if (!state.scenes) state.scenes = {};
    if (!state.shots) state.shots = {};
    const bucket = scope === 'scene' ? state.scenes : state.roles;
    bucket[itemName] = {
      selected_media_id: String(media.id),
      selected_prompt: String(media.prompt || ''),
      selected_image_url: resolvedUrl || String(media.local_url || media.remote_url || media.image_url || ''),
      selected_resolved_url: resolvedUrl || String(media.local_url || media.remote_url || media.image_url || '')
    };

    const nextNo = await getNextVersionNo(projectId);
    const newVersionId = randomUUID();
    await pool.query(
      'INSERT INTO project_versions (id, project_id, version_no, status, change_type, base_version_id, planning_doc_json, selected_state_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [newVersionId, projectId, nextNo, 'completed', 'media_select', versionId, JSON.stringify(doc), JSON.stringify(state)]
    );
    await pool.query(
      'UPDATE projects SET current_version_id = ?, current_version_no = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? LIMIT 1',
      [newVersionId, nextNo, projectId, userId]
    );
    res.json({ projectId, versionId: newVersionId, versionNo: nextNo });
  } catch (error) {
    console.error('Select media error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/media/regenerate', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const scope = String(req.body?.scope || '').trim();
  const itemName = String(req.body?.itemName || '').trim();
  const prompt = String(req.body?.prompt || '').trim();
  if (!projectId || !versionId || !itemName || !prompt) return res.status(400).json({ error: 'Invalid params' });
  if (scope !== 'role' && scope !== 'scene') return res.status(400).json({ error: 'Invalid scope' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    let cfg: ImageGenConfig | null = null;
    try {
      cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    } catch {
      cfg = getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    }
    const watermark = {
      add_logo: cfg.watermark.add_logo,
      position: cfg.watermark.position,
      language: cfg.watermark.language,
      opacity: cfg.watermark.opacity,
      logo_text_content: cfg.watermark.text
    };

    let lastTaskId = '';
    let lastImageUrl = '';
    await jimengGenerateSingleImage({
      prompt,
      width: cfg.width,
      height: cfg.height,
      scale: cfg.scale,
      watermark,
      onEvent: evt => {
        if (evt.status === 'generating') lastTaskId = String(evt.task_id || '');
        if (evt.status === 'done') {
          lastTaskId = String(evt.task_id || '');
          lastImageUrl = String(evt.image_url || '');
        }
      }
    });
    if (!lastImageUrl) return res.status(502).json({ error: 'Image generation failed' });

    const mediaId = await insertProjectMedia({ projectId, scope, itemName, prompt, imageUrl: lastImageUrl, sourceVersionId: versionId });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const list = scope === 'role' ? (Array.isArray(plan?.角色列表) ? plan.角色列表 : []) : (Array.isArray(plan?.场景列表) ? plan.场景列表 : []);
    for (const it of list) {
      if (scope === 'role' && normalizeKey(it?.角色名称) === itemName) it.角色提示词 = prompt;
      if (scope === 'scene' && normalizeKey(it?.场景名称) === itemName) it.场景提示词 = prompt;
    }

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles) state.roles = {};
    if (!state.scenes) state.scenes = {};
    if (!state.shots) state.shots = {};
    const bucket = scope === 'scene' ? state.scenes : state.roles;
    bucket[itemName] = {
      selected_media_id: mediaId,
      selected_prompt: prompt,
      selected_image_url: lastImageUrl,
      selected_resolved_url: lastImageUrl,
      task_id: lastTaskId || null
    };

    const nextNo = await getNextVersionNo(projectId);
    const newVersionId = randomUUID();
    await pool.query(
      'INSERT INTO project_versions (id, project_id, version_no, status, change_type, base_version_id, planning_doc_json, selected_state_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [newVersionId, projectId, nextNo, 'completed', 'media_regenerate', versionId, JSON.stringify(doc), JSON.stringify(state)]
    );
    await pool.query(
      'UPDATE projects SET current_version_id = ?, current_version_no = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? LIMIT 1',
      [newVersionId, nextNo, projectId, userId]
    );
    res.json({ projectId, versionId: newVersionId, versionNo: nextNo, mediaId, imageUrl: lastImageUrl, resolved_url: lastImageUrl });
  } catch (error) {
    console.error('Regenerate media error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/preprocess', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  if (!projectId || !versionId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  const runId = randomUUID();
  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    if (shotList.length < 1) return res.status(400).json({ error: 'Missing storyboard shots' });

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles || typeof state.roles !== 'object') state.roles = {};
    if (!state.scenes || typeof state.scenes !== 'object') state.scenes = {};
    if (!state.shots || typeof state.shots !== 'object') state.shots = {};

    const { roleUrlMap, sceneUrlMap } = await buildStoryboardReferenceMaps(projectId, state);
    const shotPreprocess = preprocessStoryboardShots({ shotList, state, roleUrlMap, sceneUrlMap });
    await pool.query(
      'UPDATE project_versions SET planning_doc_json = ?, selected_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? LIMIT 1',
      [JSON.stringify(doc), JSON.stringify(state), versionId, projectId]
    );
    res.json({
      projectId,
      versionId,
      run_id: runId,
      shot_preprocess: shotPreprocess
    });
  } catch (error) {
    console.error('Preprocess storyboard images error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/projects/:projectId/versions/:versionId/storyboard/generate', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  if (!projectId || !versionId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  if (typeof req.body?.ratio !== 'undefined') return res.status(400).json({ error: 'ratio is not supported, use width/height' });

  const size = getStoryboardSizeFromRequestBody(req.body);
  if (!size) return res.status(400).json({ error: 'Invalid width/height' });

  const runId = randomUUID();
  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });

    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const doc = parsedDoc.value as any;
    const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
    const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : [];
    if (shotList.length < 1) return res.status(400).json({ error: 'Missing storyboard shots' });

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles || typeof state.roles !== 'object') state.roles = {};
    if (!state.scenes || typeof state.scenes !== 'object') state.scenes = {};
    if (!state.shots || typeof state.shots !== 'object') state.shots = {};

    const { roleUrlMap, sceneUrlMap } = await buildStoryboardReferenceMaps(projectId, state);
    preprocessStoryboardShots({ shotList, state, roleUrlMap, sceneUrlMap });

    let cfg: ImageGenConfig | null = null;
    try {
      cfg = (await getImageGenConfigByUsage(STORYBOARD_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    } catch {
      cfg = getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    }
    const watermark = {
      add_logo: cfg.watermark.add_logo,
      position: cfg.watermark.position,
      language: cfg.watermark.language,
      opacity: cfg.watermark.opacity,
      logo_text_content: cfg.watermark.text
    };

    const shotResults: any[] = [];
    for (let index = 0; index < shotList.length; index++) {
      const shot = shotList[index] || {};
      const shotNoRaw = normalizeKey((shot as any)?.分镜序号) || `SHOT-${index + 1}`;
      const shotNo = shotNoRaw.length > 64 ? shotNoRaw.slice(0, 64) : shotNoRaw;
      const roleScene = Array.isArray((shot as any)?.角色场景) ? (shot as any).角色场景.map((x: any) => normalizeKey(x)).filter((x: string) => !!x) : [];
      const imageUrls = Array.isArray((shot as any)?.image_urls) ? (shot as any).image_urls.map((x: any) => String(x || '').trim()).filter((x: string) => !!x) : [];
      const rewrittenPrompt = normalizeKey((shot as any)?.prompt || (shot as any)?.画面提示词);
      const referenceNames = roleScene.filter((name: string) => imageUrls.some((url: string) => url === (roleUrlMap.get(name) || sceneUrlMap.get(name) || '')));
      if (!rewrittenPrompt) {
        shotResults.push({ shot_index: index, shot_no: shotNo, status: 'failed', error: '缺少画面描述' });
        await appendStoryboardImageGenLog({
          run_id: runId,
          project_id: projectId,
          version_id: versionId,
          shot_index: index,
          shot_no: shotNo,
          status: 'failed',
          reason: 'missing_prompt'
        });
        continue;
      }
      if (imageUrls.length < 1) {
        shotResults.push({ shot_index: index, shot_no: shotNo, status: 'failed', error: '缺少可用参考图' });
        await appendStoryboardImageGenLog({
          run_id: runId,
          project_id: projectId,
          version_id: versionId,
          shot_index: index,
          shot_no: shotNo,
          status: 'failed',
          reason: 'missing_reference_images',
          role_scene_count: roleScene.length,
          image_urls: imageUrls
        });
        continue;
      }
      try {
        let lastTaskId = '';
        let lastImageUrl = '';
        await appendStoryboardImageGenLog({
          run_id: runId,
          project_id: projectId,
          version_id: versionId,
          shot_index: index,
          shot_no: shotNo,
          status: 'submitting',
          width: size.width,
          height: size.height,
          image_url_count: imageUrls.length,
          image_urls: imageUrls,
          references: referenceNames.map((name: string, idx: number) => ({ name, image_no: idx + 1 })),
          prompt: rewrittenPrompt
        });
        await jimengGenerateSingleImage({
          prompt: rewrittenPrompt,
          width: size.width,
          height: size.height,
          scale: cfg.scale,
          req_key: 'jimeng_t2i_v40',
          watermark,
          image_urls: imageUrls,
          enable_logging: false,
          onEvent: evt => {
            if (evt.status === 'generating') {
              lastTaskId = String(evt.task_id || '');
              void appendStoryboardImageGenLog({
                run_id: runId,
                project_id: projectId,
                version_id: versionId,
                shot_index: index,
                shot_no: shotNo,
                status: 'generating',
                task_id: lastTaskId || undefined
              }).catch(() => {});
            }
            if (evt.status === 'done') {
              lastTaskId = String(evt.task_id || '');
              lastImageUrl = String(evt.image_url || '');
              void appendStoryboardImageGenLog({
                run_id: runId,
                project_id: projectId,
                version_id: versionId,
                shot_index: index,
                shot_no: shotNo,
                status: 'done',
                task_id: lastTaskId || undefined,
                image_url: lastImageUrl || undefined
              }).catch(() => {});
            }
          }
        });
        if (!lastImageUrl) throw new Error('Image generation failed');
        const itemName = `分镜#${shotNo}`;
        const mediaId = await insertProjectMedia({ projectId, scope: 'scene', itemName, prompt: rewrittenPrompt, imageUrl: lastImageUrl, sourceVersionId: versionId });
        state.shots[String(index)] = {
          selected_media_id: mediaId,
          selected_prompt: rewrittenPrompt,
          selected_image_url: lastImageUrl,
          selected_resolved_url: lastImageUrl,
          task_id: lastTaskId || null,
          shot_no: shotNo
        };
        shotResults.push({
          shot_index: index,
          shot_no: shotNo,
          status: 'done',
          task_id: lastTaskId || undefined,
          image_url: lastImageUrl,
          resolved_url: lastImageUrl,
          media_id: mediaId,
          image_urls: imageUrls,
          prompt: rewrittenPrompt
        });
      } catch (e: any) {
        const msg = String(e?.message || e || '生成失败');
        shotResults.push({ shot_index: index, shot_no: shotNo, status: 'failed', error: msg });
        await appendStoryboardImageGenLog({
          run_id: runId,
          project_id: projectId,
          version_id: versionId,
          shot_index: index,
          shot_no: shotNo,
          status: 'failed',
          error: msg
        });
      }
    }
    let shotAudios: StoryboardAudioResult[] = [];
    try {
      shotAudios = await generateStoryboardShotAudios({
        projectId,
        versionId,
        runId,
        shotList,
        plan,
        concurrency: STORYBOARD_TTS_CONCURRENCY
      });
    } catch (error: any) {
      const message = String(error?.message || error || 'tts_failed');
      if (message.startsWith('Missing DOUBAO_TTS_')) {
        return res.status(500).json({ error: message });
      }
      throw error;
    }

    const audioByIndex = new Map<number, StoryboardAudioResult>();
    for (const item of shotAudios) {
      const shotIndex = Number(item?.shot_index);
      if (!Number.isFinite(shotIndex) || shotIndex < 0) continue;
      audioByIndex.set(shotIndex, item);
      if (item.status !== 'done' || !item.audio_url) {
        const prev = state.shots[String(shotIndex)] && typeof state.shots[String(shotIndex)] === 'object'
          ? state.shots[String(shotIndex)]
          : {};
        state.shots[String(shotIndex)] = {
          ...prev,
          selected_audio_url: null,
          selected_audio_error: item.error || 'tts_failed',
          selected_voice_name: item.voice_name || null,
          selected_voice_role: item.role_name || null,
          shot_no: item.shot_no
        };
        const shot = shotList[shotIndex];
        if (shot && typeof shot === 'object') {
          (shot as any).audio_error = item.error || 'tts_failed';
        }
        continue;
      }
      const shot = shotList[shotIndex];
      if (shot && typeof shot === 'object') {
        (shot as any).audio_url = item.audio_url;
        (shot as any).audio_error = '';
        if (Array.isArray(item.subtitle_timeline) && item.subtitle_timeline.length > 0) {
          (shot as any).subtitle_timeline = item.subtitle_timeline;
        }
      }
      const prev = state.shots[String(shotIndex)] && typeof state.shots[String(shotIndex)] === 'object'
        ? state.shots[String(shotIndex)]
        : {};
      state.shots[String(shotIndex)] = {
        ...prev,
        selected_audio_url: item.audio_url,
        selected_audio_error: null,
        selected_voice_name: item.voice_name || null,
        selected_voice_role: item.role_name || null,
        ...(Array.isArray(item.subtitle_timeline) && item.subtitle_timeline.length > 0 ? { selected_subtitle_timeline: item.subtitle_timeline } : {}),
        shot_no: item.shot_no
      };
    }

    const shotResultsWithAudio = shotResults.map(item => {
      const shotIndex = Number(item?.shot_index);
      if (!Number.isFinite(shotIndex) || shotIndex < 0) return item;
      const audio = audioByIndex.get(shotIndex);
      if (!audio) return item;
      return {
        ...item,
        audio_url: audio.audio_url || undefined,
        audio_status: audio.status,
        audio_error: audio.error || undefined
      };
    });

    await pool.query(
      'UPDATE project_versions SET planning_doc_json = ?, selected_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? LIMIT 1',
      [JSON.stringify(doc), JSON.stringify(state), versionId, projectId]
    );

    res.json({
      projectId,
      versionId,
      versionNo: Number(data.version?.version_no || 0) || null,
      run_id: runId,
      width: size.width,
      height: size.height,
      shot_images: shotResultsWithAudio,
      shot_audios: shotAudios
    });
  } catch (error) {
    console.error('Generate storyboard images error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

const handleStoryboardExportSubmit = async (req: express.Request, res: express.Response) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const exportType = String(req.body?.export_type || '').trim() as StoryboardExportType;
  const exportStartedAt = parseExportStartedAt(req.body?.export_started_at);
  if (!projectId || !versionId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  if (exportType !== 'full_video' && exportType !== 'all_shots') return res.status(400).json({ error: 'Invalid export type' });
  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });
    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    const projectName = parsedDoc.ok
      ? (normalizeKey((parsedDoc.value as any)?.项目名称) || normalizeKey(data.project?.title) || '未命名项目')
      : (normalizeKey(data.project?.title) || '未命名项目');
    const fileName = buildExportFileName(projectName, exportStartedAt, exportType === 'all_shots' ? 'zip' : 'mp4');
    const taskId = randomUUID();
    const now = new Date();
    const taskRecord: StoryboardExportTaskRecord = {
      id: taskId,
      userId,
      projectId,
      versionId,
      exportType,
      status: 'submitting',
      progress: 6,
      message: '导出任务提交中...',
      fileName,
      downloadUrl: '',
      outputFilePath: '',
      startedAt: exportStartedAt,
      createdAt: now,
      updatedAt: now,
      error: ''
    };
    storyboardExportTasks.set(getStoryboardExportTaskKey(taskId), taskRecord);
    if (exportType === 'all_shots') {
      void runAllShotsExportTask({
        taskId,
        userId,
        projectId,
        versionId,
        exportStartedAt
      });
    } else {
      void runFullVideoExportTask({
        taskId,
        userId,
        projectId,
        versionId,
        exportStartedAt
      });
    }
    res.json({
      task_id: taskId,
      status: 'processing',
      progress: 10,
      message: '导出任务已提交',
      file_name: fileName
    });
  } catch (error: any) {
    const message = normalizeKey(error?.message || error || '导出任务提交失败') || '导出任务提交失败';
    res.status(500).json({ error: message });
  }
};

const handleStoryboardExportTaskQuery = async (req: express.Request, res: express.Response) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const taskId = String(req.params.taskId || '').trim();
  if (!projectId || !versionId || !taskId) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });
  const task = storyboardExportTasks.get(getStoryboardExportTaskKey(taskId));
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (task.userId !== userId || task.projectId !== projectId || task.versionId !== versionId) {
    return res.status(404).json({ error: 'Task not found' });
  }
  const responsePayload: any = {
    task_id: task.id,
    status: task.status,
    progress: toExportPercent(task.progress),
    message: task.message,
    file_name: task.fileName,
    export_type: task.exportType,
    created_at: task.createdAt.toISOString(),
    updated_at: task.updatedAt.toISOString()
  };
  if (task.status === 'completed' && task.downloadUrl) {
    responsePayload.download_url = task.downloadUrl;
  }
  if (task.status === 'failed' && task.error) {
    responsePayload.error = task.error;
  }
  res.json(responsePayload);
};

app.post('/api/projects/:projectId/versions/:versionId/storyboard/export', authRequired, handleStoryboardExportSubmit);
app.post('/api/projects/:projectId/versions/:versionId/storyboard/exports', authRequired, handleStoryboardExportSubmit);
app.post('/api/projects/:projectId/versions/:versionId/storyboard/download', authRequired, handleStoryboardExportSubmit);
app.get('/api/projects/:projectId/versions/:versionId/storyboard/export/tasks/:taskId', authRequired, handleStoryboardExportTaskQuery);
app.get('/api/projects/:projectId/versions/:versionId/storyboard/exports/tasks/:taskId', authRequired, handleStoryboardExportTaskQuery);
app.get('/api/projects/:projectId/versions/:versionId/storyboard/download/tasks/:taskId', authRequired, handleStoryboardExportTaskQuery);

app.post('/api/projects/:projectId/versions/:versionId/agent-edit', authRequired, async (req, res) => {
  const user = (req as any).user;
  const userId = Number(user?.id || 0);
  const projectId = String(req.params.projectId || '').trim();
  const versionId = String(req.params.versionId || '').trim();
  const userContent = String(req.body?.userContent || '').trim();
  if (!projectId || !versionId || !userContent) return res.status(400).json({ error: 'Invalid params' });
  if (!Number.isFinite(userId) || userId <= 0) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const data = await getProjectVersionRow(projectId, versionId, userId);
    if (!data) return res.status(404).json({ error: 'Not found' });
    const parsedDoc = data.version?.planning_doc_json ? parseJsonWithFallback(String(data.version.planning_doc_json)) : { ok: false as const, error: 'missing' };
    if (!parsedDoc.ok) return res.status(400).json({ error: 'Missing planning doc in version' });
    const planningDoc = parsedDoc.value;

    await insertProjectChatMessage({ projectId, userId, role: 'user', text: userContent }).catch(() => {});

    if (!ARK_API_KEY) return res.status(500).json({ error: 'Missing ARK_API_KEY in .env' });

    const promptRow = await getPromptByUsage(SCRIPT_PLANNING_USAGE).catch(() => null);
    const instructionsBase = (promptRow?.prompt || '').trim();
    const extraConstraints = [
      '你是“剧本策划”助手。你会收到用户补充内容与当前策划文档（JSON）。',
      '你的任务：根据用户补充内容，对策划文档进行必要的增删改，输出 updatedPlanningDoc。',
      '尽量保留未被用户要求修改的既有信息；如果用户要求与既有信息冲突，以用户要求为准。',
      '必须严格只输出一个 JSON 对象，且符合给定的 JSON Schema；不要输出任何额外文本、解释、Markdown 或代码块。',
      'agentReport.steps 用于汇报你执行的关键步骤：每步包含 stepKey 与 status，可选 details；summary 可选。',
      '当且仅当用户的修改会影响“角色图/场景图”的视觉结果，或用户明确要求重新生成图片时，你才输出 imageActions；否则不要输出 imageActions。',
      'imageActions 每项必须指向一个明确目标：scope=role/scene，itemName=角色名称/场景名称（尽量匹配策划文档里的名称），prompt=用于生图的完整提示词（优先基于你修改后的 角色提示词/场景提示词 生成/补全）。'
    ].join('\n');
    const instructions = [instructionsBase, extraConstraints].filter(Boolean).join('\n');

    const planningDocText = safeJsonStringify(planningDoc);
    const input = ['用户补充内容：', userContent, '', '当前策划文档（JSON）：', planningDocText].join('\n');

    const payload = {
      model: ARK_MODEL_ID,
      input,
      instructions: instructions || undefined,
      stream: false,
      thinking: { type: 'enabled' },
      max_output_tokens: 32768,
      text: {
        format: {
          type: 'json_schema',
          name: 'script_planning_agent_edit',
          schema: SCRIPT_PLANNING_AGENT_EDIT_SCHEMA,
          strict: true
        }
      }
    };

    const upstream = await fetch(ARK_RESPONSES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${ARK_API_KEY}` },
      body: JSON.stringify(payload)
    });
    if (!upstream.ok) return res.status(502).json({ error: 'Upstream request failed' });

    const upstreamJson = await upstream.json().catch(() => null);
    if (!upstreamJson) return res.status(502).json({ error: 'Upstream returned non-JSON' });
    const rawText = extractOutputTextFromArkResponse(upstreamJson);
    const parsed = parseJsonWithFallback(rawText);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
      return res.status(502).json({ error: 'Upstream returned invalid JSON' });
    }
    const value = parsed.value as any;
    if (!value?.updatedPlanningDoc || !value?.agentReport) return res.status(502).json({ error: 'Upstream JSON missing required fields' });
    const updatedPlanningDoc = value.updatedPlanningDoc && typeof value.updatedPlanningDoc === 'object' ? value.updatedPlanningDoc : {};
    ensurePlanningRequirementText(updatedPlanningDoc, getPlanningRequirementText(planningDoc));
    value.updatedPlanningDoc = updatedPlanningDoc;

    const nextNo = await getNextVersionNo(projectId);
    const newVersionId = randomUUID();

    const baseStateParsed = data.version?.selected_state_json ? parseJsonWithFallback(String(data.version.selected_state_json)) : { ok: true as const, value: { roles: {}, scenes: {}, shots: {} } };
    const state = (baseStateParsed.ok ? baseStateParsed.value : { roles: {}, scenes: {}, shots: {} }) as any;
    if (!state.roles) state.roles = {};
    if (!state.scenes) state.scenes = {};
    if (!state.shots) state.shots = {};

    let imageActions = Array.isArray(value?.imageActions) ? value.imageActions : [];
    if (!Array.isArray(imageActions) || imageActions.length === 0) {
      const wantsImage = /(生图|生成图片|重新生成|再生成|换图|换一张|图片|头像|封面|颜色|黑色|白色|红色|蓝色|绿色|黄色|紫色|粉色|灰色|金色|银色|棕色)/.test(userContent);
      if (wantsImage) {
        const newDoc = updatedPlanningDoc;
        const oldDoc = planningDoc;
        const oldPlan: any = (oldDoc as any)?.策划文档 || {};
        const newPlan: any = (newDoc as any)?.策划文档 || {};
        const oldRoles: any[] = Array.isArray(oldPlan.角色列表) ? oldPlan.角色列表 : [];
        const newRoles: any[] = Array.isArray(newPlan.角色列表) ? newPlan.角色列表 : [];
        const oldScenes: any[] = Array.isArray(oldPlan.场景列表) ? oldPlan.场景列表 : [];
        const newScenes: any[] = Array.isArray(newPlan.场景列表) ? newPlan.场景列表 : [];
        imageActions = [];
        for (let i = 0; i < newRoles.length; i++) {
          const name = normalizeKey(newRoles[i]?.角色名称);
          const mentioned = name && userContent.includes(name);
          const changed = normalizeKey(oldRoles[i]?.角色提示词) !== normalizeKey(newRoles[i]?.角色提示词);
          if (mentioned || changed) imageActions.push({ scope: 'role', itemName: name, itemId: i + 1, prompt: String(newRoles[i]?.角色提示词 || '').trim() });
        }
        for (let i = 0; i < newScenes.length; i++) {
          const name = normalizeKey(newScenes[i]?.场景名称);
          const mentioned = name && userContent.includes(name);
          const changed = normalizeKey(oldScenes[i]?.场景提示词) !== normalizeKey(newScenes[i]?.场景提示词);
          if (mentioned || changed) imageActions.push({ scope: 'scene', itemName: name, itemId: i + 1, prompt: String(newScenes[i]?.场景提示词 || '').trim() });
        }
        value.imageActions = imageActions;
      }
    }

    let imageResults: any[] = [];
    if (Array.isArray(imageActions) && imageActions.length > 0) {
      let cfg: ImageGenConfig | null = null;
      try {
        cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
      } catch {
        cfg = getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
      }
      const watermark = {
        add_logo: cfg.watermark.add_logo,
        position: cfg.watermark.position,
        language: cfg.watermark.language,
        opacity: cfg.watermark.opacity,
        logo_text_content: cfg.watermark.text
      };
      for (const a of imageActions) {
        const scope = a?.scope === 'scene' ? 'scene' : 'role';
        const name = String(a?.itemName || '').trim();
        const prompt = String(a?.prompt || '').trim();
        if (!name || !prompt) continue;
        try {
          let lastTaskId = '';
          let lastImageUrl = '';
          await jimengGenerateSingleImage({
            prompt,
            width: cfg.width,
            height: cfg.height,
            scale: cfg.scale,
            watermark,
            onEvent: evt => {
              if (evt.status === 'generating') lastTaskId = String(evt.task_id || '');
              if (evt.status === 'done') {
                lastTaskId = String(evt.task_id || '');
                lastImageUrl = String(evt.image_url || '');
              }
            }
          });
          if (lastImageUrl) {
            const mediaId = await insertProjectMedia({ projectId, scope, itemName: name, prompt, imageUrl: lastImageUrl, sourceVersionId: newVersionId });
            const bucket = scope === 'scene' ? state.scenes : state.roles;
            bucket[name] = { selected_media_id: mediaId, selected_prompt: prompt, selected_image_url: lastImageUrl, selected_resolved_url: lastImageUrl, task_id: lastTaskId || null };
            imageResults.push({
              scope,
              item_id: Number(a?.itemId || 1),
              index: Math.max(0, Number(a?.itemId || 1) - 1),
              name,
              status: 'done',
              task_id: lastTaskId || undefined,
              image_url: lastImageUrl,
              resolved_url: lastImageUrl,
              media_id: mediaId
            });
          }
        } catch (e: any) {
          imageResults.push({ scope, item_id: Number(a?.itemId || 1), index: Math.max(0, Number(a?.itemId || 1) - 1), name, status: 'failed', error: String(e?.message || e || '生成失败') });
        }
      }
      value.imageResults = imageResults;
    }

    await pool.query(
      'INSERT INTO project_versions (id, project_id, version_no, status, change_type, base_version_id, planning_doc_json, selected_state_json, error_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [newVersionId, projectId, nextNo, 'completed', 'agent_edit', versionId, JSON.stringify(updatedPlanningDoc), JSON.stringify(state), null]
    );
    await pool.query(
      'UPDATE projects SET current_version_id = ?, current_version_no = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? LIMIT 1',
      [newVersionId, nextNo, projectId, userId]
    );

    const summaryText = typeof value?.agentReport?.summary === 'string' && String(value.agentReport.summary).trim()
      ? String(value.agentReport.summary).trim()
      : '已根据你的修改建议更新策划文档。';
    await insertProjectChatMessage({ projectId, userId, role: 'ai', text: summaryText, agentReport: value.agentReport }).catch(() => {});

    res.json({ projectId, versionId: newVersionId, versionNo: nextNo, updatedPlanningDoc, agentReport: value.agentReport, imageActions: value.imageActions || [], imageResults: value.imageResults || [] });
  } catch (error) {
    console.error('Project agent edit error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/admin/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!username || username.length > 255 || !password) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, username, password_hash, role FROM users WHERE username = ? LIMIT 1',
      [username]
    );
    const userRow = (rows as any[])[0];
    if (!userRow?.password_hash || String(userRow.role || 'user') !== 'admin') {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const ok = await bcrypt.compare(password, String(userRow.password_hash));
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
    const userId = Number(userRow.id);
    const token = signAccessToken(userId, 'admin');
    res.json({ token, user: { id: userId, username: String(userRow.username), role: 'admin' } });
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.use('/api/admin', (req, res, next) => {
  if (req.path === '/auth/login') return next();
  return adminRequired(req, res, next);
});

/**
 * 用户管理接口 - 获取所有用户
 */
app.get('/api/admin/users', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id, username, role, created_at FROM users ORDER BY created_at DESC');
    res.json(rows);
  } catch (error) {
    console.error('Fetch users error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/admin/audio-speakers', async (req, res) => {
  try {
    const items = await listAudioSpeakersFromDb();
    res.json({ total: items.length, items });
  } catch (error) {
    console.error('Fetch audio speaker configs error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/admin/audio-speakers', async (req, res) => {
  const payload = normalizeAudioSpeakerInput(req.body || {});
  const invalidReason = validateAudioSpeakerPayload(payload);
  if (invalidReason) return res.status(400).json({ error: invalidReason });
  try {
    const [result] = await pool.query(
      [
        'INSERT INTO audio_speaker_configs',
        '(resource_id, voice_type, name, gender, age, language, features, emotions_json, description, trial_url, avatar, sort_order)',
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ].join(' '),
      [
        payload.resource_id,
        payload.voice_type,
        payload.name,
        payload.gender,
        payload.age,
        payload.language,
        payload.features,
        payload.emotions_json,
        payload.description || null,
        payload.trial_url,
        payload.avatar,
        payload.sort_order
      ]
    );
    const id = Number((result as any)?.insertId || 0);
    const [rows] = await pool.query(
      'SELECT id, resource_id, voice_type, name, gender, age, language, features, emotions_json, description, trial_url, avatar, sort_order, created_at, updated_at FROM audio_speaker_configs WHERE id = ? LIMIT 1',
      [id]
    );
    const row = (rows as any[])[0];
    res.status(201).json({ message: 'Audio speaker created', item: mapAudioSpeakerRow(row) });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Duplicate resource_id and voice_type' });
    }
    console.error('Create audio speaker config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.put('/api/admin/audio-speakers/:id', async (req, res) => {
  const id = toSafePositiveInt(req.params?.id, 0, 1, 2147483647);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const payload = normalizeAudioSpeakerInput(req.body || {});
  const invalidReason = validateAudioSpeakerPayload(payload);
  if (invalidReason) return res.status(400).json({ error: invalidReason });
  try {
    const [updateResult] = await pool.query(
      [
        'UPDATE audio_speaker_configs',
        'SET resource_id = ?, voice_type = ?, name = ?, gender = ?, age = ?, language = ?, features = ?, emotions_json = ?, description = ?, trial_url = ?, avatar = ?, sort_order = ?',
        'WHERE id = ? LIMIT 1'
      ].join(' '),
      [
        payload.resource_id,
        payload.voice_type,
        payload.name,
        payload.gender,
        payload.age,
        payload.language,
        payload.features,
        payload.emotions_json,
        payload.description || null,
        payload.trial_url,
        payload.avatar,
        payload.sort_order,
        id
      ]
    );
    if (Number((updateResult as any)?.affectedRows || 0) < 1) return res.status(404).json({ error: 'Not found' });
    const [rows] = await pool.query(
      'SELECT id, resource_id, voice_type, name, gender, age, language, features, emotions_json, description, trial_url, avatar, sort_order, created_at, updated_at FROM audio_speaker_configs WHERE id = ? LIMIT 1',
      [id]
    );
    const row = (rows as any[])[0];
    res.json({ message: 'Audio speaker updated', item: mapAudioSpeakerRow(row) });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Duplicate resource_id and voice_type' });
    }
    console.error('Update audio speaker config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.delete('/api/admin/audio-speakers/:id', async (req, res) => {
  const id = toSafePositiveInt(req.params?.id, 0, 1, 2147483647);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  try {
    const [result] = await pool.query('DELETE FROM audio_speaker_configs WHERE id = ? LIMIT 1', [id]);
    if (Number((result as any)?.affectedRows || 0) < 1) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Audio speaker deleted' });
  } catch (error) {
    console.error('Delete audio speaker config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/admin/audio-speakers/fill-from-listspeakers', async (req, res) => {
  const resourceId = String(req.body?.resource_id || '').trim();
  const voiceType = String(req.body?.voice_type || '').trim();
  if (!resourceId || !voiceType) {
    return res.status(400).json({ error: 'resource_id and voice_type are required' });
  }
  const requestId = randomUUID();
  try {
    const upstream = await listSpeakersFromVolc({
      page: 1,
      limit: 50,
      resourceIds: [resourceId],
      voiceTypes: [voiceType]
    });
    if (!upstream.ok) {
      const code = String(upstream.json?.ResponseMetadata?.Error?.CodeN || '').trim();
      const message = String(upstream.json?.ResponseMetadata?.Error?.Message || '').trim() || 'ListSpeakers request failed';
      await appendAudioSpeakerMappingLog({
        request_id: requestId,
        status: 'failed',
        resource_id: resourceId,
        voice_type: voiceType,
        http_status: upstream.status,
        upstream_error_code: code,
        upstream_error_message: message
      }).catch(() => {});
      return res.status(502).json({ error: message });
    }

    const speakers = Array.isArray(upstream.json?.Result?.Speakers) ? upstream.json.Result.Speakers : [];
    const matched = speakers.find((item: any) => {
      const speakerVoiceType = String(item?.VoiceType || '').trim();
      const speakerResourceId = String(item?.ResourceID || '').trim();
      return speakerVoiceType === voiceType && speakerResourceId === resourceId;
    }) || speakers[0];
    if (!matched) {
      await appendAudioSpeakerMappingLog({
        request_id: requestId,
        status: 'no_result',
        resource_id: resourceId,
        voice_type: voiceType,
        upstream_total: Number(upstream.json?.Result?.Total || 0),
        upstream_count: speakers.length
      }).catch(() => {});
      return res.status(404).json({ error: 'Speaker not found from ListSpeakers' });
    }

    const mapped = mapVolcSpeakerToApiItem(matched);
    const filled = mapApiSpeakerToAudioConfig(mapped);
    const issues: string[] = [];
    if (!mapped.resource_id) issues.push('Missing ResourceID in upstream result');
    if (!mapped.voice_type) issues.push('Missing VoiceType in upstream result');
    if (mapped.resource_id && mapped.resource_id !== resourceId) {
      issues.push(`ResourceID mismatch: expected=${resourceId}, actual=${mapped.resource_id}`);
    }
    if (mapped.voice_type && mapped.voice_type !== voiceType) {
      issues.push(`VoiceType mismatch: expected=${voiceType}, actual=${mapped.voice_type}`);
    }
    if (!filled.name) issues.push('Missing Name after mapping');
    if (!filled.language) issues.push('Missing Language after mapping');
    if (!filled.trial_url) issues.push('Missing TrialURL after mapping');
    await appendAudioSpeakerMappingLog({
      request_id: requestId,
      status: issues.length > 0 ? 'mapped_with_warnings' : 'mapped',
      resource_id: resourceId,
      voice_type: voiceType,
      upstream_total: Number(upstream.json?.Result?.Total || 0),
      upstream_count: speakers.length,
      mapped_fields: filled,
      issues
    }).catch(() => {});
    res.json({ item: filled, mapping_issues: issues, request_id: requestId });
  } catch (error: any) {
    const message = String(error?.message || error || 'fill_failed');
    await appendAudioSpeakerMappingLog({
      request_id: requestId,
      status: 'failed',
      resource_id: resourceId,
      voice_type: voiceType,
      error_message: message
    }).catch(() => {});
    if (message.startsWith('Missing VOLC_SPEAKER_')) {
      return res.status(500).json({ error: message });
    }
    console.error('Fill audio speaker by ListSpeakers error:', { message });
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/styles', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, name, preview_url, sort_order, created_at, updated_at FROM styles ORDER BY sort_order ASC, created_at DESC'
    );
    res.json(rows);
  } catch (error) {
    console.error('Fetch public styles error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/voices/speakers', async (req, res) => {
  try {
    const voiceTypes = parseQueryStringArray(req.query?.voiceTypes);
    const allItems = await listAudioSpeakersFromDb();
    const filtered = voiceTypes.length > 0
      ? allItems.filter(item => voiceTypes.includes(String(item.voice_type || '').trim()))
      : allItems;
    const items = filtered.map(mapAudioSpeakerConfigToApiItem);
    res.json({ page: 1, limit: items.length, total: items.length, items });
  } catch (error) {
    console.error('Fetch voices from admin configs error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * 风格管理接口 - 获取所有风格
 */
app.get('/api/admin/styles', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM styles ORDER BY sort_order ASC, created_at DESC');
    res.json(rows);
  } catch (error) {
    console.error('Fetch styles error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * 风格管理接口 - 新增风格
 */
app.post('/api/admin/styles', async (req, res) => {
  const { name, preview_url, positive_prompt, negative_prompt, sort_order } = req.body;
  try {
    const [result] = await pool.query(
      'INSERT INTO styles (name, preview_url, positive_prompt, negative_prompt, sort_order) VALUES (?, ?, ?, ?, ?)',
      [name, preview_url, positive_prompt, negative_prompt, sort_order || 0]
    );
    res.json({ id: (result as any).insertId, message: 'Style created' });
  } catch (error) {
    console.error('Create style error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * 风格管理接口 - 更新风格
 */
app.put('/api/admin/styles/:id', async (req, res) => {
  const { id } = req.params;
  const { name, preview_url, positive_prompt, negative_prompt, sort_order } = req.body;
  try {
    await pool.query(
      'UPDATE styles SET name = ?, preview_url = ?, positive_prompt = ?, negative_prompt = ?, sort_order = ? WHERE id = ?',
      [name, preview_url, positive_prompt, negative_prompt, sort_order || 0, id]
    );
    res.json({ message: 'Style updated' });
  } catch (error) {
    console.error('Update style error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * 风格管理接口 - 删除风格
 */
app.delete('/api/admin/styles/:id', async (req, res) => {
  const { id } = req.params;
  try {
    await pool.query('DELETE FROM styles WHERE id = ?', [id]);
    res.json({ message: 'Style deleted' });
  } catch (error) {
    console.error('Delete style error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/admin/prompts', async (req, res) => {
  try {
    const prompt = await getPromptByUsage(SCRIPT_PLANNING_USAGE);
    if (!prompt) return res.json([{ usage: SCRIPT_PLANNING_USAGE, prompt: '' }]);
    res.json([{ usage: prompt.usage, prompt: prompt.prompt, updated_at: prompt.updated_at }]);
  } catch (error) {
    console.error('Fetch prompts error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.put('/api/admin/prompts/script-planning', async (req, res) => {
  const { prompt } = req.body || {};
  if (typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Invalid prompt' });
  }
  try {
    await pool.query('UPDATE prompts SET prompt = ? WHERE purpose = ?', [prompt, SCRIPT_PLANNING_USAGE]);
    res.json({ message: 'Prompt updated' });
  } catch (error) {
    console.error('Update prompt error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/admin/image-generation-configs/role', async (req, res) => {
  try {
    const cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    res.json({
      purpose: cfg.purpose,
      width: cfg.width,
      height: cfg.height,
      scale: cfg.scale,
      force_single: cfg.force_single,
      return_url: cfg.return_url,
      watermark_add_logo: cfg.watermark.add_logo,
      watermark_position: cfg.watermark.position,
      watermark_language: cfg.watermark.language,
      watermark_opacity: cfg.watermark.opacity,
      watermark_text: cfg.watermark.text,
      updated_at: cfg.updated_at ?? null
    });
  } catch (error) {
    console.error('Fetch image generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/admin/image-generation-configs/storyboard', async (req, res) => {
  try {
    const cfg = (await getImageGenConfigByUsage(STORYBOARD_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    res.json({
      purpose: cfg.purpose,
      width: cfg.width,
      height: cfg.height,
      scale: cfg.scale,
      force_single: cfg.force_single,
      return_url: cfg.return_url,
      watermark_add_logo: cfg.watermark.add_logo,
      watermark_position: cfg.watermark.position,
      watermark_language: cfg.watermark.language,
      watermark_opacity: cfg.watermark.opacity,
      watermark_text: cfg.watermark.text,
      updated_at: cfg.updated_at ?? null
    });
  } catch (error) {
    console.error('Fetch storyboard image generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/admin/video-generation-configs/storyboard', async (req, res) => {
  try {
    const cfg = (await getVideoGenConfigByUsage(STORYBOARD_VIDEO_GEN_USAGE)) || getDefaultVideoGenConfig(STORYBOARD_VIDEO_GEN_USAGE);
    res.json({
      purpose: cfg.purpose,
      seed: cfg.seed,
      updated_at: cfg.updated_at ?? null
    });
  } catch (error) {
    console.error('Fetch storyboard video generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.put('/api/admin/image-generation-configs/role', async (req, res) => {
  const width = coerceInt(req.body?.width);
  const height = coerceInt(req.body?.height);
  const scale = coerceNumber(req.body?.scale);
  const watermarkAddLogo = coerceBoolean(req.body?.watermark_add_logo);
  const watermarkPosition = coerceInt(req.body?.watermark_position);
  const watermarkLanguage = coerceInt(req.body?.watermark_language);
  const watermarkOpacity = coerceNumber(req.body?.watermark_opacity);
  const watermarkText = typeof req.body?.watermark_text === 'string' ? req.body.watermark_text : null;

  if (
    width === null ||
    height === null ||
    scale === null ||
    watermarkAddLogo === null ||
    watermarkPosition === null ||
    watermarkLanguage === null ||
    watermarkOpacity === null ||
    watermarkText === null
  ) {
    return res.status(400).json({ error: 'Invalid config' });
  }

  if (width <= 0 || height <= 0) return res.status(400).json({ error: 'Invalid width or height' });
  const area = width * height;
  if (area < 1024 * 1024 || area > 4096 * 4096) {
    return res.status(400).json({ error: 'Invalid width/height area' });
  }
  if (scale < 0 || scale > 1) return res.status(400).json({ error: 'Invalid scale' });
  if (watermarkPosition < 0 || watermarkPosition > 3) return res.status(400).json({ error: 'Invalid watermark_position' });
  if (watermarkLanguage < 0 || watermarkLanguage > 1) return res.status(400).json({ error: 'Invalid watermark_language' });
  if (watermarkOpacity < 0 || watermarkOpacity > 1) return res.status(400).json({ error: 'Invalid watermark_opacity' });
  if (watermarkText.length > 255) return res.status(400).json({ error: 'Invalid watermark_text' });

  try {
    await pool.query(
      [
        'INSERT INTO image_generation_configs (purpose, width, height, scale, watermark_add_logo, watermark_position, watermark_language, watermark_opacity, watermark_text)',
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        'ON DUPLICATE KEY UPDATE',
        'width = VALUES(width),',
        'height = VALUES(height),',
        'scale = VALUES(scale),',
        'watermark_add_logo = VALUES(watermark_add_logo),',
        'watermark_position = VALUES(watermark_position),',
        'watermark_language = VALUES(watermark_language),',
        'watermark_opacity = VALUES(watermark_opacity),',
        'watermark_text = VALUES(watermark_text)'
      ].join(' '),
      [
        ROLE_IMAGE_GEN_USAGE,
        width,
        height,
        scale,
        watermarkAddLogo ? 1 : 0,
        watermarkPosition,
        watermarkLanguage,
        watermarkOpacity,
        watermarkText
      ]
    );

    const cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
    res.json({
      message: 'Image generation config updated',
      config: {
        purpose: cfg.purpose,
        width: cfg.width,
        height: cfg.height,
        scale: cfg.scale,
        force_single: cfg.force_single,
        return_url: cfg.return_url,
        watermark_add_logo: cfg.watermark.add_logo,
        watermark_position: cfg.watermark.position,
        watermark_language: cfg.watermark.language,
        watermark_opacity: cfg.watermark.opacity,
        watermark_text: cfg.watermark.text,
        updated_at: cfg.updated_at ?? null
      }
    });
  } catch (error) {
    console.error('Update image generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.put('/api/admin/image-generation-configs/storyboard', async (req, res) => {
  const scale = coerceNumber(req.body?.scale);
  const watermarkAddLogo = coerceBoolean(req.body?.watermark_add_logo);
  const watermarkPosition = coerceInt(req.body?.watermark_position);
  const watermarkLanguage = coerceInt(req.body?.watermark_language);
  const watermarkOpacity = coerceNumber(req.body?.watermark_opacity);
  const watermarkText = typeof req.body?.watermark_text === 'string' ? req.body.watermark_text : null;

  if (
    scale === null ||
    watermarkAddLogo === null ||
    watermarkPosition === null ||
    watermarkLanguage === null ||
    watermarkOpacity === null ||
    watermarkText === null
  ) {
    return res.status(400).json({ error: 'Invalid config' });
  }

  if (scale < 0 || scale > 1) return res.status(400).json({ error: 'Invalid scale' });
  if (watermarkPosition < 0 || watermarkPosition > 3) return res.status(400).json({ error: 'Invalid watermark_position' });
  if (watermarkLanguage < 0 || watermarkLanguage > 1) return res.status(400).json({ error: 'Invalid watermark_language' });
  if (watermarkOpacity < 0 || watermarkOpacity > 1) return res.status(400).json({ error: 'Invalid watermark_opacity' });
  if (watermarkText.length > 255) return res.status(400).json({ error: 'Invalid watermark_text' });

  try {
    await pool.query(
      [
        'INSERT INTO image_generation_configs (purpose, width, height, scale, watermark_add_logo, watermark_position, watermark_language, watermark_opacity, watermark_text)',
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        'ON DUPLICATE KEY UPDATE',
        'scale = VALUES(scale),',
        'watermark_add_logo = VALUES(watermark_add_logo),',
        'watermark_position = VALUES(watermark_position),',
        'watermark_language = VALUES(watermark_language),',
        'watermark_opacity = VALUES(watermark_opacity),',
        'watermark_text = VALUES(watermark_text)'
      ].join(' '),
      [
        STORYBOARD_IMAGE_GEN_USAGE,
        null,
        null,
        scale,
        watermarkAddLogo ? 1 : 0,
        watermarkPosition,
        watermarkLanguage,
        watermarkOpacity,
        watermarkText
      ]
    );

    const cfg = (await getImageGenConfigByUsage(STORYBOARD_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(STORYBOARD_IMAGE_GEN_USAGE);
    res.json({
      message: 'Storyboard image generation config updated',
      config: {
        purpose: cfg.purpose,
        width: cfg.width,
        height: cfg.height,
        scale: cfg.scale,
        force_single: cfg.force_single,
        return_url: cfg.return_url,
        watermark_add_logo: cfg.watermark.add_logo,
        watermark_position: cfg.watermark.position,
        watermark_language: cfg.watermark.language,
        watermark_opacity: cfg.watermark.opacity,
        watermark_text: cfg.watermark.text,
        updated_at: cfg.updated_at ?? null
      }
    });
  } catch (error) {
    console.error('Update storyboard image generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.put('/api/admin/video-generation-configs/storyboard', async (req, res) => {
  const seed = coerceInt(req.body?.seed);
  if (seed === null) return res.status(400).json({ error: 'Invalid seed' });
  if (seed < -1) return res.status(400).json({ error: 'Invalid seed' });
  if (seed > 2147483647) return res.status(400).json({ error: 'Invalid seed' });

  try {
    await pool.query(
      [
        'INSERT INTO video_generation_configs (purpose, seed)',
        'VALUES (?, ?)',
        'ON DUPLICATE KEY UPDATE',
        'seed = VALUES(seed)'
      ].join(' '),
      [STORYBOARD_VIDEO_GEN_USAGE, seed]
    );
    const cfg = (await getVideoGenConfigByUsage(STORYBOARD_VIDEO_GEN_USAGE)) || getDefaultVideoGenConfig(STORYBOARD_VIDEO_GEN_USAGE);
    res.json({
      message: 'Storyboard video generation config updated',
      config: {
        purpose: cfg.purpose,
        seed: cfg.seed,
        updated_at: cfg.updated_at ?? null
      }
    });
  } catch (error) {
    console.error('Update storyboard video generation config error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * 图片上传接口
 */
app.post('/api/upload', adminRequired, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({ url: fileUrl });
});

app.get('/api/script-planning/runs/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  try {
    const [rows] = await pool.query(
      'SELECT id, purpose, model, input_length, output_raw, output_json, response_id, status, error_json, created_at, updated_at FROM script_planning_runs WHERE id = ? LIMIT 1',
      [id]
    );
    const list = rows as any[];
    const row = list[0];
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({
      id: row.id,
      purpose: row.purpose,
      model: row.model,
      input_length: row.input_length,
      output_raw: row.output_raw || '',
      output_json: row.output_json || null,
      response_id: row.response_id || null,
      status: row.status,
      error: row.error_json || null,
      created_at: row.created_at,
      updated_at: row.updated_at
    });
  } catch (error) {
    console.error('Fetch script planning run error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/script-planning/agent-edit', async (req, res) => {
  const { userContent, planningDoc } = req.body || {};
  if (typeof userContent !== 'string' || !userContent.trim()) {
    return res.status(400).json({ error: 'Invalid userContent' });
  }
  if (planningDoc === undefined) {
    return res.status(400).json({ error: 'Invalid planningDoc' });
  }

  const startedAt = new Date();
  const promptRow = await getPromptByUsage(SCRIPT_PLANNING_USAGE).catch(() => null);
  const instructionsBase = (promptRow?.prompt || '').trim();
  const extraConstraints = [
    '你是“剧本策划”助手。你会收到用户补充内容与当前策划文档（JSON）。',
    '你的任务：根据用户补充内容，对策划文档进行必要的增删改，输出 updatedPlanningDoc。',
    '尽量保留未被用户要求修改的既有信息；如果用户要求与既有信息冲突，以用户要求为准。',
    '必须严格只输出一个 JSON 对象，且符合给定的 JSON Schema；不要输出任何额外文本、解释、Markdown 或代码块。',
    'agentReport.steps 用于汇报你执行的关键步骤：每步包含 stepKey 与 status，可选 details；summary 可选。',
    '当且仅当用户的修改会影响“角色图/场景图”的视觉结果，或用户明确要求重新生成图片时，你才输出 imageActions；否则不要输出 imageActions。',
    'imageActions 每项必须指向一个明确目标：scope=role/scene，itemName=角色名称/场景名称（尽量匹配策划文档里的名称），prompt=用于生图的完整提示词（优先基于你修改后的 角色提示词/场景提示词 生成/补全）。'
  ].join('\n');
  const instructions = [instructionsBase, extraConstraints].filter(Boolean).join('\n');

  const planningDocText = safeJsonStringify(planningDoc);
  const input = ['用户补充内容：', userContent.trim(), '', '当前策划文档（JSON）：', planningDocText].join('\n');
  const inputForLog = truncateForLog(input, 8000);

  const logBase: Record<string, any> = {
    ts: startedAt.toISOString(),
    purpose: SCRIPT_PLANNING_USAGE,
    model: ARK_MODEL_ID,
    endpoint: '/api/script-planning/agent-edit',
    input_length: input.length,
    user_content_length: userContent.length,
    planning_doc_length: planningDocText.length
  };

  if (!ARK_API_KEY) {
    await appendLlmLog({
      ...logBase,
      status: 'failed',
      input: inputForLog.text,
      input_truncated: inputForLog.truncated,
      error: { message: 'Missing ARK_API_KEY in .env' }
    });
    return res.status(500).json({ error: 'Missing ARK_API_KEY in .env' });
  }

  let responseId: string | undefined;
  let tokenUsage: any;
  let responseStatus: string | undefined;
  let rawText = '';

  try {
    await appendLlmLog({ ...logBase, status: 'started', input: inputForLog.text, input_truncated: inputForLog.truncated });

    const payload = {
      model: ARK_MODEL_ID,
      input,
      instructions: instructions || undefined,
      stream: false,
      thinking: { type: 'enabled' },
      max_output_tokens: 32768,
      text: {
        format: {
          type: 'json_schema',
          name: 'script_planning_agent_edit',
          schema: SCRIPT_PLANNING_AGENT_EDIT_SCHEMA,
          strict: true
        }
      }
    };

    const upstream = await fetch(ARK_RESPONSES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ARK_API_KEY}`
      },
      body: JSON.stringify(payload)
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      await appendLlmLog({
        ...logBase,
        status: 'failed',
        input: inputForLog.text,
        input_truncated: inputForLog.truncated,
        error: { http_status: upstream.status, body: truncateForLog(errText, 8000).text }
      });
      return res.status(502).json({ error: 'Upstream request failed' });
    }

    const upstreamText = await upstream.text().catch(() => '');
    let upstreamJson: any;
    try {
      upstreamJson = JSON.parse(upstreamText);
    } catch {
      await appendLlmLog({
        ...logBase,
        status: 'failed',
        input: inputForLog.text,
        input_truncated: inputForLog.truncated,
        error: { message: 'Upstream returned non-JSON', body: truncateForLog(upstreamText, 8000).text }
      });
      return res.status(502).json({ error: 'Upstream returned non-JSON' });
    }

    responseId = typeof upstreamJson?.id === 'string' ? upstreamJson.id : undefined;
    responseStatus = typeof upstreamJson?.status === 'string' ? upstreamJson.status : undefined;
    tokenUsage = upstreamJson?.usage;
    rawText = extractOutputTextFromArkResponse(upstreamJson);
    if (!rawText && upstreamJson?.output) rawText = safeJsonStringify(upstreamJson.output);

    const outputForLog = truncateForLog(rawText, 8000);
    const parsed = parseJsonWithFallback(rawText);

    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
      await appendLlmLog({
        ...logBase,
        response_id: responseId,
        status: 'failed',
        token_usage: tokenUsage,
        input: inputForLog.text,
        input_truncated: inputForLog.truncated,
        output: outputForLog.text,
        output_truncated: outputForLog.truncated,
        output_length: outputForLog.length,
        output_json_valid: false,
        error: { message: 'Invalid JSON output' }
      });
      return res.status(502).json({
        error: 'Upstream returned invalid JSON',
        rawTextSnippet: truncateForLog(rawText, 2000).text
      });
    }

    const value = parsed.value as any;
    if (!value?.updatedPlanningDoc || !value?.agentReport) {
      await appendLlmLog({
        ...logBase,
        response_id: responseId,
        status: 'failed',
        token_usage: tokenUsage,
        input: inputForLog.text,
        input_truncated: inputForLog.truncated,
        output: outputForLog.text,
        output_truncated: outputForLog.truncated,
        output_length: outputForLog.length,
        output_json_valid: true,
        error: { message: 'Missing required fields in JSON output' }
      });
      return res.status(502).json({ error: 'Upstream JSON missing required fields' });
    }
    const updatedPlanningDoc = value.updatedPlanningDoc && typeof value.updatedPlanningDoc === 'object' ? value.updatedPlanningDoc : {};
    ensurePlanningRequirementText(updatedPlanningDoc, getPlanningRequirementText(planningDoc));
    value.updatedPlanningDoc = updatedPlanningDoc;

    let imageActions = Array.isArray(value?.imageActions) ? value.imageActions : [];
    let imageActionsSource: 'model' | 'auto' | 'none' = imageActions.length > 0 ? 'model' : 'none';
    if (imageActions.length === 0) {
      const text = userContent.trim();
      const wantsImage = /(生图|生成图片|重新生成|再生成|换图|换一张|图片|头像|封面)/.test(text);
      const visualEdit =
        /(颜色|黑色|白色|红色|蓝色|绿色|黄色|紫色|粉色|灰色|金色|银色|棕色|发色|发型|衣服|服装|穿着|外观|形象|造型|体型|身高|年龄|表情|眼睛|发型|发|背景|光线|氛围|场景画面|场景图)/.test(
          text
        );

      if (wantsImage || visualEdit) {
        const normalize = (s: any) => String(s || '').replace(/\s+/g, ' ').trim();
        const oldDoc = planningDoc && typeof planningDoc === 'object' ? planningDoc : {};
        const newDoc = value.updatedPlanningDoc && typeof value.updatedPlanningDoc === 'object' ? value.updatedPlanningDoc : {};
        const oldPlan: any = (oldDoc as any).策划文档 || {};
        const newPlan: any = (newDoc as any).策划文档 || {};
        const oldRoles: any[] = Array.isArray(oldPlan.角色列表) ? oldPlan.角色列表 : [];
        const newRoles: any[] = Array.isArray(newPlan.角色列表) ? newPlan.角色列表 : [];
        const oldScenes: any[] = Array.isArray(oldPlan.场景列表) ? oldPlan.场景列表 : [];
        const newScenes: any[] = Array.isArray(newPlan.场景列表) ? newPlan.场景列表 : [];

        const actions: any[] = [];
        const push = (scope: 'role' | 'scene', itemId: number, itemName: string, prompt: string) => {
          if (!itemName || !prompt) return;
          actions.push({ scope, itemId, itemName, prompt });
        };

        for (let i = 0; i < newRoles.length; i++) {
          const n = normalize(newRoles[i]?.角色名称);
          const oldPrompt = normalize(oldRoles[i]?.角色提示词);
          const newPrompt = normalize(newRoles[i]?.角色提示词);
          const changed = oldPrompt !== newPrompt && !!newPrompt;
          const mentioned = !!n && text.includes(n);
          if ((mentioned && (wantsImage || visualEdit)) || (changed && (wantsImage || visualEdit))) {
            push('role', i + 1, n, newPrompt || oldPrompt);
          }
        }

        for (let i = 0; i < newScenes.length; i++) {
          const n = normalize(newScenes[i]?.场景名称);
          const oldPrompt = normalize(oldScenes[i]?.场景提示词);
          const newPrompt = normalize(newScenes[i]?.场景提示词);
          const changed = oldPrompt !== newPrompt && !!newPrompt;
          const mentioned = !!n && text.includes(n);
          if ((mentioned && (wantsImage || visualEdit)) || (changed && (wantsImage || visualEdit))) {
            push('scene', i + 1, n, newPrompt || oldPrompt);
          }
        }

        if (actions.length > 0) {
          imageActions = actions;
          value.imageActions = actions;
          imageActionsSource = 'auto';
        }
      }
    }
    if (imageActions.length > 0) {
      let cfg: ImageGenConfig | null = null;
      try {
        cfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
      } catch {
        cfg = getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
      }
      const watermark = {
        add_logo: cfg.watermark.add_logo,
        position: cfg.watermark.position,
        language: cfg.watermark.language,
        opacity: cfg.watermark.opacity,
        logo_text_content: cfg.watermark.text
      };

      const doc = value.updatedPlanningDoc;
      const plan = doc?.策划文档 && typeof doc.策划文档 === 'object' ? doc.策划文档 : {};
      const roleList = Array.isArray(plan?.角色列表) ? plan.角色列表 : [];
      const sceneList = Array.isArray(plan?.场景列表) ? plan.场景列表 : [];

      const findItemId = (scope: 'role' | 'scene', itemName: string) => {
        const list = scope === 'role' ? roleList : sceneList;
        for (let i = 0; i < list.length; i++) {
          const item = list[i] || {};
          const n = scope === 'role' ? String(item?.角色名称 || '') : String(item?.场景名称 || '');
          if (n && itemName && n.trim() === itemName.trim()) return i + 1;
        }
        return 0;
      };

      const getPromptFromDoc = (scope: 'role' | 'scene', itemId: number) => {
        const list = scope === 'role' ? roleList : sceneList;
        const item = list[itemId - 1] || {};
        return scope === 'role' ? String(item?.角色提示词 || '').trim() : String(item?.场景提示词 || '').trim();
      };

      const results: any[] = [];
      for (const a of imageActions) {
        const scope = a?.scope === 'scene' ? 'scene' : 'role';
        const itemName = typeof a?.itemName === 'string' ? a.itemName : '';
        const explicitId = Number(a?.itemId || 0);
        const itemId = Number.isFinite(explicitId) && explicitId >= 1 ? Math.trunc(explicitId) : findItemId(scope, itemName);
        const name =
          itemName ||
          (scope === 'role'
            ? String(roleList[itemId - 1]?.角色名称 || '')
            : String(sceneList[itemId - 1]?.场景名称 || ''));

        const prompt =
          (typeof a?.prompt === 'string' ? a.prompt.trim() : '') ||
          (itemId >= 1 ? getPromptFromDoc(scope, itemId) : '');

        const basePayload: any = { scope, item_id: itemId || 1, index: Math.max(0, (itemId || 1) - 1), name: name || itemName || '' };
        if (!itemId || !name) {
          results.push({ ...basePayload, status: 'failed', error: '未找到目标条目' });
          continue;
        }
        if (!prompt) {
          results.push({ ...basePayload, status: 'failed', error: '缺少提示词' });
          continue;
        }

        try {
          let lastTaskId = '';
          let lastImageUrl = '';
          await jimengGenerateSingleImage({
            prompt,
            width: cfg.width,
            height: cfg.height,
            scale: cfg.scale,
            watermark,
            onEvent: evt => {
              if (evt.status === 'generating') lastTaskId = String(evt.task_id || '');
              if (evt.status === 'done') {
                lastTaskId = String(evt.task_id || '');
                lastImageUrl = String(evt.image_url || '');
              }
            }
          });
          results.push({
            ...basePayload,
            status: 'done',
            ...(lastTaskId ? { task_id: lastTaskId } : {}),
            ...(lastImageUrl ? { image_url: lastImageUrl, resolved_url: lastImageUrl } : {})
          });
        } catch (e: any) {
          const msg = String(e?.message || e || '生成失败');
          results.push({ ...basePayload, status: 'failed', error: msg.length > 300 ? msg.slice(0, 300) : msg });
        }
      }

      value.imageResults = results;
    }

    await appendLlmLog({
      ...logBase,
      response_id: responseId,
      status: responseStatus || 'completed',
      token_usage: tokenUsage,
      input: inputForLog.text,
      input_truncated: inputForLog.truncated,
      output: outputForLog.text,
      output_truncated: outputForLog.truncated,
      output_length: outputForLog.length,
      output_json_valid: true,
      image_actions_count: imageActions.length,
      image_actions_source: imageActionsSource
    });

    return res.status(200).json(value);
  } catch (error: any) {
    const errInfo = { message: error?.message || String(error), name: error?.name, stack: error?.stack };
    await appendLlmLog({
      ...logBase,
      response_id: responseId,
      status: 'failed',
      input: inputForLog.text,
      input_truncated: inputForLog.truncated,
      output: truncateForLog(rawText, 8000).text,
      output_truncated: truncateForLog(rawText, 8000).truncated,
      error: errInfo
    });
    return res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/script-planning/stream', async (req, res) => {
  const { content } = req.body || {};
  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'Invalid content' });
  }

  const startedAt = new Date();
  const runId = await createScriptPlanningRun({
    purpose: SCRIPT_PLANNING_USAGE,
    model: ARK_MODEL_ID,
    inputText: content,
    inputLength: content.length
  });
  const logBase: Record<string, any> = {
    ts: startedAt.toISOString(),
    purpose: SCRIPT_PLANNING_USAGE,
    model: ARK_MODEL_ID,
    run_id: runId,
    input_length: content.length
  };
  const inputForLog = truncateForLog(content, 8000);

  if (!ARK_API_KEY) {
    await appendLlmLog({ ...logBase, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: { message: 'Missing ARK_API_KEY in .env' } });
    return res.status(500).json({ error: 'Missing ARK_API_KEY in .env' });
  }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Run-Id', runId);
  res.setHeader('Access-Control-Expose-Headers', 'X-Run-Id');

  let responseId: string | undefined;
  let usage: any;
  let status: string | undefined;

  const abortController = new AbortController();
  let clientAlive = true;
  const abortUpstream = () => {
    clientAlive = false;
    if (!abortController.signal.aborted) abortController.abort();
  };
  req.on('close', abortUpstream);
  res.on('close', abortUpstream);

  try {
    safeWriteSse(res, JSON.stringify({ run_id: runId }), 'ready');
    await appendLlmLog({ ...logBase, status: 'started', input: inputForLog.text, input_truncated: inputForLog.truncated });

    const stepText: Record<number, string> = {
      1: '正在设计剧集视觉风格',
      2: '正在构建角色形象',
      3: '正在提炼场景画面',
      4: '现在将故事转化为具体的镜头语言'
    };
    const sendProgress = (step: number, status: 'in_progress' | 'done') => {
      if (!clientAlive) return;
      safeWriteSse(res, JSON.stringify({ step, status, message: stepText[step] || '' }), 'progress');
    };

    const sendSection = (key: string, value: any) => {
      if (!clientAlive) return;
      safeWriteSse(res, JSON.stringify({ key, value }), 'section');
    };

    const sendImage = (payload: any) => {
      if (!clientAlive) return;
      safeWriteSse(res, JSON.stringify(payload), 'image');
    };

    let cachedImageCfg: ImageGenConfig | null = null;
    const getImageCfg = async () => {
      if (cachedImageCfg) return cachedImageCfg;
      cachedImageCfg = (await getImageGenConfigByUsage(ROLE_IMAGE_GEN_USAGE)) || getDefaultImageGenConfig(ROLE_IMAGE_GEN_USAGE);
      return cachedImageCfg;
    };

    const runWithConcurrency = async (items: any[], limit: number, worker: (item: any, index: number) => Promise<void>) => {
      const max = Math.max(1, Math.trunc(limit));
      const inFlight = new Set<Promise<void>>();

      for (let i = 0; i < items.length; i++) {
        if (abortController.signal.aborted) break;
        while (inFlight.size >= max) {
          await Promise.race(inFlight).catch(() => {});
        }
        let p: Promise<void>;
        p = worker(items[i], i)
          .catch(() => {})
          .finally(() => {
            inFlight.delete(p);
          });
        inFlight.add(p);
      }

      await Promise.allSettled(Array.from(inFlight));
    };

    const imageRuns: Promise<void>[] = [];
    let imagePipeline: Promise<void> = Promise.resolve();
    let roleImagesStarted = false;
    let sceneImagesStarted = false;

    const startImagesForList = (kind: 'role' | 'scene', list: any[]) => {
      return (async () => {
        const cfg = await getImageCfg();
        const watermark = {
          add_logo: cfg.watermark.add_logo,
          position: cfg.watermark.position,
          language: cfg.watermark.language,
          opacity: cfg.watermark.opacity,
          logo_text_content: cfg.watermark.text
        };

        await runWithConcurrency(list, 1, async (item: any, index: number) => {
          if (abortController.signal.aborted) return;

          const name =
            kind === 'role'
              ? String(item?.角色名称 || '')
              : String(item?.场景名称 || '');
          const prompt =
            kind === 'role'
              ? String(item?.角色提示词 || '').trim()
              : String(item?.场景提示词 || '').trim();
          const itemId = index + 1;

          const basePayload = { scope: kind, kind, item_id: itemId, index, name };
          if (!prompt) {
            sendImage({ ...basePayload, status: 'failed', error: '缺少提示词' });
            return;
          }

          try {
            await jimengGenerateSingleImage({
              prompt,
              width: cfg.width,
              height: cfg.height,
              scale: cfg.scale,
              watermark,
              signal: abortController.signal,
              onEvent: evt => {
                if (evt.status === 'submitting') sendImage({ ...basePayload, status: 'submitting' });
                else if (evt.status === 'generating') sendImage({ ...basePayload, status: 'generating', task_id: evt.task_id });
                else if (evt.status === 'done') sendImage({ ...basePayload, status: 'done', task_id: evt.task_id, image_url: evt.image_url });
              }
            });
          } catch (e: any) {
            if (abortController.signal.aborted || e?.name === 'AbortError') return;
            const msg = String(e?.message || e || '生成失败');
            sendImage({ ...basePayload, status: 'failed', error: msg.length > 300 ? msg.slice(0, 300) : msg });
          }
        });
      })().catch(() => {});
    };

    const extractJsonValueText = (raw: string, key: string) => {
      const k = `"${key}"`;
      const kIdx = raw.indexOf(k);
      if (kIdx === -1) return null;
      const colonIdx = raw.indexOf(':', kIdx + k.length);
      if (colonIdx === -1) return null;
      let i = colonIdx + 1;
      while (i < raw.length && /\s/.test(raw.charAt(i))) i++;
      const start = i;
      const ch = raw[i];
      if (ch !== '{' && ch !== '[' && ch !== '"') return null;

      if (ch === '"') {
        let inStr = true;
        let esc = false;
        i++;
        for (; i < raw.length; i++) {
          const c = raw[i];
          if (esc) {
            esc = false;
            continue;
          }
          if (c === '\\') {
            esc = true;
            continue;
          }
          if (c === '"') {
            inStr = false;
            i++;
            break;
          }
        }
        if (inStr) return null;
        return raw.slice(start, i);
      }

      const openChar = ch;
      const closeChar = ch === '{' ? '}' : ']';
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (; i < raw.length; i++) {
        const c = raw[i];
        if (inStr) {
          if (esc) {
            esc = false;
            continue;
          }
          if (c === '\\') {
            esc = true;
            continue;
          }
          if (c === '"') inStr = false;
          continue;
        }
        if (c === '"') {
          inStr = true;
          continue;
        }
        if (c === openChar) depth++;
        else if (c === closeChar) depth--;
        if (depth === 0) {
          return raw.slice(start, i + 1);
        }
      }
      return null;
    };

    let currentStep = 1;
    const tryCompleteStep = (step: number, raw: string) => {
      try {
        if (step === 1) {
          const txt = extractJsonValueText(raw, '视觉风格');
          if (!txt) return false;
          const obj = JSON.parse(txt);
          if (!obj?.风格名称 || !obj?.风格描述) return false;
          sendSection('视觉风格', obj);
          return true;
        }
        if (step === 2) {
          const txt = extractJsonValueText(raw, '角色列表');
          if (!txt) return false;
          const arr = JSON.parse(txt);
          if (!Array.isArray(arr) || arr.length < 1) return false;
          const first = arr[0];
          if (!first || typeof first !== 'object') return false;
          if (!('角色名称' in first) || !('角色配音' in first) || !('角色提示词' in first)) return false;
          sendSection('角色列表', arr);
          if (!roleImagesStarted) {
            roleImagesStarted = true;
            imagePipeline = imagePipeline.then(() => startImagesForList('role', arr));
            imageRuns.push(imagePipeline);
          }
          return true;
        }
        if (step === 3) {
          const txt = extractJsonValueText(raw, '场景列表');
          if (!txt) return false;
          const arr = JSON.parse(txt);
          if (!Array.isArray(arr) || arr.length < 1) return false;
          const first = arr[0];
          if (!first || typeof first !== 'object') return false;
          if (!('场景名称' in first) || !('场景提示词' in first)) return false;
          sendSection('场景列表', arr);
          if (!sceneImagesStarted) {
            sceneImagesStarted = true;
            imagePipeline = imagePipeline.then(() => startImagesForList('scene', arr));
            imageRuns.push(imagePipeline);
          }
          return true;
        }
        if (step === 4) {
          const voiceTxt = extractJsonValueText(raw, '旁白音色');
          if (voiceTxt) {
            const voice = JSON.parse(voiceTxt);
            if (typeof voice === 'string' && voice.trim()) sendSection('旁白音色', voice.trim());
          }
          const txt = extractJsonValueText(raw, '分镜列表');
          if (!txt) return false;
          const arr = JSON.parse(txt);
          if (!Array.isArray(arr) || arr.length < 1) return false;
          const first = arr[0];
          if (!first || typeof first !== 'object') return false;
          if (!('分镜序号' in first) || !('画面描述' in first) || !Array.isArray(first.角色场景)) return false;
          sendSection('分镜列表', arr);
          return true;
        }
      } catch {
        return false;
      }
      return false;
    };

    sendProgress(1, 'in_progress');

    const promptRow = await getPromptByUsage(SCRIPT_PLANNING_USAGE);
    const instructions = (promptRow?.prompt || '').trim();
    const orderedInstructions = [
      instructions,
      '请按固定顺序依次生成策划内容：先视觉风格，再角色列表，再场景列表，最后分镜列表；完成上一部分后再输出下一部分。'
    ]
      .filter(Boolean)
      .join('\n');

    const payload = {
      model: ARK_MODEL_ID,
      input: content,
      instructions: orderedInstructions || undefined,
      stream: true,
      thinking: { type: 'enabled' },
      max_output_tokens: 32768,
      text: {
        format: {
          type: 'json_schema',
          name: 'script_planning',
          schema: SCRIPT_PLANNING_SCHEMA,
          strict: true
        }
      }
    };

    const upstream = await fetch(ARK_RESPONSES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ARK_API_KEY}`
      },
      body: JSON.stringify(payload),
      signal: abortController.signal as any
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => '');
      await appendLlmLog({ ...logBase, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: { http_status: upstream.status, body: errText } });
      await completeScriptPlanningRun({ runId, status: 'failed', errorInfo: { http_status: upstream.status, body: errText } });
      if (!abortController.signal.aborted) abortController.abort();
      if (clientAlive) {
        safeWriteSse(res, 'Upstream request failed', 'error');
        safeWriteSse(res, '[DONE]', 'done');
        try { res.end(); } catch {}
      }
      return;
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let rawText = '';
    let pendingDelta = '';
    let flushTimer: any = null;
    let flushing = false;

    const scheduleFlush = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(async () => {
        const delta = pendingDelta;
        pendingDelta = '';
        flushTimer = null;
        if (!delta) return;
        if (flushing) {
          pendingDelta = delta + pendingDelta;
          scheduleFlush();
          return;
        }
        flushing = true;
        try {
          await appendScriptPlanningRunDelta(runId, delta);
        } catch {
        } finally {
          flushing = false;
          if (pendingDelta) scheduleFlush();
        }
      }, 200);
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      while (true) {
        const idx = buffer.indexOf('\n\n');
        if (idx === -1) break;
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);

        const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean);
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice('data:'.length).trim();
          if (!data) continue;
          if (data === '[DONE]') continue;

          let evt: any;
          try {
            evt = JSON.parse(data);
          } catch {
            continue;
          }

          if (evt?.type === 'response.completed' && evt?.response) {
            responseId = evt.response.id;
            status = evt.response.status;
            usage = evt.response.usage;
          }

          if (evt?.type === 'response.failed' && evt?.response) {
            responseId = evt.response.id;
            status = evt.response.status;
          }

          if (evt?.type === 'error') {
            if (clientAlive) safeWriteSse(res, evt?.message || 'Upstream error', 'error');
            continue;
          }

          if (evt?.type === 'response.output_text.delta' && typeof evt?.delta === 'string') {
            rawText += evt.delta;
            pendingDelta += evt.delta;
            scheduleFlush();
            if (clientAlive) safeWriteSse(res, evt.delta, 'delta');
            if (currentStep <= 4 && tryCompleteStep(currentStep, rawText)) {
              sendProgress(currentStep, 'done');
              if (currentStep < 4) sendProgress(currentStep + 1, 'in_progress');
              currentStep += 1;
            }
          }
        }
      }
    }

    if (flushTimer) clearTimeout(flushTimer);
    if (pendingDelta) await appendScriptPlanningRunDelta(runId, pendingDelta).catch(() => {});
    let outputJson: any = null;
    const outputForLog = truncateForLog(rawText, 8000);
    try {
      const start = rawText.indexOf('{');
      const end = rawText.lastIndexOf('}');
      if (start !== -1 && end !== -1 && end > start) {
        outputJson = JSON.parse(rawText.slice(start, end + 1));
      }
    } catch {
      outputJson = null;
    }

    if (outputJson) {
      const plan = outputJson?.策划文档 || {};
      if (!roleImagesStarted && Array.isArray(plan?.角色列表) && plan.角色列表.length > 0) {
        roleImagesStarted = true;
        imagePipeline = imagePipeline.then(() => startImagesForList('role', plan.角色列表));
        imageRuns.push(imagePipeline);
      }
      if (!sceneImagesStarted && Array.isArray(plan?.场景列表) && plan.场景列表.length > 0) {
        sceneImagesStarted = true;
        imagePipeline = imagePipeline.then(() => startImagesForList('scene', plan.场景列表));
        imageRuns.push(imagePipeline);
      }
      while (currentStep <= 4) {
        const ok =
          currentStep === 1
            ? Boolean(plan?.视觉风格?.风格名称 && plan?.视觉风格?.风格描述)
            : currentStep === 2
              ? Array.isArray(plan?.角色列表) && plan.角色列表.length >= 1
              : currentStep === 3
                ? Array.isArray(plan?.场景列表) && plan.场景列表.length >= 1
                : Array.isArray(plan?.分镜列表) && plan.分镜列表.length >= 1;
        if (!ok) break;
        sendProgress(currentStep, 'done');
        if (currentStep < 4) sendProgress(currentStep + 1, 'in_progress');
        currentStep += 1;
      }
    }

    await appendLlmLog({
      ...logBase,
      response_id: responseId,
      status: status || 'completed',
      token_usage: usage,
      input: inputForLog.text,
      input_truncated: inputForLog.truncated,
      output: outputForLog.text,
      output_truncated: outputForLog.truncated,
      output_length: outputForLog.length,
      output_json_valid: Boolean(outputJson)
    });
    await completeScriptPlanningRun({
      runId,
      status: status || 'completed',
      ...(responseId ? { responseId } : {}),
      ...(outputJson ? { outputJson } : {})
    });
    if (imageRuns.length > 0) {
      await Promise.allSettled(imageRuns);
    }
    if (clientAlive) safeWriteSse(res, '[DONE]', 'done');
    try { res.end(); } catch {}
  } catch (error: any) {
    if (abortController.signal.aborted || error?.name === 'AbortError') {
      const errInfo = { message: 'Client disconnected', name: 'AbortError' };
      await appendLlmLog({ ...logBase, response_id: responseId, status: 'aborted', input: inputForLog.text, input_truncated: inputForLog.truncated, error: errInfo });
      await completeScriptPlanningRun({
        runId,
        status: 'aborted',
        ...(responseId ? { responseId } : {}),
        errorInfo: errInfo
      });
      try { res.end(); } catch {}
      return;
    }
    const errInfo = { message: error?.message || String(error), name: error?.name, stack: error?.stack };
    await appendLlmLog({ ...logBase, response_id: responseId, status: 'failed', input: inputForLog.text, input_truncated: inputForLog.truncated, error: errInfo });
    await completeScriptPlanningRun({
      runId,
      status: 'failed',
      ...(responseId ? { responseId } : {}),
      errorInfo: errInfo
    });
    if (clientAlive) {
      safeWriteSse(res, 'Server error', 'error');
      safeWriteSse(res, '[DONE]', 'done');
      try { res.end(); } catch {}
    }
  }
});

/**
 * 健康检查接口
 */
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Server is running',
    timestamp: new Date().toISOString()
  });
});

let mediaCompensationTimer: NodeJS.Timeout | null = null;

function startMediaCompensationScheduler() {
  const intervalMs = toSafePositiveInt(process.env.MEDIA_SYNC_RETRY_INTERVAL_MS, 10 * 60 * 1000, 60 * 1000, 24 * 60 * 60 * 1000);
  const run = async (trigger: string) => {
    try {
      await scheduleMediaCompensationBatch(trigger);
    } catch (error: any) {
      const message = String(error?.message || error || '');
      console.error(`[project_media] compensation failed (${trigger}):`, message);
    }
  };
  void run('startup');
  if (mediaCompensationTimer) clearInterval(mediaCompensationTimer);
  mediaCompensationTimer = setInterval(() => {
    void run('scheduled');
  }, intervalMs);
}

app.listen(PORT, () => {
  console.log(`� Server is running on port ${PORT}`);
});

export default app;
