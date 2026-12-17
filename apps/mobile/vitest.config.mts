import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  // Mirrors the `@/*` path in tsconfig so modules under test can keep their app imports.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { environment: 'node', setupFiles: ['./test/nativeSvg.ts'], include: ['src/**/*.test.ts'] },
});
