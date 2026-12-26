import messages from '@/i18n/messages/en.json';
import { describe, it, expect } from 'vitest';
import { escapeCsvField, toCsv } from '@/lib/exporters/csv';
import { exportItinerary, type ItineraryLabels } from '@/lib/exporters/itinerary';
import { exportExpenses, type ExpenseLabels } from '@/lib/exporters/expenses';
import {
  exportSettlement,
  type SettlementLabels,
  type SettlementExportData,
} from '@/lib/exporters/settlement';
import type { ItineraryDay, Expense } from '@/types';

const BOM = '﻿';

describe('csv helper', () => {
  it('leaves plain fields untouched', () => {
    expect(escapeCsvField('hello')).toBe('hello');
    expect(escapeCsvField(42)).toBe('42');
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(undefined)).toBe('');
  });

  it('quotes and escapes fields with comma, quote, or newline', () => {
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('joins rows with CRLF and prepends a BOM', () => {
    const csv = toCsv(['a', 'b'], [[1, 2]]);
    expect(csv).toBe(`${BOM}a,b\r\n1,2`);
  });
});

const itineraryLabels: ItineraryLabels = {
  heading: 'Itinerary',
  timing: messages.itinerary.timing,
  activityColumn: 'Activity',
  startColumn: 'Start date / time',
  endColumn: 'End date / time',
  day: (n) => `Day ${n}`,
  travel: (key: string) => key,
  columns: {
    day: 'Day',
    title: 'Title',
    content: 'Content',
    date: 'Date',
    dayLocation: 'Place',
    type: 'Type',
    location: 'Activity place',
    travel: 'Travel',
    note: 'Note',
    confirmation: 'Code',
  },
};

const days: ItineraryDay[] = [
  {
    id: '1',
    trip_id: 't',
    day_number: 1,
    revision: 0,
    title: 'Osaka',
    content: 'Arrive\nCheck in',
    location: null,
    activities: [],
    created_at: '',
    updated_at: '',
  },
  {
    id: '2',
    trip_id: 't',
    day_number: 2,
    revision: 0,
    title: 'Kyoto',
    content: '',
    location: null,
    activities: [],
    created_at: '',
    updated_at: '',
  },
];

describe('exportItinerary', () => {
  it('keeps a prefilled title in raw exports without printing the same heading twice', () => {
    const title = 'Day 1 · 2028-02-29';
    const tripDays = [{ ...days[0], title }];
    const labels = { ...itineraryLabels, startDate: '2028-02-29' };
    const { content } = exportItinerary(tripDays, 'markdown', labels);
    expect(content).toContain('## Day 1\n');
    expect(content.match(/2028-02-29/g)).toHaveLength(1);
    for (const format of ['csv', 'json'] as const) {
      expect(exportItinerary(tripDays, format, labels).content).toContain(title);
    }
  });

  it('renders markdown with day headings and content', () => {
    const { content, extension } = exportItinerary(days, 'markdown', itineraryLabels);
    expect(extension).toBe('md');
    expect(content).toContain('# Itinerary');
    expect(content).toContain('## Day 1 — Osaka');
    expect(content).toContain('Arrive\nCheck in');
    expect(content).toContain('## Day 2 — Kyoto');
  });

  it('renders csv with a header row', () => {
    const { content, extension } = exportItinerary(days, 'csv', itineraryLabels);
    expect(extension).toBe('csv');
    expect(content.startsWith(BOM)).toBe(true);
    expect(content).toContain('Day,Title,Content');
    // multiline content must be quoted
    expect(content).toContain('"Arrive\nCheck in"');
  });

  it('renders json round-trippable to the original data', () => {
    const { content } = exportItinerary(days, 'json', itineraryLabels);
    expect(JSON.parse(content)).toEqual(days);
  });

  it('renders activities as markdown list items, ordered by time', () => {
    const withActivities: ItineraryDay[] = [
      {
        ...days[0],
        activities: [
          {
            id: 'a2',
            revision: 0,
            time: '12:30',
            end_time: null,
            title: 'Lunch',
            type: 'food',
            location: null,
            note: '',
            confirmation_code: '',
            attachments: [],
          },
          {
            id: 'a1',
            revision: 0,
            time: '09:00',
            end_time: null,
            title: 'Castle',
            type: 'sightseeing',
            location: null,
            note: '',
            confirmation_code: '',
            attachments: [],
          },
        ],
      },
    ];
    const { content } = exportItinerary(withActivities, 'markdown', {
      ...itineraryLabels,
      activityTypes: { food: 'Food', sightseeing: 'Sightseeing' },
    });
    expect(content).toContain('Day 1 09:00 · **Castle** · (Sightseeing)');
    expect(content).toContain('Day 1 12:30 · **Lunch** · (Food)');
    // 09:00 activity must come before 12:30
    expect(content.indexOf('Castle')).toBeLessThan(content.indexOf('Lunch'));
  });
});

const expenseLabels: ExpenseLabels = {
  heading: 'Expenses',
  total: 'Total',
  unavailable: 'Unknown',
  day: (n) => 'Day ' + n,
  columns: {
    date: 'Date',
    description: 'Description',
    category: 'Category',
    payer: 'Payer',
    amountTwd: 'Amount',
    originalAmount: 'Original',
    currency: 'Currency',
    rate: 'Rate',
    splits: 'Splits',
    tags: 'Tags',
    days: 'Allocated days',
    activity: 'Activity',
  },
  category: (key) => key.toUpperCase(),
};

const expenses: Expense[] = [
  {
    id: 'e1',
    trip_id: 't',
    payer_id: 'u1',
    payer_name: 'Alice',
    amount: 300,
    original_amount: 1500,
    currency: 'JPY',
    exchange_rate: 0.2,
    description: 'Lunch, with tax',
    category: 'food',
    date: '2026-06-01T08:00:00.000Z',
    created_at: '',
    splits: [
      { user_id: 'u1', username: 'alice', display_name: 'Alice', share_amount: 150 },
      { user_id: 'u2', username: 'bob', display_name: 'Bob', share_amount: 150 },
    ],
    attachments: [],
    itinerary_day_ids: [],
    tags: [],
  },
];

describe('exportExpenses', () => {
  it('renders a markdown table with a total and escaped pipes', () => {
    const withPipe: Expense[] = [{ ...expenses[0], description: 'a | b' }];
    const { content } = exportExpenses(withPipe, 'markdown', expenseLabels);
    expect(content).toContain('| Date | Description |');
    expect(content).toContain('a \\| b');
    expect(content).toContain('**Total: 300.00 TWD**');
  });

  it('renders csv with localized category and quoted comma field', () => {
    const { content } = exportExpenses(expenses, 'csv', expenseLabels);
    expect(content).toContain('FOOD');
    expect(content).toContain('"Lunch, with tax"');
    expect(content).toContain('2026-06-01');
    expect(content).toContain('Alice: 150; Bob: 150');
  });

  it('renders json round-trippable to the original data', () => {
    const { content } = exportExpenses(expenses, 'json', expenseLabels);
    expect(JSON.parse(content)).toEqual({
      version: 2,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      expenses: expenses.map((e) => ({ ...e, ledger: { baseCurrency: 'TWD', moneyScale: 2 } })),
    });
  });
});

const settlementLabels: SettlementLabels = {
  heading: 'Settlement',
  totalExpenses: 'Total',
  balancesHeading: 'Balances',
  paymentsHeading: 'Recorded transfers',
  transfersHeading: 'Transfers',
  noTransfers: 'All settled',
  columns: {
    member: 'Member',
    paid: 'Paid',
    owed: 'Owed',
    balance: 'Balance',
    kind: 'Type',
    from: 'From',
    to: 'To',
    recordedAt: 'Recorded at',
  },
};

const settlement: SettlementExportData = {
  balances: [
    { userId: 'u1', username: 'Alice', totalPaid: 300, totalOwed: 150, balance: 150 },
    { userId: 'u2', username: 'Bob', totalPaid: 0, totalOwed: 150, balance: -150 },
  ],
  transactions: [{ from: 'Bob', to: 'Alice', amount: 150 }],
  totalExpenses: 300,
};

describe('exportSettlement', () => {
  it('renders markdown with balances and transfers', () => {
    const { content } = exportSettlement(settlement, 'markdown', settlementLabels);
    expect(content).toContain('**Total: 300.00 TWD**');
    expect(content).toContain('| Alice | 300 | 150 | 150 |');
    expect(content).toContain('- Bob → Alice: 150');
  });

  it('shows the no-transfers message when settled', () => {
    const { content } = exportSettlement(
      { ...settlement, transactions: [] },
      'markdown',
      settlementLabels
    );
    expect(content).toContain('All settled');
  });

  it('renders csv of balances', () => {
    const { content } = exportSettlement(settlement, 'csv', settlementLabels);
    expect(content).toContain('Member,Paid (TWD),Owed (TWD),Balance (TWD)');
    expect(content).toContain('Bob,0,150,-150');
  });

  it('renders json round-trippable to the original data', () => {
    const { content } = exportSettlement(settlement, 'json', settlementLabels);
    expect(JSON.parse(content)).toEqual({
      ...settlement,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
    });
  });
});

it('exports legacy split remainders consistently in every format', () => {
  const legacy = {
    ...expenses[0],
    amount: 30.25,
    splits: [
      { user_id: 'a', username: 'a', display_name: 'A', share_amount: 15.125 },
      { user_id: 'b', username: 'b', display_name: 'B', share_amount: 15.125 },
    ],
  };
  for (const format of ['markdown', 'csv'] as const) {
    const { content } = exportExpenses([legacy], format, expenseLabels);
    expect(content).toContain('A: 15.13; B: 15.12');
    expect(content).toContain('30.25');
  }
  const [row] = JSON.parse(exportExpenses([legacy], 'json', expenseLabels).content).expenses;
  expect(row.splits.map((s: { share_amount: number }) => s.share_amount)).toEqual([15.13, 15.12]);
  expect(legacy.splits[0].share_amount).toBe(15.125);
});

describe('export fidelity and disclosure', () => {
  const ticket: ItineraryDay = {
    ...days[0],
    location: { name: 'Kyoto', display_name: 'Kyoto, JP', lat: 35, lon: 135 },
    activities: [
      {
        id: 'stop',
        revision: 1,
        time: '00:10',
        end_time: '05:30',
        end_day_offset: 1,
        title: 'Night train',
        type: 'ground_transport',
        location: null,
        location_name: 'Central station',
        travel_time: { mode: 'walk', minutes: 25 },
        note: 'PNR in free text',
        confirmation_code: 'PRIVATE-CODE',
        attachments: [{ key: 'ticket-secret', content_type: 'application/pdf', size: 88 }],
      },
    ],
  };
  const labels: ItineraryLabels = {
    ...itineraryLabels,
    startDate: '2028-02-29',
    activityTypes: { ground_transport: 'Ground transport' },
    travel: (key, values) => {
      if (key === 'minutes') return values?.minutes + ' min';
      if (key === 'depart') return 'Leave by ' + values?.time;
      if (key === 'yesterday') return 'previous day ' + values?.time;
      return key;
    },
  };
  const options = {
    dayIds: [ticket.id],
    includeNotes: false,
    includeConfirmation: true,
    includeActivityNotes: false,
  };

  it.each(['markdown', 'csv', 'json'] as const)(
    'keeps codes, attachment keys and old codes in notes out of default %s',
    (format) => {
      const build = (member: boolean, includeActivityNotes = false) =>
        exportItinerary(
          [ticket, days[1]],
          format,
          labels,
          { ...options, includeActivityNotes },
          member
        ).content;
      const standard = exportItinerary([ticket], format, labels).content;
      expect(standard).not.toMatch(/PRIVATE-CODE|PNR in free text|ticket-secret/);
      expect(standard).toContain('Arrive');
      expect(build(false)).not.toMatch(/PRIVATE-CODE|ticket-secret|Arrive/);
      expect(build(true)).toContain('PRIVATE-CODE');
      expect(build(true)).not.toMatch(/PNR in free text|ticket-secret|Arrive/);
      expect(build(true, true)).toContain('PNR in free text');
      expect(ticket.activities[0].attachments).toHaveLength(1);
      if (format === 'json') {
        expect(JSON.parse(build(true))).toEqual([
          {
            ...ticket,
            content: '',
            activities: [{ ...ticket.activities[0], note: '', attachments: [] }],
          },
        ]);
      } else {
        for (const term of [
          '2028-02-29',
          '2028-03-01',
          'Kyoto',
          'Ground transport',
          'Central station',
          'walk 25 min · Leave by previous day 23:45',
        ]) {
          expect(standard).toContain(term);
        }
        expect(build(true).match(/Night train/g)).toHaveLength(1);
      }
    }
  );

  it('emits a rectangular CSV even on days without activities, and rejects removed days', () => {
    const file = exportItinerary(
      [days[1], ticket],
      'csv',
      labels,
      { ...options, dayIds: ['1', '2'] },
      false
    );
    const rows = file.content.split('\r\n').map((line) => line.split(','));
    expect(rows.map((row) => row.length)).toEqual([13, 13, 13]);
    expect(rows[1][3]).toBe('Night train');
    expect(rows[2][6]).toBe('2028-03-01');
    expect(() => exportItinerary([days[1]], 'json', labels, options)).toThrow(
      'EXPORT_SELECTION_CHANGED'
    );
  });

  it('protects spreadsheet text cells without converting negative numeric balances to text', () => {
    for (const field of [
      '=1+1',
      '  +7',
      '-42',
      '@SUM',
      '\tvalue',
      '\n=2',
      '＝1',
      '＋2',
      '－3',
      '＠4',
    ]) {
      expect(escapeCsvField(field).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(escapeCsvField(-42)).toBe('-42');
    expect(escapeCsvField('9-5')).toBe('9-5');
  });

  it('distinguishes the allocated dates from the linked stop and never exports receipt keys', () => {
    const row = {
      ...expenses[0],
      date: '2026-06-01T00:01:00+08:00',
      itinerary_day_ids: ['2', '1'],
      activity_id: 'stop',
      attachments: [{ key: 'receipt-secret', content_type: 'image/jpeg', size: 23 }],
    };
    for (const format of ['markdown', 'csv'] as const) {
      const out = exportExpenses([row], format, expenseLabels, 'TWD', [ticket, days[1]]).content;
      expect(out).toContain('2026-06-01');
      expect(out).toContain('Day 2 — Kyoto / Day 1 — Osaka');
      expect(out).toContain('Day 1 — Night train');
      expect(out).not.toMatch(/receipt-secret|ticket-secret|PRIVATE-CODE|PNR/);
    }
    const json = JSON.parse(exportExpenses([row], 'json', expenseLabels).content);
    expect(json.expenses[0]).toMatchObject({
      itinerary_day_ids: ['2', '1'],
      activity_id: 'stop',
      attachments: [],
    });
    expect(row.attachments).toHaveLength(1);
  });

  it('keeps recorded payments distinct from suggestions and the expense total', () => {
    const payment = {
      fromName: 'Bob',
      toName: 'Alice',
      amount: 50,
      createdAt: '2028-02-29T12:03:04Z',
      note: 'private',
      id: 'internal',
    };
    const data = {
      ...settlement,
      payments: [payment],
      transactions: [{ from: 'Bob', to: 'Alice', amount: 100 }],
      balances: settlement.balances.map((b) => ({ ...b, balance: b.balance > 0 ? 100 : -100 })),
    };
    const csv = exportSettlement(data, 'csv', settlementLabels).content;
    expect(csv).toContain('Bob,0,150,-100,Balances');
    expect(csv).toContain('Transfers,Bob,Alice,100,,');
    expect(csv).toContain('Recorded transfers,Bob,Alice,,50,2028-02-29T12:03:04Z');
    expect(csv.split('\r\n').every((row) => row.split(',').length === 10)).toBe(true);
    const md = exportSettlement(
      { ...data, transactions: [] },
      'markdown',
      settlementLabels
    ).content;
    expect(md).toContain('All settled');
    expect(md).toContain('Bob → Alice: 50.00 TWD');
    expect(md).toContain('**Total: 300.00 TWD**');
    const json = exportSettlement(data, 'json', settlementLabels).content;
    expect(JSON.parse(json).payments[0]).toMatchObject({
      amount: 50,
      createdAt: payment.createdAt,
    });
    expect([csv, md, json].join(' ')).not.toMatch(/private|internal/);
    expect(() =>
      exportSettlement(
        { ...data, payments: [{ ...payment, ledger: { baseCurrency: 'EUR', moneyScale: 2 } }] },
        'json',
        settlementLabels
      )
    ).toThrow('LEDGER_CURRENCY_MISMATCH');
  });
});
