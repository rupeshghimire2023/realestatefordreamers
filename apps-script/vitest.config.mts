import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests for the Google Apps Script code: `npm run test:apps-script`.
// The .gs files run in a Node sandbox with small stand-ins for Google's services.
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    include: ['apps-script/**/*.test.mts'],
    environment: 'node',
    env: { TZ: 'America/New_York' }
  }
});
