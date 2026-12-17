import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4175';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL, channel: process.env.PW_CHANNEL || 'chrome' },
  webServer: {
    command: 'vite build --outDir .browser-dist && vite preview --outDir .browser-dist --host 127.0.0.1 --port 4175 --strictPort',
    url: baseURL,
    // 개발자의 .env.local이 있어도 빈 브라우저 저장소로만 검증한다.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
  },
});
