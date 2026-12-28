import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { Link } from '@/i18n/navigation';

export function GuideLinks() {
  const t = useTranslations('guideLabels');
  return (
    <>
      <Link prefetch={false} href={ROUTES.PRIVACY}>
        {t('privacy')}
      </Link>
      <Link prefetch={false} href={ROUTES.TERMS}>
        {t('terms')}
      </Link>
    </>
  );
}
