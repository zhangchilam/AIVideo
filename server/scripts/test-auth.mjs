const base = process.env.BASE_URL || 'http://localhost:3001';

const username = `test${Math.random().toString(16).slice(2, 10)}`;
const password = 'password123';

const registerRes = await fetch(`${base}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, password })
});
const registerJson = await registerRes.json().catch(() => null);
console.log('register', registerRes.status, registerJson);

const token = registerJson?.token;
const meRes = await fetch(`${base}/api/auth/me`, {
  headers: { authorization: `Bearer ${token}` }
});
console.log('me', meRes.status, await meRes.text());

const badLoginRes = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, password: 'wrong' })
});
console.log('badLogin', badLoginRes.status, await badLoginRes.text());

