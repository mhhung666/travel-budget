import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createTranslator, type AbstractIntlMessages } from 'next-intl';
import { PublicGuide, guideMetadata } from '@/components/home/PublicGuide';
import { expectNoSeriousAxeViolations } from '@/test/axe';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';

vi.unmock('next-intl');
const catalogs = { zh, 'zh-CN': cn, en, jp };
let current: keyof typeof catalogs = 'zh';
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace?: string) => {
    const { publicGuides, guideLabels, nav } = catalogs[current];
    const messages: AbstractIntlMessages = {
      publicGuides,
      guideLabels,
      friends: catalogs[current].friends,
      nav: { home: nav.home },
    };
    return createTranslator({
      locale: current,
      messages,
      namespace,
      onError: (error) => {
        throw error;
      },
    });
  },
}));
afterEach(cleanup);

for (const kind of ['privacy', 'terms'] as const) {
  it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])(
    kind + ' explains current features in %s',
    async (locale) => {
      current = locale;
      const { guideLabels, publicGuides } = catalogs[locale];
      const { container } = render(await PublicGuide({ kind }));
      const other = kind === 'privacy' ? 'terms' : 'privacy';
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(guideLabels[kind]);
      expect(container.querySelector('article > header')?.textContent).toBe(
        guideLabels[kind] + publicGuides[kind].intro
      );
      expect(screen.getByRole('link', { name: guideLabels[other] })).toHaveAttribute(
        'href',
        '/' + other
      );
      expect(screen.getByRole('link', { name: guideLabels.home })).toHaveAttribute('href', '/');
      for (const text of Object.values(publicGuides[kind]))
        expect(screen.getByText(text)).toBeVisible();
      if (kind === 'privacy') {
        const { title, accountSecurity, deletion } = catalogs[locale].settings;
        const instructions = container.querySelector('#deletion p');
        expect(instructions).toHaveTextContent(
          [title, accountSecurity, deletion.title].join(' → ')
        );
        expect(instructions).toHaveTextContent(deletion.remove);
      } else {
        const friends = container.querySelector('#friends');
        expect(friends).toHaveTextContent(catalogs[locale].friends.rules);
        expect(friends).toHaveTextContent(catalogs[locale].friends.definitions);
        expect(friends).toHaveTextContent(catalogs[locale].friends.pendingHint);
        const offline = container.querySelector('#offline p');
        expect(offline).toHaveTextContent('TWD');
        expect(offline).toHaveTextContent('JPY');
      }
      const meta = await guideMetadata(kind);
      expect(meta.title).toContain(guideLabels[kind]);
      expect(meta.description).toEqual(publicGuides[kind].intro);
      await act(() => expectNoSeriousAxeViolations(container));
    }
  );
}
