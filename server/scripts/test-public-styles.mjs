const base = process.env.BASE_URL || 'http://localhost:3001';
const res = await fetch(`${base}/api/styles`);
console.log('public styles', res.status, await res.text());

