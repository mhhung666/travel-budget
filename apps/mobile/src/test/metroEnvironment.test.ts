import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

declare const process: { execPath: string };

it.each([true, false])(
  'applies the dotenv opt-out to Metro modules only when requested (%s)',
  (optOut) => {
    // Load the real config in a fresh process so a cached module cannot hide changes.
    const config = fileURLToPath(new URL('../../metro.config.js', import.meta.url));
    const run = spawnSync(process.execPath, [
      '-e',
      String.raw`
    const assert = require('node:assert/strict');
    if (${optOut}) process.env.EXPO_NO_DOTENV = '1';
    else delete process.env.EXPO_NO_DOTENV;
    const blocks = require(process.argv[1]).resolver.blockList;
    const blocked = path => blocks.some(pattern => pattern.test(path));
    for (const path of [
      '/workspace/apps/mobile/.env', '/workspace/apps/mobile/.env.local',
      '/workspace/apps/mobile/.env.development.local', '.env.development',
      'C:/test/.env.local'.replaceAll('/', String.fromCharCode(92)),
    ]) assert.equal(blocked(path), ${optOut}, path);
    assert.equal(blocked('src/app/index.tsx'),false);
    assert.equal(blocked('src/env.example.ts'),false);
    assert.equal(blocked('src/__tests__/sample.ts'),true);
  `,
      config,
    ]);
    expect(run.status, run.stderr.toString()).toBe(0);
  }
);
