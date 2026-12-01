// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMMON_CURRENCY_CODES as CONTRACT_COMMON_CODES,
  CURRENCY_SYMBOLS,
  formatLedgerAmount,
} from '@travel-budget/contracts';
import { COMMON_CURRENCY_CODES, formatCurrency, getCurrencySymbol } from '@/constants/currencies';
import { ROUTES } from '@/constants/routes';

const srcRoot = join(process.cwd(), 'src');

const SERVER_ONLY_IMPORT =
  /from\s+['"](?:(?:mongoose|resend|web-push|bcryptjs|jose)(?:\/[^'"]*)?|@aws-sdk\/[^'"]*|node:[^'"]*|@\/models(?:\/[^'"]*)?|@\/lib\/(?:mongodb|auth|env|permissions|storage|email|push|webpush|tripWriteTransaction|tripEntry|expenseCreate|expenseMaintenance|paymentWrite|webSettingsWrite|accountEntry|accountPassword|accountEmail|publicTripReads|publicMemberClaims|withPublicTrip|mobile\/[^'"]*))['"]/;

describe('Web currency formatting and shared contract parity', () => {
  it('suppresses negative zero for -0 and sub-cent negative values across featured and ISO currencies', () => {
    expect(formatCurrency(0, 'TWD', 'zh')).toBe('NT$0');
    expect(formatCurrency(-0, 'TWD', 'zh')).toBe('NT$0');
    expect(formatCurrency(-0.004, 'TWD', 'zh')).toBe('NT$0');
    expect(formatCurrency(-0.004, 'JPY', 'jp')).toBe('¥0');
    expect(formatCurrency(-0.004, 'KRW', 'en')).toBe('KRW 0');
    expect(formatCurrency(-0.006, 'USD', 'en')).toBe('-$0.01');
    expect(formatCurrency(33.34, 'JPY', 'jp')).toBe(formatLedgerAmount(33.34, 'JPY', 'ja'));
    expect(COMMON_CURRENCY_CODES).toBe(CONTRACT_COMMON_CODES);
    expect(getCurrencySymbol('TWD')).toBe(CURRENCY_SYMBOLS.TWD);
    expect(getCurrencySymbol('KRW')).toBe('KRW');
  });
});

describe('dead DTO and legacy REST route removal', () => {
  it('removes unreferenced src/types/api DTOs and retired /api/auth + /api/trips route constants', () => {
    expect(existsSync(join(srcRoot, 'types/api'))).toBe(false);
    expect(Object.keys(ROUTES.API).sort()).toEqual([
      'EXCHANGE_RATES',
      'PUBLIC_ALBUM',
      'PUBLIC_COLLECTIONS',
      'PUBLIC_MAP',
      'PUBLIC_WRAPPED',
    ]);
  });
});

describe('client-component server-module boundary guard', () => {
  it('prevents every "use client" module in src/ from importing server-only libraries or DB modules', () => {
    const files = readdirSync(srcRoot, { recursive: true, encoding: 'utf8' }).filter(
      (file) =>
        /\.(ts|tsx)$/.test(file) && !file.startsWith('__tests__') && !file.startsWith('test/')
    );
    let clientFileCount = 0;
    for (const rel of files) {
      const content = readFileSync(join(srcRoot, rel), 'utf8');
      const firstStatement = content
        .replace(/^\uFEFF/, '')
        .replace(/^(?:\s*\/\/[^\n]*\n|\s*\/\*[\s\S]*?\*\/\s*)*/, '')
        .trimStart();
      if (!firstStatement.startsWith("'use client'") && !firstStatement.startsWith('"use client"'))
        continue;
      clientFileCount++;
      expect(content, `${rel} must not import server-only modules`).not.toMatch(SERVER_ONLY_IMPORT);
    }
    expect(clientFileCount).toBeGreaterThan(20);
  });
});
