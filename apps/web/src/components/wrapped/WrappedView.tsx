'use client';
import { formatCurrency } from '@/constants/currencies';
import { ReportCurrency } from '@/components/stats/ReportCurrency';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2, Download, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { reportAccessChanged } from '@/lib/actionQuery';
import { useCurrentUser, useYearInReview } from '@/hooks/queries';
import { logger } from '@/lib/logger';
import { WrappedCard } from './WrappedCard';
import WrappedShareDialog from './WrappedShareDialog';

/** 每月花費長條（highlight 最高月）；僅在有花費時呈現。 */
function MonthlyBars({
  monthly,
  busiest,
  title,
}: {
  monthly: number[];
  busiest: number | null;
  title: string;
}) {
  const max = Math.max(1, ...monthly);
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-3 text-sm font-medium text-muted-foreground">{title}</div>
      <div className="flex h-28 items-end justify-between gap-1">
        {monthly.map((v, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-1">
            <div
              className={`w-full rounded-t transition-colors ${i === busiest ? 'bg-primary' : 'bg-primary/30'}`}
              style={{ height: `${Math.max(2, (v / max) * 88)}px` }}
            />
            <span className="text-[10px] text-muted-foreground">{i + 1}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function WrappedView() {
  const t = useTranslations('wrapped');
  const locale = useLocale();
  const { toast } = useToast();

  const userQuery = useCurrentUser(true, { refreshPreference: true });
  const { data: user } = userQuery;
  const [year, setYear] = useState<number | null>(null);
  const reviewQuery = useYearInReview(
    year,
    Boolean(user?.preferred_currency),
    user?.preferred_currency
  );
  const { data, isLoading } = reviewQuery;

  const cardRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  const tReport = useTranslations('reportCurrency');
  const review = data?.review;
  const report = data?.report;
  const complete = report?.status === 'complete';
  const formatMoney = (n: number) =>
    (report?.estimated ? '≈ ' : '') + formatCurrency(n, report?.displayCurrency ?? 'TWD', locale);
  const availableYears = data?.availableYears ?? [];
  const activeYear = review?.year ?? year ?? null;

  const handleDownload = async () => {
    if (!cardRef.current || !review) return;
    setDownloading(true);
    try {
      const { toPng } = await import('html-to-image');
      const node = cardRef.current;
      // 卡片用 mx-auto（margin: auto）置中；html-to-image 無法正確處理 auto margin，
      // 桌機上外層比卡片寬時會被算進左側偏移，導致擷取位置右移、右半邊被裁掉（破圖）。
      // 手機因卡片寬度≒視窗、auto margin≒0 故正常。擷取時清掉 margin 並釘住實際寬高。
      const dataUrl = await toPng(node, {
        pixelRatio: 2,
        cacheBust: true,
        width: node.offsetWidth,
        height: node.offsetHeight,
        style: { margin: '0' },
      });
      const fileName = `travel-wrapped-${review.year}.png`;
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], fileName, { type: 'image/png' });
      // 支援檔案分享的裝置（多為手機）走原生分享面板，否則退回下載。
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: t('shareImageTitle') });
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = fileName;
        a.click();
      }
    } catch (err) {
      // 使用者在原生分享面板取消不算錯誤。
      if ((err as Error)?.name !== 'AbortError') {
        logger.error('Wrapped image export failed', err);
        toast({ variant: 'destructive', description: t('downloadError') });
      }
    } finally {
      setDownloading(false);
    }
  };

  if (userQuery.isError) return <QueryStatus query={userQuery} />;
  if ((userQuery.isLoading && !user) || (isLoading && !data)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (userQuery.data === undefined) return <QueryStatus query={userQuery} />;

  if (user && (reviewQuery.data === undefined || reportAccessChanged(reviewQuery.error)))
    return <QueryStatus query={{ ...reviewQuery, data: undefined }} />;

  // 完全沒有可回顧的年份（無任何旅行/支出）。
  if (availableYears.length === 0) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center text-muted-foreground">
        {user && <QueryStatus query={reviewQuery} />}
        <Sparkles className="h-10 w-10" />
        <p>{t('empty')}</p>
      </div>
    );
  }

  return (
    <main className="container mx-auto max-w-2xl px-4 py-6 pb-12">
      <div className="mb-4">
        <ReportCurrency
          report={report}
          loading={reviewQuery.isFetching}
          onRetry={() => void reviewQuery.refetch()}
        />
        {report && !complete && review && (
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm tabular-nums">
            <span>
              {tReport('subtotal')} ·{' '}
              {report.status === 'unavailable'
                ? tReport('waiting')
                : formatMoney(review.totalSpend)}
            </span>
            <span>
              {tReport('included')} · {report.includedCount} / {report.totalCount}
            </span>
          </div>
        )}
      </div>
      <QueryStatus query={reviewQuery} />
      {/* 年份切換 */}
      <div className="mb-5 flex flex-wrap items-center gap-1.5">
        {availableYears.map((y) => (
          <Button
            key={y}
            variant={activeYear === y ? 'secondary' : 'ghost'}
            size="sm"
            className="h-8 px-3"
            onClick={() => setYear(y)}
          >
            {y}
          </Button>
        ))}
      </div>

      {review && (
        <div className="space-y-4">
          <WrappedCard
            ref={cardRef}
            review={review}
            includeMoney={complete}
            currency={report?.displayCurrency}
            ownerName={user?.display_name || user?.username}
            formatMoney={formatMoney}
          />

          {/* 分享 / 下載 */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              onClick={handleDownload}
              disabled={downloading}
              className="h-auto max-w-full gap-2 whitespace-normal [overflow-wrap:anywhere]"
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {downloading ? t('downloading') : t('download')}
            </Button>
            {activeYear !== null && <WrappedShareDialog year={activeYear} />}
          </div>

          {/* 每月花費（有花費才顯示） */}
          {complete && review.totalSpend > 0 && (
            <MonthlyBars
              monthly={review.monthlySpend}
              busiest={review.busiestMonth}
              title={t('monthlyTitle')}
            />
          )}
        </div>
      )}
    </main>
  );
}
