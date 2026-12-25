import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { AssistantActivityChanges } from '@/components/settings/AssistantActivityChanges';
import { AssistantTime } from '@/components/settings/AssistantTime';
import type { ActivityChange } from '@/lib/mcp/activityChanges';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';

vi.unmock('next-intl');
afterEach(cleanup);

it.each([
  ['zh', zh],
  ['zh-CN', cn],
  ['en', en],
  ['jp', jp],
] as const)(
  'renders readable history values and hides unfamiliar fields in %s',
  (locale, messages) => {
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Taipei">
        <AssistantActivityChanges
          source="ledger"
          changes={
            [
              { field: 'category', before: 'food', after: 'transportation' },
              { field: 'original_amount', before: null, after: 550, unit: 'JPY' },
              { field: 'activity', before: null, after: 'Day 2 · Express · 9a54bf' },
              { field: 'itineraryDays', before: null, after: 'Day 1 · Kyoto, Day 2 · Nara' },
              {
                field: 'privateField',
                before: null,
                after: 'unreadable value',
                label: 'private label',
              },
              { field: 'categoryBudget', label: 'unknown_category', before: 30, after: 90 },
            ] as ActivityChange[]
          }
        />
        <AssistantActivityChanges
          source="note"
          changes={[
            { field: 'notePinned', before: 0, after: 1 },
            { field: 'noteText', before: null, after: 'Day 2 · Personal text · abcdef' },
          ]}
        />
        <AssistantActivityChanges
          source="checklist"
          changes={[{ field: 'checklistItem', label: 'Water', before: '○', after: '✓' }]}
        />
        <AssistantActivityChanges
          source="itinerary"
          changes={[
            { field: 'activity', before: null, after: 'Bus', afterType: 'unknown_type' },
            {
              field: 'ticketsChanged',
              label: 'Tokyo',
              before: null,
              after: null,
              summaryOnly: true,
            },
          ]}
        />
      </NextIntlClientProvider>
    );
    const { activity, note } = messages.assistants;
    for (const value of [
      activity.fields.originalAmount,
      'JPY 550',
      messages.category.food,
      messages.category.transportation,
      note.pinnedOn,
      note.pinnedOff,
      activity.itemComplete,
      activity.itemIncomplete,
      activity.otherChange,
      'Day 2 · Personal text · abcdef',
    ])
      expect(screen.getByText(value)).toBeVisible();
    const day = (n: number) => messages.itinerary.dayLabel.replace('{dayNumber}', String(n));
    expect(screen.getByText(day(2) + ' · Express')).toBeVisible();
    expect(screen.getByText(day(1) + ' · Kyoto, ' + day(2) + ' · Nara')).toBeVisible();
    expect(container.textContent).toContain(activity.fields.ticketsChanged + ' · Tokyo');
    expect(container.textContent).not.toMatch(
      /original_amount|9a54bf|privateField|unreadable value|private label|unknown_|assistants\.|activities\.types\./
    );
  }
);

it('distinguishes a changed activity with the same title after removing the generated identifier', () => {
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <AssistantActivityChanges
        source="ledger"
        changes={[
          {
            field: 'activity',
            before: 'Day 1 · Coffee · 111aaa',
            after: 'Day 1 · Coffee · 222bbb',
          },
        ]}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(zh.assistants.activity.sameNamedActivity)).toBeVisible();
  expect(screen.getAllByText('第 1 天 · Coffee')).toHaveLength(2);
});

it('hydrates a stable server timestamp before applying the browser time zone', async () => {
  const value = '2026-12-25T17:18:33.000Z';
  const app = (
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="UTC">
      <AssistantTime value={value} />
    </NextIntlClientProvider>
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app);
  expect(container.textContent).toBe('2026-12-25 17:18 UTC');
  const error = vi.fn();
  let root!: Root;
  try {
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError: error });
    });
    expect(error).not.toHaveBeenCalled();
    expect(container.querySelector('time')).toHaveAttribute('datetime', value);
    expect(container.textContent).not.toBe('2026-12-25 17:18 UTC');
  } finally {
    await act(async () => root.unmount());
  }
});
