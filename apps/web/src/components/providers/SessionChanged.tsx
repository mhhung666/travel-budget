'use client';

import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Button } from '@/components/ui/button';

export function SessionChanged() {
  const t = useTranslations('common');
  const online = useOnlineStatus();
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 px-[min(5vw,1.25rem)] py-5 [overflow-wrap:anywhere]">
      <h1 className="text-lg font-semibold">{t('sessionChanged')}</h1>
      <p role="alert">{t('sessionChangedHelp')}</p>
      <Button
        className="h-auto min-h-11 whitespace-normal"
        disabled={!online}
        onClick={() => window.location.replace(ROUTES.TRIPS)}
      >
        {t('checkSession')}
      </Button>
    </main>
  );
}
