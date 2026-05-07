import { queryJimengTaskResult } from '../jimeng.js';

process.env.JIMENG_ACCESS_KEY_ID = process.env.JIMENG_ACCESS_KEY_ID || 'x';
process.env.JIMENG_SECRET_ACCESS_KEY = process.env.JIMENG_SECRET_ACCESS_KEY || 'y';
process.env.JIMENG_HOST = process.env.JIMENG_HOST || '127.0.0.1';

try {
  await queryJimengTaskResult('17669161593696421581', {
    return_url: true,
    watermark: { add_logo: true, position: 0, language: 0, opacity: 1, logo_text_content: 'AI生成' }
  });
} catch (e) {
  const msg = String(e?.message || e || '');
  console.log(msg);
}
