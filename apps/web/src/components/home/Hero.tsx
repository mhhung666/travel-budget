'use client';

import { useTranslations } from 'next-intl';

export default function Hero() {
  const t = useTranslations('home.hero');

  return (
    <div className="self-end text-center lg:text-left">
      <h1 className="text-balance break-keep text-[clamp(1.75rem,5vw,3.35rem)] font-bold leading-[1.18] tracking-tight [overflow-wrap:anywhere]">
        {t('title')}
      </h1>
      <p className="mx-auto mt-3 max-w-lg text-balance text-sm leading-relaxed text-muted-foreground sm:text-lg lg:mx-0 lg:mt-5">
        {t('subtitle')}
      </p>
    </div>
  );
}
