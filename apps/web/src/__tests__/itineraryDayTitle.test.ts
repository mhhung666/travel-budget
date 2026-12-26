import { expect, it } from 'vitest';
import { dayHeading } from '@/lib/itineraryDayTitle';

it.each(['第 1 天', 'Day 1', '1日目'])(
  'combines %s with dates and custom names only once',
  (label) => {
    const date = '2028-02-29';
    const title = label + ' · ' + date;
    expect(dayHeading(label, label)).toBe(label);
    expect(dayHeading(label, title)).toBe(title);
    expect(dayHeading(label, title, date)).toBe(title);
    expect(dayHeading(label, 'Morning walk', date)).toBe(title + ' · Morning walk');
    expect(dayHeading(label, title + ' (tentative)')).toBe(title + ' (tentative)');
  }
);

it('does not discard a different day, an old date, or a similar title', () => {
  expect(dayHeading('Day 1', 'Day 10 · Ferry')).toBe('Day 1 · Day 10 · Ferry');
  expect(dayHeading('Day 1', 'Day 1 · 2028-02-29', '2028-03-01')).toBe(
    'Day 1 · 2028-03-01 · 2028-02-29'
  );
});
