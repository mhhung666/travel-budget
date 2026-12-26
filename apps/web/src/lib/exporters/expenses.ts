import { dayTitleDetail } from '@/lib/itineraryDayTitle';
import { roundMoney, normalizeShares, moneyTotal } from '@/lib/money';
import type { Expense, ItineraryDay } from '@/types';
import { toDateOnly } from '@/lib/itineraryDayTarget';
import { markdownText } from './markdown';
import type { ExportFile, ExportFormat } from './types';
import { FORMAT_META } from './types';
import { toCsv } from './csv';

export interface ExpenseLabels {
  /** 文件主標題，例如「支出明細」 */
  heading: string;
  /** 合計列文字，例如「合計」 */
  total: string;
  day: (number: number) => string;
  unavailable: string;
  columns: {
    date: string;
    description: string;
    category: string;
    payer: string;
    amountTwd: string;
    originalAmount: string;
    currency: string;
    rate: string;
    splits: string;
    tags: string;
    days: string;
    activity: string;
  };
  /** 類別 key → 在地化名稱 */
  category: (key: string) => string;
}

function splitsText(e: Expense): string {
  return e.splits.map((s) => `${s.display_name}: ${roundMoney(s.share_amount)}`).join('; ');
}

function tabularExpenses(
  expenses: Expense[],
  labels: ExpenseLabels,
  unit: string,
  days: ItineraryDay[]
) {
  const { columns: c } = labels;
  const byDay = new Map<string, string>();
  const byActivity = new Map<string, string>();
  for (const day of days) {
    const label = labels.day(day.day_number);
    byDay.set(day.id, [label, dayTitleDetail(label, day.title)].filter(Boolean).join(' — '));
    for (const activity of day.activities) {
      byActivity.set(activity.id, [label, activity.title].join(' — '));
    }
  }
  const header = [
    c.date,
    c.description,
    c.category,
    c.payer,
    c.amountTwd + ' (' + unit + ')',
    c.originalAmount,
    c.currency,
    c.rate,
    c.splits + ' (' + unit + ')',
    c.tags,
    c.days,
    c.activity,
  ];
  const rows = expenses.map((e) => [
    toDateOnly(e.date) ?? e.date,
    e.description,
    labels.category(e.category),
    e.payer_name,
    e.amount,
    e.original_amount,
    e.currency,
    e.exchange_rate,
    splitsText(e),
    e.tags.join(', '),
    e.itinerary_day_ids.map((id) => byDay.get(id) ?? labels.unavailable).join(' / '),
    e.activity_id ? (byActivity.get(e.activity_id) ?? labels.unavailable) : '',
  ]);
  return { header, rows };
}

/**
 * 把支出明細序列化成指定格式。
 */
export function exportExpenses(
  expenses: Expense[],
  format: ExportFormat,
  labels: ExpenseLabels,
  baseCurrency = expenses[0]?.ledger?.baseCurrency ?? 'TWD',
  days: ItineraryDay[] = []
): ExportFile {
  if (expenses.some((e) => (e.ledger?.baseCurrency ?? 'TWD') !== baseCurrency))
    throw new Error('LEDGER_CURRENCY_MISMATCH');
  expenses = expenses.map((e) => {
    const shares = normalizeShares(
      e.amount,
      e.splits.map((s) => s.share_amount)
    );
    return {
      ...e,
      attachments: [],
      ledger: { baseCurrency, moneyScale: 2 },
      amount: roundMoney(e.amount),
      splits: e.splits.map((s, i) => ({ ...s, share_amount: shares[i] })),
    };
  });
  const meta = FORMAT_META[format];
  if (format === 'json') {
    const content = JSON.stringify(
      { version: 2, ledger: { baseCurrency, moneyScale: 2 }, expenses },
      null,
      2
    );
    return { content, ...meta };
  }
  const { header, rows } = tabularExpenses(expenses, labels, baseCurrency, days);
  if (format === 'csv') return { content: toCsv(header, rows), ...meta };
  const total = moneyTotal(expenses.map((e) => e.amount));
  const content = [
    `# ${labels.heading} (${baseCurrency})`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(markdownText).join(' | ')} |`),
    '',
    `**${labels.total}: ${total.toFixed(2)} ${baseCurrency}**`,
    '',
  ].join('\n');
  return { content, ...meta };
}
