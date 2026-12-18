import type { Balance, Transaction, PaymentRecord } from '@/types';
import type { ExportFile, ExportFormat } from './types';
import { FORMAT_META } from './types';
import { toCsv } from './csv';
import { markdownText } from './markdown';

export interface SettlementExportData {
  ledger?: { baseCurrency: string; moneyScale: 2 };
  balances: Balance[];
  transactions: Transaction[];
  payments?: Pick<PaymentRecord, 'fromName' | 'toName' | 'amount' | 'createdAt' | 'ledger'>[];
  totalExpenses: number;
}

export interface SettlementLabels {
  heading: string;
  totalExpenses: string;
  balancesHeading: string;
  transfersHeading: string;
  paymentsHeading: string;
  noTransfers: string;
  columns: {
    member: string;
    paid: string;
    owed: string;
    balance: string;
    kind: string;
    from: string;
    to: string;
    recordedAt: string;
  };
}

function toMarkdown(data: SettlementExportData, labels: SettlementLabels): string {
  const { columns: c } = labels;
  const unit = data.ledger?.baseCurrency ?? 'TWD';
  const head = [c.member, `${c.paid} (${unit})`, `${c.owed} (${unit})`, `${c.balance} (${unit})`];
  const transfer = (from: string, to: string, amount: number) =>
    `- ${markdownText(from)} → ${markdownText(to)}: ${amount.toFixed(2)} ${unit}`;
  const lines = [
    `# ${labels.heading} (${unit})`,
    '',
    `**${labels.totalExpenses}: ${data.totalExpenses.toFixed(2)} ${unit}**`,
    '',
    `## ${labels.balancesHeading}`,
    '',
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...data.balances.map(
      (b) => `| ${markdownText(b.username)} | ${b.totalPaid} | ${b.totalOwed} | ${b.balance} |`
    ),
    '',
    `## ${labels.transfersHeading}`,
    '',
    ...(data.transactions.length
      ? data.transactions.map((t) => transfer(t.from, t.to, t.amount))
      : [labels.noTransfers]),
    '',
  ];
  if (data.payments?.length) {
    lines.push(
      `## ${labels.paymentsHeading}`,
      '',
      ...data.payments.map(
        (p) => `${transfer(p.fromName, p.toName, p.amount)} · ${c.recordedAt} ${p.createdAt}`
      ),
      ''
    );
  }
  return lines.join('\n');
}

function toSettlementCsv(data: SettlementExportData, labels: SettlementLabels): string {
  const { columns: c } = labels;
  const unit = data.ledger?.baseCurrency ?? 'TWD';
  const amount = (title: string) => `${title} (${unit})`;
  // Keep the original balance columns. Never mix actual payments and suggestions in a sum.
  return toCsv(
    [
      c.member,
      amount(c.paid),
      amount(c.owed),
      amount(c.balance),
      c.kind,
      c.from,
      c.to,
      amount(labels.transfersHeading),
      amount(labels.paymentsHeading),
      c.recordedAt,
    ],
    [
      ...data.balances.map((b) => [
        b.username,
        b.totalPaid,
        b.totalOwed,
        b.balance,
        labels.balancesHeading,
        '',
        '',
        '',
        '',
        '',
      ]),
      ...data.transactions.map((t) => [
        '',
        '',
        '',
        '',
        labels.transfersHeading,
        t.from,
        t.to,
        t.amount,
        '',
        '',
      ]),
      ...(data.payments ?? []).map((p) => [
        '',
        '',
        '',
        '',
        labels.paymentsHeading,
        p.fromName,
        p.toName,
        '',
        p.amount,
        p.createdAt,
      ]),
    ]
  );
}

export function exportSettlement(
  data: SettlementExportData,
  format: ExportFormat,
  labels: SettlementLabels
): ExportFile {
  const ledger = data.ledger ?? { baseCurrency: 'TWD', moneyScale: 2 };
  if (data.payments?.some((p) => p.ledger && p.ledger.baseCurrency !== ledger.baseCurrency))
    throw new Error('LEDGER_CURRENCY_MISMATCH');
  // Balances already include these transfers. Do not add them to expenses or export payment notes.
  const payments = data.payments?.map(({ fromName, toName, amount, createdAt }) => ({
    fromName,
    toName,
    amount,
    createdAt,
  }));
  const { balances, transactions, totalExpenses } = data;
  const snapshot = { ledger, balances, transactions, totalExpenses, payments };
  const content =
    format === 'json'
      ? JSON.stringify(snapshot, null, 2)
      : format === 'csv'
        ? toSettlementCsv(snapshot, labels)
        : toMarkdown(snapshot, labels);
  return { content, ...FORMAT_META[format] };
}
