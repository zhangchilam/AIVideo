import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import jwt from 'jsonwebtoken';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');
const envPath = path.join(serverDir, '.env');
const logPath = path.join(serverDir, 'logs', 'audio-speaker-mapping.jsonl');

function loadEnvFile(filePath) {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const idx = s.indexOf('=');
    const key = s.slice(0, idx).trim();
    const value = s.slice(idx + 1).trim();
    if (!key) continue;
    env[key] = value;
  }
  return env;
}

function envValue(fileEnv, key, fallback = '') {
  const v = String(process.env[key] || fileEnv[key] || fallback).trim();
  return v;
}

function pickRetryTargets() {
  if (!fs.existsSync(logPath)) throw new Error(`日志不存在: ${logPath}`);
  const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean).slice(0, 10);
  const seen = new Set();
  const targets = [];
  for (const line of lines) {
    let row = null;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const resourceId = String(row?.resource_id || row?.mapped_fields?.resource_id || '').trim();
    const voiceType = String(row?.voice_type || row?.mapped_fields?.voice_type || '').trim();
    if (!resourceId || !voiceType) continue;
    const key = `${resourceId}@@${voiceType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ resource_id: resourceId, voice_type: voiceType });
  }
  return targets;
}

async function getAdminUserId(conn) {
  const [rows] = await conn.query('SELECT id FROM users WHERE role = ? ORDER BY id ASC LIMIT 1', ['admin']);
  const row = Array.isArray(rows) ? rows[0] : null;
  const id = Number(row?.id || 0);
  if (!Number.isFinite(id) || id <= 0) throw new Error('未找到 admin 用户');
  return id;
}

async function main() {
  const fileEnv = loadEnvFile(envPath);
  const dbHost = envValue(fileEnv, 'DB_HOST', 'localhost');
  const dbUser = envValue(fileEnv, 'DB_USER', 'root');
  const dbPassword = envValue(fileEnv, 'DB_PASSWORD', '');
  const dbName = envValue(fileEnv, 'DB_NAME', '');
  const jwtSecret = envValue(fileEnv, 'JWT_SECRET', 'dev-jwt-secret');
  const port = envValue(fileEnv, 'PORT', '3001');
  const baseUrl = `http://localhost:${port}`;
  if (!dbName) throw new Error('缺少 DB_NAME');

  const targets = pickRetryTargets();
  if (targets.length < 1) {
    console.log(JSON.stringify({ ok: true, total: 0, message: '没有可重试项' }));
    return;
  }

  const conn = await mysql.createConnection({
    host: dbHost,
    user: dbUser,
    password: dbPassword,
    database: dbName
  });

  try {
    const adminId = await getAdminUserId(conn);
    const token = jwt.sign({ sub: String(adminId), role: 'admin' }, jwtSecret, { expiresIn: '10m' });
    const outputs = [];
    for (const item of targets) {
      const res = await fetch(`${baseUrl}/api/admin/audio-speakers/fill-from-listspeakers`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(item)
      });
      const body = await res.json().catch(() => ({}));
      outputs.push({
        resource_id: item.resource_id,
        voice_type: item.voice_type,
        status: res.status,
        ok: res.ok,
        issues: Array.isArray(body?.mapping_issues) ? body.mapping_issues : [],
        name: String(body?.item?.name || '').trim()
      });
    }
    const success = outputs.filter(x => x.ok).length;
    console.log(JSON.stringify({ ok: success === outputs.length, total: outputs.length, success, outputs }, null, 2));
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(String(error?.message || error));
  process.exit(1);
});
