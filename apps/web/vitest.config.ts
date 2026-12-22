import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.{ts,tsx}'],
    environment: 'node',
    // next-intl 4 is ESM only and imports `next/navigation` without an extension: Vite has to resolve it (next-intl docs)
    server: { deps: { inline: ['next-intl'] } },
  },
  resolve: { alias: { '@': resolve(__dirname, 'src') } },
});
