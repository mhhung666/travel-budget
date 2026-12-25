import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  flightStatuses,
  ticketFieldsFor,
  ticketKinds,
  type Ticket,
} from '@travel-budget/contracts';
import { ticketDetailsMessages } from '@/i18n/ticketDetailsMessages';
import { colors } from '@/theme/tokens';
import { TicketSummary } from './TicketSummary';

const h = vi.hoisted(() => ({
  states: [] as unknown[],
  at: 0,
  width: 390,
  fontScale: 1,
  locale: 'zh' as keyof typeof ticketDetailsMessages,
  copy: vi.fn().mockResolvedValue(true),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = h.at++;
    return [
      h.states[i] ?? initial,
      (next: unknown) => {
        h.states[i] = next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({ View: 'View', useWindowDimensions: () => h }));
vi.mock('@/components/Text', () => ({ Text: 'Text' }));
vi.mock('@/components/ui', () => ({
  Action: 'Action',
  Badge: 'Badge',
  Copy: 'Copy',
  Icon: 'Icon',
  usePalette: () => colors.dark,
}));
vi.mock('@/i18n/useDisplayFormat', () => ({
  useDisplayFormat: () => ({ locale: h.locale, instant: () => '09:29' }),
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: h.copy }));
type Node = ReactElement<{
  children?: ReactNode;
  label?: string;
  onPress?: () => void;
  style?: unknown;
  expanded?: boolean;
}>;
function nodes(value: ReactNode): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!isValidElement(value)) return [];
  const n = value as Node;
  if (typeof n.type === 'function')
    return nodes((n.type as (p: Node['props']) => ReactNode)(n.props));
  return [n, ...nodes(n.props.children)];
}
const tripId = 'f'.repeat(24);
const ticket: Ticket = {
  activityId: 'a'.repeat(24),
  dayNumber: 1,
  date: '2026-12-20',
  title: 'CX489 TPE-HKG',
  type: 'flight',
  time: '10:45',
  endTime: '13:00',
  endDayOffset: 0,
  files: [],
  confirmationCode: 'SECRET-CODE',
  ticketDetails: {
    kind: 'flight',
    fields: {
      gate: 'B4',
      status: 'delayed',
      estimatedDeparture: '2026-12-20T11:05',
      seat: 'SECRET-SEAT',
    },
    sources: [
      {
        url: 'https://air.example/status',
        date: '2026-12-20',
        checkedAt: '2026-12-20T09:29:00+08:00',
        fields: ['gate'],
      },
    ],
  },
};
function render(canSuggest = false, booking = ticket) {
  h.at = 0;
  return nodes(TicketSummary({ ticket: booking, tripId, dayLabel: '2026-12-20', canSuggest }));
}
beforeEach(() => {
  h.states = [];
  h.at = 0;
  h.fontScale = 1;
  h.width = 390;
  h.locale = 'zh';
  h.copy.mockClear();
});

it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
  'shows the reviewed flight in %s and only copies the admin request on demand',
  async (locale) => {
    h.locale = locale;
    const t = ticketDetailsMessages[locale];
    for (const kind of ticketKinds) {
      expect(t[kind]).toBeTruthy();
      expect(t['lookup_' + kind]).toBeTruthy();
      for (const field of ticketFieldsFor(kind)) expect(t['field_' + field]).toBeTruthy();
    }
    for (const status of flightStatuses) expect(t['status_' + status]).toBeTruthy();
    const list = render();
    expect(list.map((n) => n.props.children)).toEqual(
      expect.arrayContaining(['TPE', 'HKG', '10:45', '11:05', t.field_gate, 'B4'])
    );
    expect(list.some((n) => n.props.label === t.delayMinutes.replace('{minutes}', '20'))).toBe(
      true
    );
    expect(list.some((n) => n.props.label === t.muse)).toBe(false);
    expect(render(true, { ...ticket, date: null }).some((n) => n.props.label === t.muse)).toBe(
      false
    );
    render(true).find((n) => n.props.label === t.muse)!.props.onPress!();
    expect(h.copy).not.toHaveBeenCalled();
    await render(true).find((n) => n.props.label === t.copyPrompt)!.props.onPress!();
    const request = h.copy.mock.calls[0][0];
    expect(request).toContain(ticket.activityId);
    expect(request).toContain('propose_itinerary_edits');
    expect(request).not.toMatch(/SECRET|CX489|TPE|HKG/);
  }
);
it.each([
  {
    kind: 'rail',
    fields: { fromStation: 'West', toStation: 'East', trainNumber: '0918', seat: 'SECRET-SEAT' },
  },
  {
    kind: 'attraction',
    fields: {
      attractionName: 'Gallery',
      entrySlot: '14:00–14:30',
      ticketCount: '2',
      ticketType: 'SECRET-TYPE',
    },
  },
  {
    kind: 'restaurant',
    fields: {
      restaurantName: 'Cafe',
      reservationTime: '19:00',
      partySize: '1',
      mealPlan: 'SECRET-MENU',
    },
  },
] as const)(
  'renders $kind with large text and copies only the right lookup instructions',
  async (details) => {
    h.locale = 'en';
    h.width = 320;
    h.fontScale = 2;
    const t = ticketDetailsMessages[h.locale];
    const item: Ticket = { ...ticket, title: 'Visit', type: 'other', ticketDetails: details };
    const list = render(true, item);
    const content = list.map((n) => n.props.children);
    if (details.kind === 'rail') {
      expect(content).toEqual(expect.arrayContaining(['West', 'East', '0918', 'SECRET-SEAT']));
    } else {
      const dining = details.kind === 'restaurant';
      expect(content).toEqual(
        expect.arrayContaining(
          dining ? ['Cafe', '19:00', 'SECRET-MENU'] : ['Gallery', '14:00–14:30', 'SECRET-TYPE']
        )
      );
      expect(list.some((n) => n.props.label === (dining ? '1 guest' : '2 tickets'))).toBe(true);
    }
    list.find((n) => n.props.label === t.muse)!.props.onPress!();
    await render(true, item).find((n) => n.props.label === t.copyPrompt)!.props.onPress!();
    const request = h.copy.mock.calls[0][0];
    expect(request).toContain(t['lookup_' + details.kind]);
    expect(request).not.toMatch(/SECRET|0918|Gallery|19:00/);
  }
);
it('keeps both endpoints at large text sizes and makes sources readable without a network request', () => {
  h.width = 320;
  h.fontScale = 2;
  const list = render();
  expect(list.some((n) => n.props.label?.includes('09:29'))).toBe(true);
  list.find((n) => n.props.label?.includes('09:29'))!.props.onPress!();
  const expanded = render();
  expect(expanded.map((n) => n.props.children)).toEqual(
    expect.arrayContaining(['TPE', 'HKG', 'https://air.example/status'])
  );
  const endpoints = expanded.filter(
    (n) =>
      n.type === 'View' &&
      Array.isArray(n.props.children) &&
      nodes(n.props.children).some((node) => node.props.children === 'TPE')
  );
  expect(
    endpoints.some((n) => (n.props.style as { flexDirection?: string })?.flexDirection === 'column')
  ).toBe(true);
});
