import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as contracts from '../src/index.ts';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '../src');

describe('@travel-budget/contracts platform independence and public surface', () => {
  it('preserves v2 UTC timestamp precision and rejects local, offset and impossible dates', () => {
    for (const value of ['2024-02-29T23:59Z', '2024-02-29T23:59:00Z', '2024-02-29T23:59:00.123Z']) {
      assert.equal(contracts.utcTimestampSchema.parse(value), value);
    }
    for (const value of [
      '2025-02-29T23:59Z',
      '2024-02-29T23:59',
      '2024-02-29T23:59+08:00',
      '2024-02-29T23:59:60Z',
    ]) {
      assert.equal(contracts.utcTimestampSchema.safeParse(value).success, false);
    }
  });

  it('keeps one shared category per quick item and covers every ledger category', () => {
    const all = [...contracts.quickExpenseItems, ...contracts.travelExpenseItems];
    assert.equal(new Set(all.map(([item]) => item)).size, all.length);
    assert.deepEqual(
      new Set(all.map(([, category]) => category)),
      new Set(contracts.expenseCategories)
    );
    for (const [item, category] of all) {
      assert.ok(contracts.expenseCategorySchema.safeParse(category).success);
      assert.ok(!contracts.expenseCategorySchema.safeParse(item).success);
    }
  });

  it('bounds personal report windows, offsets and estimates, without shifting ledger dates', () => {
    const time = Date.parse('2026-12-31T16:30:00Z');
    assert.equal(contracts.localReportDay(time, 480), '2027-01-01');
    assert.equal(contracts.localReportDay(time, -720), '2026-12-31');
    assert.equal(contracts.parseOffsetParameter('480'), 480);
    assert.equal(contracts.parseOffsetParameter('-730'), undefined);
    assert.deepEqual(contracts.spendingPreset('year', '2024-02-29'), {
      startDate: '2024-01-01',
      endDate: '2024-02-29',
    });
    assert.deepEqual(contracts.previousYearRange('2024-02-29', '2024-03-01', '2024-03-01'), {
      startDate: '2023-02-28',
      endDate: '2023-03-01',
    });
    assert.equal(contracts.previousYearRange('2024-02-01', '2025-02-01', '2025-02-01'), null);
    assert.equal(contracts.previousYearRange('2024-02-01', '2024-02-29', '2024-02-28'), null);
    assert.equal(
      contracts.spendingQuery.safeParse({ startDate: '2024-02-30', endDate: '2024-03-01' }).success,
      false
    );
    assert.equal(
      contracts.spendingPageQuery.safeParse({
        displayCurrency: 'TWD',
        ratesAsOf: 1,
        actor: 'other',
      }).success,
      false
    );
  });
  it('bounds card estimate batches and rejects unrelated amounts or fractional cents', () => {
    const tripId = 'a'.repeat(24);
    const item = {
      tripId,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      mySpent: 100,
      displayAmount: 3.13,
    };
    const response = (row: unknown) =>
      contracts.tripShareEstimatesSchema.safeParse({ displayCurrency: 'USD', items: [row] });
    assert.equal(response(item).success, true);
    assert.equal(response({ ...item, myBalance: 10 }).success, false);
    assert.equal(response({ ...item, displayAmount: 3.125 }).success, false);
    assert.equal(contracts.tripEstimateIds.safeParse([]).success, false);
    assert.equal(contracts.tripEstimateIds.safeParse(Array(51).fill(tripId)).success, false);
  });
  it('isolates account display currency from the existing strict profile', () => {
    const value = { preferredCurrency: 'JPY' };
    assert.deepEqual(contracts.currencyPreferenceSchema.parse(value), value);
    for (const bad of [{}, { ...value, id: 'someone-else' }, { preferredCurrency: 'usd' }]) {
      assert.equal(contracts.currencyPreferenceSchema.safeParse(bad).success, false);
    }
    assert.equal(
      contracts.accountProfileSchema.safeParse({
        id: 'a'.repeat(24),
        username: 'me',
        displayName: 'Me',
        email: 'me@example.invalid',
        ...value,
      }).success,
      false
    );
  });

  it('keeps every src/*.ts module free of server, framework, DOM, and Node I/O dependencies', () => {
    const files = readdirSync(srcDir)
      .filter((name) => name.endsWith('.ts'))
      .sort();
    assert.ok(files.length >= 8, 'Expected split domain modules in packages/contracts/src');

    for (const file of files) {
      const content = readFileSync(join(srcDir, file), 'utf8');
      const specifiers = [
        ...content.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g),
      ].map((m) => m[1]);
      for (const spec of specifiers) {
        assert.ok(
          spec === 'zod' || (spec.startsWith('./') && spec.endsWith('.ts')),
          `${file} has disallowed import specifier "${spec}"`
        );
      }
      assert.doesNotMatch(
        content,
        /\b(process\.env|window|document|localStorage|IndexedDB)\b/,
        `${file} must remain platform-independent`
      );
    }
  });

  it('preserves all public contract exports without leaking internal helper schemas', () => {
    const exported = new Set(Object.keys(contracts));
    for (const required of [
      'idSchema',
      'dateSchema',
      'loginInput',
      'registerInput',
      'userSchema',
      'tripSchema',
      'tripsV2Schema',
      'expenseCreateV2Input',
      'expenseUpdateV2Input',
      'mutationRequestV2Schema',
      'itineraryActivityTiming',
      'itineraryContinuations',
      'COMMON_CURRENCY_CODES',
      'CURRENCY_SYMBOLS',
      'formatLedgerAmount',
      'v2Schemas',
    ]) {
      assert.ok(exported.has(required), `Missing public export "${required}"`);
    }
    for (const internal of [
      'centAmount',
      'centShare',
      'noDuplicates',
      'mutationIdentity',
      'ledgerFields',
      'ledgerInputFields',
      'validBaseRate',
      'originalShare',
    ]) {
      assert.ok(!exported.has(internal), `Internal helper "${internal}" leaked on barrel`);
    }
  });
});

