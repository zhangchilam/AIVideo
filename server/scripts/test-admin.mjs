const base = process.env.BASE_URL || 'http://localhost:3001';

const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123456';

const noAuth = await fetch(`${base}/api/admin/users`);
console.log('admin users noAuth', noAuth.status, await noAuth.text());

const loginRes = await fetch(`${base}/api/admin/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: adminUsername, password: adminPassword })
});
const loginJson = await loginRes.json().catch(() => null);
console.log('admin login', loginRes.status, loginJson);
const token = loginJson?.token;

const me = await fetch(`${base}/api/auth/me`, {
  headers: { authorization: `Bearer ${token}` }
});
console.log('me with admin token', me.status, await me.text());

const authed = await fetch(`${base}/api/admin/users`, {
  headers: { authorization: `Bearer ${token}` }
});
console.log('admin users authed', authed.status, await authed.text());
