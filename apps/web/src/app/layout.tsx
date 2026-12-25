import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getLocale } from 'next-intl/server';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { Analytics } from '@vercel/analytics/next';
import { Inter } from 'next/font/google';
import { ThemeProvider } from '@/components/theme-provider';
import { QueryProvider } from '@/components/providers/QueryProvider';
import { Toaster } from '@/components/ui/toaster';
import { OfflineBanner } from '@/components/OfflineBanner';
import { SwUpdateToast } from '@/components/pwa/SwUpdateToast';
import { getSession } from '@/lib/auth';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'Travel Budget Planner - 旅行記帳',
  description: '輕量化的旅行記帳與分帳應用程式',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Travel Budget Planner - 旅行記帳',
    description: '輕量化的旅行記帳與分帳應用程式',
    url: 'https://budget.mhhung.com',
    siteName: 'Travel Budget Planner',
    locale: 'zh_TW',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    // 與 globals.css 深色 --background(hsl(240 10% 3.9%))同色,避免狀態列與內容色差。
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
  // standalone PWA 需要 viewport-fit=cover,safe-area-inset-* 才有值
  // (App Shell 頂列 / BottomTabBar 依賴 env(safe-area-inset-*))。
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // UI 語系由 NEXT_LOCALE cookie 決定（見 i18n/config.ts），網址不再帶語言前綴。
  const locale = await getLocale();
  // Keep the product locale key for next-intl and expose a BCP 47 language to readers.
  const language = locale === 'jp' ? 'ja' : locale === 'zh' ? 'zh-Hant' : locale;
  const messages = await getMessages();
  const session = await getSession();
  const cacheScope = session ? `user:${session.userId}` : 'guest';

  return (
    <html
      lang={language}
      className={inter.variable}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body className="font-sans antialiased">
        <NextIntlClientProvider messages={messages}>
          <QueryProvider key={cacheScope} cacheScope={cacheScope} authenticated={session != null}>
            <ThemeProvider
              attribute="class"
              defaultTheme="system"
              enableSystem
              disableTransitionOnChange
            >
              <OfflineBanner />
              <SwUpdateToast />
              {children}
              <Toaster />
            </ThemeProvider>
          </QueryProvider>
        </NextIntlClientProvider>
        <SpeedInsights />
        <Analytics />
      </body>
    </html>
  );
}
