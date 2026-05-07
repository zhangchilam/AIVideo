import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const base = process.env.BASE_URL || 'http://localhost:3001';
const logPath = path.resolve(process.cwd(), 'logs', 'llm-calls.jsonl');

function randomName(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

async function registerAndLogin() {
  const username = randomName('task4');
  const password = 'password123';
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.token) {
    throw new Error(`register failed: ${res.status} ${JSON.stringify(json)}`);
  }
  return json.token;
}

async function postCreateProject({ token, inspiration = '', fileName, mimeType, contentBuffer }) {
  let res;
  if (contentBuffer) {
    const form = new FormData();
    form.append('inspiration', inspiration);
    form.append('fileName', fileName || '');
    form.append('attachment', new Blob([contentBuffer], { type: mimeType || 'application/octet-stream' }), fileName || 'attachment.bin');
    res = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form
    });
  } else {
    res = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ inspiration })
    });
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
  }
  return { status: res.status, json, text };
}

async function waitForStartedInput(projectId, timeoutMs = 10000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const raw = await fs.readFile(logPath, 'utf8').catch(() => '');
    const lines = raw.split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const row = JSON.parse(lines[i]);
        if (row?.endpoint === 'project-initial' && row?.status === 'started' && row?.project_id === projectId) {
          return String(row?.input || '');
        }
      } catch {
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return '';
}

function makePdfBuffer(text) {
  const body = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length 55 >>
stream
BT /F1 12 Tf 10 100 Td (${text}) Tj ET
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000010 00000 n 
0000000063 00000 n 
0000000122 00000 n 
0000000249 00000 n 
0000000354 00000 n 
trailer
<< /Root 1 0 R /Size 6 >>
startxref
430
%%EOF`;
  return Buffer.from(body, 'utf8');
}

const token = await registerAndLogin();
const mdContent = '# 附件剧本\n第一场：雨夜街口。';
const txtContent = '附件剧本正文\n第二场：修伞摊位。';
const inspiration = '请偏治愈向';

const mdBuffer = Buffer.from(mdContent, 'utf8');
const txtBuffer = Buffer.from(txtContent, 'utf8');
let pdfBuffer = makePdfBuffer('PDF script line');
try {
  const pdfResp = await fetch('https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf');
  if (pdfResp.ok) {
    const pdfBytes = Buffer.from(await pdfResp.arrayBuffer());
    if (pdfBytes.length > 0) pdfBuffer = pdfBytes;
  }
} catch {
}
const badPdfBuffer = Buffer.from('not-a-real-pdf', 'utf8');
const badTypeBuffer = Buffer.from('xxxx', 'utf8');
const docxPath = path.resolve(process.cwd(), 'node_modules', 'mammoth', 'test', 'test-data', 'single-paragraph.docx');
const docxBuffer = await fs.readFile(docxPath);

const results = {};

async function runCase(name, fn) {
  try {
    const detail = await fn();
    results[name] = { pass: true, detail };
  } catch (error) {
    results[name] = { pass: false, detail: String(error?.message || error || 'unknown error') };
  }
}

let mdProjectId = '';
let onlyAttachmentProjectId = '';

await runCase('md_success', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'script.md',
    mimeType: 'text/markdown',
    contentBuffer: mdBuffer
  });
  if (res.status !== 200) throw new Error(`status=${res.status}, body=${res.text}`);
  mdProjectId = String(res.json?.projectId || '');
  if (!mdProjectId) throw new Error('missing projectId');
  return { status: res.status, projectId: mdProjectId };
});

await runCase('txt_success', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'script.txt',
    mimeType: 'text/plain',
    contentBuffer: txtBuffer
  });
  if (res.status !== 200) throw new Error(`status=${res.status}, body=${res.text}`);
  return { status: res.status, projectId: String(res.json?.projectId || '') };
});

await runCase('docx_success', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'script.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    contentBuffer: docxBuffer
  });
  if (res.status !== 200) throw new Error(`status=${res.status}, body=${res.text}`);
  return { status: res.status, projectId: String(res.json?.projectId || '') };
});

await runCase('pdf_success', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'script.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfBuffer
  });
  if (res.status !== 200) throw new Error(`status=${res.status}, body=${res.text}`);
  return { status: res.status, projectId: String(res.json?.projectId || '') };
});

await runCase('attachment_only', async () => {
  const res = await postCreateProject({
    token,
    inspiration: '',
    fileName: 'only.md',
    mimeType: 'text/markdown',
    contentBuffer: mdBuffer
  });
  if (res.status !== 200) throw new Error(`status=${res.status}, body=${res.text}`);
  onlyAttachmentProjectId = String(res.json?.projectId || '');
  if (!onlyAttachmentProjectId) throw new Error('missing projectId');
  return { status: res.status, projectId: onlyAttachmentProjectId };
});

await runCase('both_empty_reject', async () => {
  const res = await postCreateProject({ token, inspiration: '' });
  if (res.status !== 400) throw new Error(`status=${res.status}, body=${res.text}`);
  if (!res.text.includes('Invalid inspiration or attachment')) throw new Error(`body=${res.text}`);
  return { status: res.status };
});

await runCase('unsupported_format_reject', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'bad.png',
    mimeType: 'image/png',
    contentBuffer: badTypeBuffer
  });
  if (res.status !== 400) throw new Error(`status=${res.status}, body=${res.text}`);
  if (!res.text.includes('Unsupported attachment format')) throw new Error(`body=${res.text}`);
  return { status: res.status };
});

await runCase('parse_fail_reject', async () => {
  const res = await postCreateProject({
    token,
    inspiration,
    fileName: 'broken.pdf',
    mimeType: 'application/pdf',
    contentBuffer: badPdfBuffer
  });
  if (res.status !== 400) throw new Error(`status=${res.status}, body=${res.text}`);
  if (!res.text.includes('Failed to parse attachment content') && !res.text.includes('Attachment content is empty')) {
    throw new Error(`body=${res.text}`);
  }
  if (res.json?.projectId) throw new Error('should not create projectId on parse failure');
  return { status: res.status };
});

await runCase('input_concat_rule', async () => {
  if (!mdProjectId || !onlyAttachmentProjectId) {
    throw new Error('missing project ids');
  }
  const mdInput = await waitForStartedInput(mdProjectId);
  const onlyInput = await waitForStartedInput(onlyAttachmentProjectId);
  if (!mdInput) throw new Error('missing md input log');
  if (!onlyInput) throw new Error('missing attachment-only input log');
  if (!(mdInput.includes('补充需求：') && mdInput.includes(mdContent) && mdInput.includes(inspiration))) {
    throw new Error('attachment+inspiration input mismatch');
  }
  if (!(onlyInput.includes(mdContent) && !onlyInput.includes('补充需求：'))) {
    throw new Error('attachment-only input mismatch');
  }
  return { mdProjectId, onlyAttachmentProjectId };
});

const summary = {
  ok: Object.values(results).every(item => item.pass),
  base,
  results
};

console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exitCode = 1;
