import { useTranslations } from 'next-intl';

export function FriendGlossary() {
  const t = useTranslations('friends');
  return (
    <details className="text-sm leading-relaxed text-muted-foreground">
      <summary className="w-fit min-h-11 cursor-pointer py-2.5 font-medium text-primary underline-offset-4 hover:underline">
        {t('concepts')}
      </summary>
      <p>{t('definitions')}</p>
    </details>
  );
}
