'use client';

import { BarChart3, Bot, MapPinned, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';

const features = [
  ['split', UsersRound],
  ['track', BarChart3],
  ['plan', Bot],
  ['remember', MapPinned],
] as const;

export default function Features() {
  const t = useTranslations('home.features');

  return (
    <section
      aria-labelledby="feature-heading"
      className="mt-10 border-t border-border/70 pt-8 lg:mt-14"
    >
      <h2 id="feature-heading" className="sr-only">
        {t('title')}
      </h2>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
        {features.map(([key, Icon]) => (
          <article key={key} className="min-w-0">
            <h3 className="flex items-center gap-2 font-semibold">
              <Icon className="size-5 shrink-0 text-primary" aria-hidden />
              {t(`${key}.title`)}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {t(`${key}.description`)}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
