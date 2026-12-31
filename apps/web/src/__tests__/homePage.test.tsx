import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import HomePage from '@/components/home/HomePage';
import { expectNoSeriousAxeViolations } from '@/test/axe';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';

vi.unmock('next-intl');
const session = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn() }));
vi.mock('@/lib/webSession', () => session);
vi.mock('@/components/layout/LanguageSwitcher', () => ({ default: () => null }));
vi.mock('@/components/pwa/InstallPrompt', () => ({ InstallPrompt: () => null }));
vi.mock('@/components/login/ForgotPasswordModal', () => ({ default: () => null }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show(locale = 'en', messages = en) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <HomePage />
    </NextIntlClientProvider>
  );
}

it.each([
  ['zh', zh],
  ['zh-CN', cn],
  ['en', en],
  ['jp', jp],
] as const)(
  'shows one headline, the actual sample split, feature order and disclosure links in %s',
  async (locale, messages) => {
    const { container } = show(locale, messages);
    const user = userEvent.setup();
    const { hero, example, features, help } = messages.home;
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(hero.title);
    const sample = screen.getByRole('figure', { name: example.title });
    expect(sample).toHaveTextContent(example.label);
    expect(sample).toHaveTextContent('4,200');
    expect(sample).toHaveTextContent('2,100');
    expect(within(sample).queryByRole('button')).toBeNull();
    expect(
      screen.getAllByRole('article').map((el) => within(el).getByRole('heading').textContent)
    ).toEqual([
      features.split.title,
      features.track.title,
      features.plan.title,
      features.remember.title,
    ]);
    expect(screen.getByText(features.plan.description)).toHaveTextContent('MCP');
    expect(screen.getByText(features.track.description)).toHaveTextContent('TWD');
    expect(screen.getByText(help.public)).toBeVisible();
    const faq = screen.getByText(help.assistant).closest('details')!;
    await user.click(within(faq).getByText(help.assistant));
    const answer = faq.querySelector('p')!;
    expect(answer).toBeVisible();
    for (const label of [
      messages.nav.settings,
      messages.nav.me,
      messages.settings.accountSecurity,
      messages.assistants.entry,
    ]) {
      expect(answer).toHaveTextContent(label);
    }
    const footer = within(container.querySelector('footer')!);
    expect(footer.getByRole('link', { name: messages.guideLabels.privacy })).toHaveAttribute(
      'href',
      '/privacy'
    );
    expect(footer.getByRole('link', { name: messages.guideLabels.terms })).toHaveAttribute(
      'href',
      '/terms'
    );
    expect(footer.getAllByRole('link')).toHaveLength(5);
    for (const link of container.querySelectorAll<HTMLAnchorElement>('footer a[href^="#"]')) {
      expect(document.getElementById(link.hash.slice(1))).not.toBeNull();
    }

    const demo = messages.journeyDemo;
    expect(example.label).toMatch(/東京旅行|东京旅行|Tokyo trip/i);
    for (const title of [demo.start, demo.try, help.members]) {
      expect(title).toMatch(/東京示範旅行|东京示例旅行|Tokyo demo|東京旅行のサンプル/i);
    }
    if (locale === 'zh') {
      expect(demo.start).toBe('免註冊，先逛逛東京示範旅行');
      expect([demo.try, help.members, demo.reset].join(' ')).not.toMatch(/試玩|再玩一次|試用/);
    }
    await user.click(screen.getByRole('button', { name: demo.start }));
    await user.click(screen.getByTestId('demo-next'));
    expect(screen.getByRole('dialog')).toHaveTextContent(demo.label);
    await user.click(screen.getByTestId('demo-next'));
    await user.click(screen.getByTestId('demo-next'));
    expect(screen.getByRole('dialog')).toHaveTextContent(demo.daily);
    expect(screen.getByRole('dialog')).toHaveTextContent('5,300');
    await user.click(screen.getByRole('button', { name: demo.reset }));
    expect(screen.getByRole('dialog')).toHaveTextContent(demo.route);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(demo.daily);
  }
);

it('starts registration without submitting, clears the login password and preserves the form through the demo', async () => {
  const { container } = show();
  const user = userEvent.setup();
  const field = (id: string) => container.querySelector<HTMLInputElement>('#' + id)!;
  await act(() => expectNoSeriousAxeViolations(container));
  await user.type(field('username'), 'traveller');
  await user.type(field('password'), 'old-password');
  await user.click(screen.getByRole('button', { name: en.auth.register.startTrip }));
  await waitFor(() => expect(field('username')).toHaveFocus());
  expect(field('password')).toHaveValue('');
  await user.type(field('display_name'), 'Sam');
  await user.type(field('email'), 'test@example.invalid');
  await user.type(field('password'), 'a long new phrase');
  await act(() => expectNoSeriousAxeViolations(container));
  await user.click(screen.getByTestId('demo-start'));
  for (let i = 0; i < 4; i++) await user.click(screen.getByTestId('demo-next'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(field('username')).toHaveFocus());
  expect(field('display_name')).toHaveValue('Sam');
  expect(field('email')).toHaveValue('test@example.invalid');
  expect(field('password')).toHaveValue('a long new phrase');
  expect(field('password')).toHaveAttribute('type', 'password');
  expect(screen.getByTestId('demo-start')).toBeEnabled();
  await user.click(screen.getByRole('tab', { name: en.auth.login.loginButton }));
  expect(field('password')).toHaveValue('');
  expect(screen.getByTestId('demo-start')).toBeEnabled();
  expect(session.login).not.toHaveBeenCalled();
  expect(session.register).not.toHaveBeenCalled();
});
