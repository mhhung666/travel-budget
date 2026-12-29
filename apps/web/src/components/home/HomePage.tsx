'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import Hero from '@/components/home/Hero';
import { SettlementExample } from './SettlementExample';
import { GuideLinks } from './GuideLinks';
import { HomeHelp } from './HomeHelp';
import Features from '@/components/home/Features';
import { LoginForm } from '@/components/login';
import LanguageSwitcher from '@/components/layout/LanguageSwitcher';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { InstallPrompt } from '@/components/pwa/InstallPrompt';

export default function HomePage({ redirectTo }: { redirectTo?: string }) {
  const tNav = useTranslations('nav');
  const t = useTranslations('home.help');
  const deletion = useTranslations('settings.deletion');
  const [notice, setNotice] = useState<'deleted' | 'incomplete'>();
  useEffect(() => {
    // Consume the one-time notice after hydration so screen readers can
    // announce the update to the live region.
    const frame = requestAnimationFrame(() => {
      try {
        const key = 'travel-budget:deletion';
        const value = sessionStorage.getItem(key);
        if (value === 'deleted' || value === 'incomplete') {
          sessionStorage.removeItem(key);
          setNotice(value);
        }
      } catch {
        // Storage can be disabled in this browser.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="relative isolate min-h-screen bg-background text-foreground [overflow-wrap:anywhere]">
      {/* Decorative background */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(hsl(var(--foreground))_1px,transparent_1px)] bg-[size:22px_22px] opacity-[0.035] [mask-image:radial-gradient(ellipse_70%_60%_at_42%_36%,black,transparent)]" />
        <div className="absolute -left-24 top-20 h-96 w-96 rounded-full bg-primary/[0.08] blur-3xl" />
        <div className="absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-primary/[0.06] blur-3xl" />
      </div>

      <header className="relative z-50 border-b border-border/50 bg-background/75 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-2 px-[16px] sm:px-6 lg:min-h-16 lg:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <Image
              src="/brand-mascot.png"
              alt=""
              width={32}
              height={32}
              className="h-8 w-8 object-contain"
              priority
            />
            <span className="text-lg font-semibold text-foreground">{tNav('home')}</span>
          </div>
          <div className="flex items-center gap-1">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-[16px] pt-6 sm:px-6 sm:pt-10 lg:px-8 lg:pt-14">
        <div role="status">
          {notice && (
            <p className="mb-6 rounded-xl border bg-card p-4 font-medium">{deletion(notice)}</p>
          )}
        </div>
        <div className="mx-auto max-w-2xl lg:grid lg:max-w-none lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.9fr)] lg:grid-rows-[auto_min-content_auto] lg:gap-x-14">
          <Hero />
          <LoginForm hideBackToHome redirectTo={redirectTo} />
          <SettlementExample />
        </div>
        <InstallPrompt />
        <Features />
        <HomeHelp />
      </main>
      <footer className="mx-auto mt-10 flex max-w-6xl flex-wrap items-center justify-between gap-3 px-[16px] pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-sm text-muted-foreground sm:px-6 lg:px-8">
        <span className="font-medium">{tNav('home')}</span>
        <div className="flex flex-wrap gap-x-6 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a:hover]:underline">
          <a href="#sharing">{t('sharing')}</a>
          <a href="#faq">{t('faq')}</a>
          <a href="#account">{t('account')}</a>
          <GuideLinks />
        </div>
      </footer>
    </div>
  );
}
