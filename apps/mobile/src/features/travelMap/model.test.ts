import { describe, expect, it } from 'vitest';
import type { MapStopDto, MapTrip } from '@travel-budget/contracts';
import { formatIcuMessage } from '@/i18n/icu';
import { mapMessages } from '@/i18n/mapMessages';
import { makeCards, mapModel, tripYears, visits } from './model';
import { mapRows } from './rows';

const tokyo: MapStopDto = {
  lat: 35.6762,
  lon: 139.6503,
  name: 'Tokyo',
  names: { zh: '東京', 'zh-CN': '东京', jp: '東京' },
  countryCode: 'JP',
  days: 0,
};
const seoul: MapStopDto = { lat: 37.5665, lon: 126.978, name: 'Seoul', countryCode: 'KR', days: 4 };
const past: MapTrip = {
  id: '1'.repeat(24),
  name: 'Private title',
  startDate: '2024-12-30',
  endDate: '2025-01-02',
  planned: false,
  stops: [tokyo, { ...tokyo, days: 3 }],
};
const revisit: MapTrip = {
  ...past,
  id: '2'.repeat(24),
  name: 'Again',
  startDate: '2025-02-12',
  endDate: null,
  stops: [{ ...tokyo, days: 1 }],
};
const plans: MapTrip = {
  ...past,
  id: '3'.repeat(24),
  startDate: '2026-02-01',
  endDate: null,
  stops: [{ ...tokyo, days: 20 }, seoul],
  planned: true,
};
const missing: MapTrip = { ...revisit, id: '4'.repeat(24), stops: [] };
const undated: MapTrip = { ...plans, id: '5'.repeat(24), startDate: null };
const ended: MapTrip = {
  ...past,
  id: '6'.repeat(24),
  startDate: null,
  endDate: '2022-04-01',
  stops: [seoul],
};
const all = [past, revisit, plans, missing, undated, ended];

describe('member travel map', () => {
  it('separates visits from density and repeat destinations from planned returns', () => {
    const model = mapModel(all, 'zh', null, null);
    expect(model.layer).toBe('footprints');
    expect(model.pins).toHaveLength(2);
    expect(model.pins[0]).toMatchObject({ name: '東京', tripIds: [past.id, revisit.id] });
    expect(model.weight(model.pins[0])).toBe(4);
    expect(visits(model.shown, model.pins[0])).toEqual([revisit, past]);
    const result = mapRows(model, [model.pins[0]], 'zh');
    expect(result.detail).toBe('日本 · 重遊 · 共 2 趟旅行');
    expect(result.rows.map((row) => row.target)).toEqual([{ id: revisit.id }, { id: past.id }]);
    expect(mapRows(model, [], 'en').missingHeading).toBe('1 trip without a location');
  });
  it('does not repeat a place name as its country in the list or details', () => {
    const singapore = { lat: 1.29, lon: 103.85, name: 'Singapore', countryCode: 'SG', days: 1 };
    const model = mapModel([{ ...past, stops: [singapore] }], 'en', null, null);
    expect(mapRows(model, [], 'en').rows[0].detail).toBeUndefined();
    const selected = mapRows(model, model.pins, 'en');
    expect(selected.title).toBe('Singapore');
    expect(selected.detail).toBe('1 trip');
  });
  it('counts a cross-year trip once, preserves end-only years and keeps undated plans in All', () => {
    expect(tripYears(all)).toEqual([2026, 2025, 2024, 2022]);
    expect(mapModel(all, 'en', 2025, null).shown).toEqual([past, revisit, missing]);
    expect(mapModel(all, 'en', 2022, null).shown).toEqual([ended]);
    const model = mapModel(all, 'en', 2026, null);
    expect(model.layer).toBe('planned');
    expect(model.shown).toEqual([plans]);
    expect(mapModel(all, 'en', null, 'planned').shown).toEqual([plans, undated]);
    expect(mapModel([undated], 'en', null, null).layer).toBe('planned');
    expect(mapModel([missing, plans], 'en', null, null).layer).toBe('planned');
    expect(mapModel([missing], 'en', null, null).missing).toEqual([missing]);
  });
  it('keeps future and destination-only trips out of density and groups countries by status', () => {
    const visitsOnly = mapModel(
      [revisit, plans, { ...missing, stops: [tokyo] }],
      'en',
      null,
      'density'
    );
    expect(visitsOnly.pins).toHaveLength(1);
    expect(mapRows(visitsOnly, [], 'en').rows[0].badge).toBe('1 itinerary day');
    expect(mapModel(all, 'zh', 2026, 'density').pins).toEqual([]);
    const countries = mapModel([past, plans], 'en', null, 'countries');
    expect(countries.plannedOnly).toEqual(new Set(['KR']));
    expect(countries.countries).toEqual([
      { code: 'JP', keys: ['past/35.68,139.65'], visits: 3, planned: false },
      { code: 'KR', keys: ['plan/37.57,126.98'], visits: 0, planned: true },
    ]);
    const remaining = countries.pins.filter((pin) => pin.countryCode === 'KR');
    expect(mapRows(countries, remaining, 'en').rows[0].target).toEqual({ id: plans.id });
    expect(mapRows(countries, [], 'en').rows.map((r) => r.title)).toEqual(['Japan', 'South Korea']);
  });
  it('retains trip navigation even when a location or region label is unavailable', () => {
    const empty = mapRows(mapModel([missing], 'en', null, null), [], 'en');
    expect(empty.title).toBe('1 trip · 0 places');
    expect(empty.rows[0].target).toEqual({ id: missing.id });
    const other = mapModel(
      [{ ...revisit, stops: [{ ...tokyo, countryCode: 'ZZ' }] }],
      'en',
      null,
      null
    );
    expect(mapRows(other, [], 'en').rows[0].detail).toBe('ZZ');
    expect(mapRows(mapModel([], 'en', null, null), [], 'en').rows).toEqual([]);
  });
  it('limits annual artwork to approximate regions with a known departure and no private data', () => {
    const cards = makeCards([...all, { ...plans, planned: false }], '2025-03-01');
    expect(cards).toEqual([
      { year: 2024, trips: 1, points: [{ lat: 35.5, lon: 139.5 }] },
      { year: 2025, trips: 2, points: [{ lat: 35.5, lon: 139.5 }] },
    ]);
    expect(makeCards([past], '2024-12-30')).toHaveLength(1);
    expect(makeCards([missing, ended, undated, plans], '2025-03-01')).toEqual([]);
  });
  it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
    'localizes places and card strings in %s',
    (locale) => {
      const model = mapModel([past], locale, null, null);
      expect(model.pins[0].name).toBe(tokyo.names?.[locale] || 'Tokyo');
      expect(mapRows(model, [], locale).rows[0].detail).toBe(locale === 'en' ? 'Japan' : '日本');
      for (const pattern of Object.values(mapMessages[locale])) {
        const label = formatIcuMessage(locale, pattern, { count: 1, trips: 1, places: 1 });
        expect(label).not.toMatch(/[{}]/);
      }
    }
  );
});
