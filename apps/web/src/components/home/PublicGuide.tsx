import type { Metadata } from 'next';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { ROUTES } from '@/constants/routes';
import { Link } from '@/i18n/navigation';

const topics = {
  privacy: ['account', 'members', 'public', 'local', 'assistant', 'services', 'metrics'],
  terms: ['account', 'sharing', 'ledger', 'settle', 'offline', 'assistant'],
} as const;

type Guide = keyof typeof topics;

export async function guideMetadata(kind: Guide): Promise<Metadata> {
  const t = await getTranslations();
  const title = t('guideLabels.' + kind) + ' · ' + t('nav.home');
  const description = t('publicGuides.' + kind + '.intro');
  return { title, description, openGraph: { title, description } };
}

export async function PublicGuide({ kind }: { kind: Guide }) {
  const labels = await getTranslations('guideLabels');
  const t = await getTranslations('publicGuides.' + kind);
  const privacy = kind === 'privacy';
  return (
    <article className="mx-auto max-w-3xl px-4 py-8 [overflow-wrap:anywhere] sm:px-8 sm:py-12">
      <header className="border-b pb-6">
        <p className="mb-3 inline-flex rounded-md bg-primary/10 px-2.5 py-1 text-sm font-medium text-foreground">
          {labels('draft')}
        </p>
        <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">
          {labels(kind)}
        </h1>
        <p className="mt-4 leading-7 text-muted-foreground">{t('intro')}</p>
      </header>
      {topics[kind].map((topic) => (
        <section
          key={topic}
          className="mt-7 scroll-mt-24"
          id={topic}
          aria-labelledby={topic + '-heading'}
        >
          <h2 id={topic + '-heading'} className="text-lg font-semibold">
            {t(topic + 'Title')}
          </h2>
          <p className="mt-2 leading-7">{t(topic)}</p>
        </section>
      ))}
      <footer className="mt-10 flex flex-wrap justify-between gap-x-4 border-t pt-4 text-sm font-medium [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:gap-2 [&_a:hover]:underline">
        <Link prefetch={false} href={ROUTES.HOME}>
          <ArrowLeft className="size-4 shrink-0" aria-hidden />
          {labels('home')}
        </Link>
        <Link prefetch={false} href={privacy ? ROUTES.TERMS : ROUTES.PRIVACY}>
          {labels(privacy ? 'terms' : 'privacy')}
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
      </footer>
    </article>
  );
}
