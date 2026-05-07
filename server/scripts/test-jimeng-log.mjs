import { jimengGenerateSingleImage } from '../jimeng.js';

try {
  await jimengGenerateSingleImage({
    prompt: '测试',
    width: 2048,
    height: 2048,
    scale: 0.5,
    watermark: { add_logo: true, position: 0, language: 0, opacity: 1, logo_text_content: 'AI生成' }
  });
} catch {
  process.exit(0);
}
