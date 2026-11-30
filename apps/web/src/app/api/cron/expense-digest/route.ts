import { timingSafeEqual } from 'node:crypto';
import { baseCurrency, ledgerOf, LedgerError } from '@/lib/ledger';
import { NextRequest, NextResponse } from 'next/server';
import { dbConnect } from '@/lib/mongodb';
import { Trip, Expense, User } from '@/models';
import { getEnv, getResendConfig } from '@/lib/env';
import { computeExpenseDigests, type TripExpenseDigestInput } from '@/lib/expenseDigest';
import { buildExpenseDigestEmail } from '@/lib/emailTemplates';
import { sendEmailBatch } from '@/lib/email';
import { logger } from '@/lib/logger';

/**
 * 每日「新增支出」摘要（ROADMAP #9 Phase 2b）。每天由 Vercel Cron 觸發（見 vercel.json），
 * 彙整過去 24 小時各旅程的新支出，按收件者寄一封摘要 Email——**取代逐筆即時寄信**
 * （站內鈴鐺通知仍即時，見 lib/notify.ts EMAIL_DIGESTED_TYPES）。
 *
 * 安全與設計：CRON_SECRET 驗證、Resend env-gated、批次撈後在
 * 記憶體分組（純函式 computeExpenseDigests，排除收件者自己新增的支出 + 已封存旅程）。
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** 回看窗：過去 24 小時（與每日排程對齊，無重疊/缺口）。 */
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

type LeanExpense = {
  baseCurrency?: string;
  trip: { toString(): string };
  amount: number;
  description: string;
  createdBy?: { toString(): string } | null;
  payer?: { displayName?: string | null } | null;
};
type LeanTrip = {
  baseCurrency?: string;
  _id: { toString(): string };
  name: string;
  hashCode: string;
  members: { user: { toString(): string }; archivedAt?: Date | null }[];
};
type LeanUser = {
  _id: { toString(): string };
  email?: string | null;
  notifyByEmail?: boolean | null;
  locale?: string | null;
  isVirtual?: boolean | null;
};

export async function GET(req: NextRequest) {
  const env = getEnv();
  if (!env.CRON_SECRET) {
    return NextResponse.json(
      { success: false, error: 'CRON_SECRET not configured' },
      { status: 503 }
    );
  }
  const actual = Buffer.from(req.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${env.CRON_SECRET}`);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  const resend = getResendConfig();
  if (!resend) {
    return NextResponse.json({ success: false, error: 'Email not configured' }, { status: 503 });
  }

  try {
    await dbConnect();

    // 1. 過去 24h 新增的支出（含付款人顯示名供摘要顯示）
    const since = new Date(Date.now() - LOOKBACK_MS);
    const expenses = await Expense.find({ createdAt: { $gte: since } })
      .select('trip baseCurrency amount description createdBy payer')
      .populate('payer', 'displayName')
      .lean<LeanExpense[]>();
    if (expenses.length === 0) {
      return NextResponse.json({ success: true, expenses: 0, usersNotified: 0, emailsSent: 0 });
    }

    // 2. 依 trip 分組支出
    const expByTrip = new Map<string, TripExpenseDigestInput['expenses']>();
    for (const e of expenses) {
      const id = e.trip.toString();
      const list = expByTrip.get(id) ?? [];
      list.push({
        createdBy: e.createdBy ? e.createdBy.toString() : null,
        description: e.description,
        amount: e.amount,
        payerName: e.payer?.displayName ?? '',
      });
      expByTrip.set(id, list);
    }

    // 3. 載入相關旅程（取成員 + 名稱）
    const trips = await Trip.find({ _id: { $in: [...expByTrip.keys()] } })
      .select('baseCurrency name members hashCode')
      .lean<LeanTrip[]>();

    const tripInputs: TripExpenseDigestInput[] = [];
    for (const t of trips) {
      const id = t._id.toString();
      try {
        const unit = baseCurrency(t);
        if (expenses.some((e) => e.trip.toString() === id && ledgerOf(e).baseCurrency !== unit)) {
          throw new LedgerError('LEDGER_DATA_INVALID');
        }
        tripInputs.push({
          tripHashCode: t.hashCode,
          tripName: t.name,
          baseCurrency: unit,
          members: (t.members || []).map((m) => ({
            userId: m.user.toString(),
            archivedAt: m.archivedAt ?? null,
          })),
          expenses: expByTrip.get(id) ?? [],
        });
      } catch (error) {
        logger.error('Skipping trip with invalid ledger currency in expense digest', {
          tripId: id,
          errorCode: error instanceof LedgerError ? error.code : 'UNKNOWN',
        });
      }
    }

    const digests = computeExpenseDigests(tripInputs);
    if (digests.size === 0) {
      return NextResponse.json({
        success: true,
        expenses: expenses.length,
        usersNotified: 0,
        emailsSent: 0,
      });
    }

    // 4. 收件者：真人 + 有信箱 + 未關閉 Email 通知
    const users = await User.find({ _id: { $in: [...digests.keys()] } })
      .select('email notifyByEmail locale isVirtual')
      .lean<LeanUser[]>();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));

    // 逐人組出在地化摘要內容後，一次 batch 寄出（避免併發撞上 Resend 2 req/s 限制）。
    const messages = (
      await Promise.all(
        [...digests.entries()].map(async ([userId, tripsList]) => {
          const u = byId.get(userId);
          if (!u || u.isVirtual || !u.email || u.notifyByEmail === false) return null;
          try {
            const content = await buildExpenseDigestEmail({
              locale: u.locale ?? 'zh',
              appUrl: resend.appUrl,
              trips: tripsList,
            });
            return { to: u.email, content };
          } catch (error) {
            logger.error('expense digest email failed', error);
            return null;
          }
        })
      )
    ).filter((m): m is NonNullable<typeof m> => m !== null);

    const emailsSent = await sendEmailBatch(messages);

    return NextResponse.json({
      success: true,
      expenses: expenses.length,
      usersNotified: digests.size,
      emailsSent,
    });
  } catch (error) {
    logger.error('expense digest cron error', error);
    return NextResponse.json({ success: false, error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
