import { LoadingState } from '@/components/common';
import { useTranslations } from 'next-intl';

/** 路由切換時的統一載入態（資料層的 skeleton 由各頁的 query loading 呈現）。 */
export default function Loading() {
  const t = useTranslations('common');
  return (
    <div className="page-placeholder" role="status" aria-label={t('loading')}>
      <LoadingState size={28} />
    </div>
  );
}
