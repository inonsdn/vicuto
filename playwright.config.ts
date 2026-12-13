import { defineConfig } from '@playwright/test';

// E2E_PROD=1 runs the tests against the production build (vite build + preview), like the deployed site.
const prod = !!process.env.E2E_PROD;
const port = prod ? 5180 : 5179;

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://localhost:${port}`,
    channel: 'chrome',
    viewport: { width: 1440, height: 1000 },
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: {
    command: prod ? `npx vite build && npx vite preview --port ${port} --strictPort` : `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !prod,
    timeout: 120_000,
  },
});
