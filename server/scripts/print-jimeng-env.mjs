import '../db.js';

const ak = String(process.env.JIMENG_ACCESS_KEY_ID || process.env.JIMENG_ACCESS_KEY || '').trim();
const sk = String(process.env.JIMENG_SECRET_ACCESS_KEY || process.env.JIMENG_SECRET_KEY || '').trim();

console.log(
  JSON.stringify(
    {
      hasAccessKeyId: Boolean(ak) && ak !== 'REPLACE_ME',
      accessKeyIdLength: ak && ak !== 'REPLACE_ME' ? ak.length : 0,
      hasSecretAccessKey: Boolean(sk) && sk !== 'REPLACE_ME',
      secretAccessKeyLength: sk && sk !== 'REPLACE_ME' ? sk.length : 0
    },
    null,
    2
  )
);
