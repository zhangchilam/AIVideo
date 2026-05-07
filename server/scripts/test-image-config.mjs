const base = process.env.BASE_URL || 'http://localhost:3001';

const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123456';

const loginRes = await fetch(`${base}/api/admin/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: adminUsername, password: adminPassword })
});
const loginJson = await loginRes.json().catch(() => null);
if (!loginRes.ok) {
  console.log('admin login failed', loginRes.status, loginJson);
  process.exit(1);
}
const token = loginJson?.token;

const getRes = await fetch(`${base}/api/admin/image-generation-configs/role`, {
  headers: { authorization: `Bearer ${token}` }
});
console.log('get', getRes.status, await getRes.text());

const putRes = await fetch(`${base}/api/admin/image-generation-configs/role`, {
  method: 'PUT',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    width: 2048,
    height: 2048,
    scale: 0.5,
    watermark_add_logo: true,
    watermark_position: 0,
    watermark_language: 0,
    watermark_opacity: 1,
    watermark_text: 'AI生成'
  })
});
console.log('put', putRes.status, await putRes.text());

