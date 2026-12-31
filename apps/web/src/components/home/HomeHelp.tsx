import { ChevronDown, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';

const questions = ['start', 'install', 'assistant'] as const;

export function HomeHelp() {
  const t = useTranslations('home.help');
  const labels = useTranslations();
  return (
    <div className="mt-10 grid gap-x-16 gap-y-8 border-t border-border/70 pt-8 lg:mt-12 lg:grid-cols-2">
      <section id="sharing" tabIndex={-1} aria-labelledby="sharing-title" className="scroll-mt-6">
        <h2 id="sharing-title" className="flex items-center gap-2 text-lg font-semibold">
          <ShieldCheck aria-hidden className="size-5 shrink-0 text-primary" />
          {t('sharing')}
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t('members')}</p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t('public')}</p>
      </section>
      <section id="faq" tabIndex={-1} aria-labelledby="faq-title" className="scroll-mt-6">
        <h2 className="mb-2 text-lg font-semibold" id="faq-title">
          {t('faq')}
        </h2>
        <div className="divide-y divide-border">
          {questions.map((key) => (
            <details key={key} className="group">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                {t(key)}
                <ChevronDown
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
                />
              </summary>
              <p className="pb-4 text-sm leading-relaxed text-muted-foreground">
                {t(`${key}Answer`)}
                {key === 'assistant' && (
                  <span className="mt-2 block">
                    {t('assistantSettings', {
                      desktop: labels('nav.settings'),
                      mobile: labels('nav.me'),
                      security: labels('settings.accountSecurity'),
                      connections: labels('assistants.entry'),
                    })}
                  </span>
                )}
              </p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