describe('shared pure domain helpers in @travel-budget/contracts', () => {
  it('formats ledger amounts with cent precision and suppresses negative zero', () => {
    assert.equal(contracts.formatLedgerAmount(0, 'TWD', 'zh-TW'), 'NT$0');
    assert.equal(contracts.formatLedgerAmount(-0, 'TWD', 'zh-TW'), 'NT$0');
    assert.equal(contracts.formatLedgerAmount(-0.004, 'TWD', 'zh-TW'), 'NT$0');
    assert.equal(contracts.formatLedgerAmount(-0.004, 'KRW', 'en-US'), 'KRW 0');
    assert.equal(contracts.formatLedgerAmount(-0.006, 'USD', 'en-US'), '-$0.01');
    assert.equal(contracts.formatLedgerAmount(33.34, 'JPY', 'ja-JP'), '¥33.34');
    assert.equal(contracts.formatLedgerAmount(12500, 'KRW', 'en-US'), 'KRW 12,500');
  });

  it('counts UTF-8 byte lengths accurately across ASCII, CJK, and astral code points', () => {
    assert.equal(contracts.passwordBytes('abc123'), 6);
    assert.equal(contracts.passwordBytes('中'.repeat(24)), 72);
    assert.equal(contracts.passwordBytes('🙂'), 4);
  });

  it('requires 12 code points for new passwords only and preserves exact legacy credentials', () => {
    const email = 'test@example.invalid';
    const username = 'tester';
    const current_password = 'old123';
    assert.equal(
      contracts.loginInput.parse({ username, password: current_password }).password,
      current_password
    );
    for (const value of [
      'old123',
      'a'.repeat(11),
      '🙂'.repeat(11),
      '中'.repeat(25),
      '🙂'.repeat(19),
      'b'.repeat(73),
    ]) {
      assert.equal(
        contracts.registerInput.safeParse({
          email,
          username,
          display_name: 'Alice',
          password: value,
        }).success,
        false
      );
      assert.equal(
        contracts.passwordChangeInput.safeParse({ current_password, new_password: value }).success,
        false
      );
      assert.equal(
        contracts.passwordResetInput.safeParse({ email, code: '000007', new_password: value })
          .success,
        false
      );
    }
    for (const value of [
      ' 1234567890 ',
      '🙂'.repeat(12),
      '中'.repeat(24),
      '🙂'.repeat(18),
      'a'.repeat(72),
    ]) {
      assert.equal(
        contracts.registerInput.parse({ email, username, display_name: 'Alice', password: value })
          .password,
        value
      );
      assert.equal(
        contracts.passwordChangeInput.parse({ current_password, new_password: value }).new_password,
        value
      );
      assert.equal(
        contracts.passwordResetInput.parse({ email, code: '000007', new_password: value })
          .new_password,
        value
      );
    }
  });

  it('validates cent-grid amounts and projects forward cross-day continuations', () => {
    assert.equal(contracts.isPositiveCentAmount(0.01), true);
    assert.equal(contracts.isPositiveCentAmount(0), false);
    assert.equal(contracts.isPositiveCentAmount(33.345), false);
    assert.equal(contracts.isCentShare(0), true);

    const timing = contracts.itineraryActivityTiming({
      startDate: '2026-10-01',
      dayNumber: 1,
      time: '23:30',
      endTime: '06:15',
      endDayOffset: 1,
    });
    assert.equal(timing.startDate, '2026-10-01');
    assert.equal(timing.endDate, '2026-10-02');
    assert.equal(timing.forwardCrossDay, true);

    const continuations = contracts.itineraryContinuations([
      {
        id: 'd1',
        dayNumber: 1,
        activities: [
          { id: 'a1', title: 'Night bus', type: 'transport', endDayOffset: 1, endTime: '06:15' },
        ],
      },
      { id: 'd2', dayNumber: 2, activities: [] },
    ]);
    assert.equal(continuations.get('d2')?.length, 1);
    assert.equal(continuations.get('d2')?.[0].isEndDay, true);
  });
});
