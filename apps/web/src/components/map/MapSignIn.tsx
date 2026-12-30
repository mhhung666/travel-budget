import { MapPinned } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/ui/button';
import { MAP_LOGIN } from '@/constants/routes';
import { Link } from '@/i18n/navigation';

export function MapSignIn() {
  const t = useTranslations('map');
  const nav = useTranslations('nav');
  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      <EmptyState
        icon={MapPinned}
        title={t('signInTitle')}
        description={t('sharedLinkHint')}
        action={
          <Button asChild>
            <Link href={MAP_LOGIN}>{nav('login')}</Link>
          </Button>
        }
      />
    </div>
  );
}
