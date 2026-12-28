import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { formatIcuMessage } from './icu';
import { messageCatalogSlices, messages } from './messages';

describe('message catalogs', () => {
  const locales = Object.keys(messages) as (keyof typeof messages)[];
  it('covers the four supported locales', () => {
    expect(locales.sort()).toEqual(['en', 'jp', 'zh', 'zh-CN']);
  });
  it('partitions domain catalog slices without duplicate keys and remains Node-requireable', () => {
    const seen = new Set<string>();
    for (const slice of messageCatalogSlices) {
      for (const key of Object.keys(slice.zh)) {
        expect(seen.has(key), `duplicate catalog key: ${key}`).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBe(Object.keys(messages.zh).length);
    const nodeRequire = createRequire(import.meta.url);
    const loaded = nodeRequire('./messages.ts') as { messages: typeof messages };
    expect(Object.keys(loaded.messages.zh).length).toBe(seen.size);
  });
  it.each(locales)('%s defines every key as non-empty text', (locale) => {
    expect(Object.keys(messages[locale]).sort()).toEqual(Object.keys(messages.zh).sort());
    for (const [key, value] of Object.entries(messages[locale])) {
      expect(value.trim(), `${locale}.${key}`).not.toBe('');
      expect(value, `${locale}.${key} leaks a placeholder`).not.toMatch(/\{\w*\}|TODO|undefined/);
    }
  });
  it('uses distinct wording per language for the new screens', () => {
    for (const key of [
      'expenses',
      'settlement',
      'paidBy',
      'unpaid',
      'addExpense',
      'previewSplit',
      'confirmSave',
      'pendingTitle',
      'checkResult',
      'retrySame',
    ] as const) {
      expect(messages.en[key]).not.toBe(messages.zh[key]);
      expect(messages.jp[key]).not.toBe(messages.en[key]);
    }
  });
  it.each([
    ['zh', '請等待 1 秒', '請等待 12 秒'],
    ['zh-CN', '请等待 1 秒', '请等待 12 秒'],
    ['jp', 'あと1秒お待ちください', 'あと12秒お待ちください'],
    ['en', 'Please wait 1 second', 'Please wait 12 seconds'],
  ] as const)(
    '%s renders the remaining account wait in the correct word order',
    (locale, one, many) => {
      expect(formatIcuMessage(locale, messages[locale].accountWait, { count: 1 })).toBe(one);
      expect(formatIcuMessage(locale, messages[locale].accountWait, { count: 12 })).toBe(many);
    }
  );
  it('formats parameterized ICU messages across locales with caching', () => {
    expect(formatIcuMessage('en', 'Day {n} · {title}', { n: 2, title: 'Flight {A}' })).toBe(
      'Day 2 · Flight {A}'
    );
    expect(formatIcuMessage('jp', 'Day {n} から継続 · {title}', { n: 3, title: 'Hotel' })).toBe(
      'Day 3 から継続 · Hotel'
    );
  });
});
