import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { AppearanceSection } from '@/components/settings/AppearanceSection';
import { ThemeToggle } from '@/components/layout/ThemeToggle';

const theme = vi.hoisted(() => ({
  theme: undefined as string | undefined,
  resolvedTheme: 'dark',
  setTheme: vi.fn(),
}));
vi.mock('next-themes', () => ({ useTheme: () => theme }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/layout/LanguageSwitcher', () => ({ default: () => null }));
afterEach(() => {
  theme.theme = undefined;
  vi.clearAllMocks();
  cleanup();
});

it.each(['system', 'light', 'dark'])(
  'hydrates the stored %s preference and marks exactly one button',
  async (preference) => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<AppearanceSection />);
    expect(container.querySelector('[aria-pressed=true]')).toBeNull();
    theme.theme = preference;
    let root: Root | undefined;
    const error = vi.fn();
    try {
      await act(async () => {
        root = hydrateRoot(container, <AppearanceSection />, { onRecoverableError: error });
      });
      expect(error).not.toHaveBeenCalled();
      expect(
        [...container.querySelectorAll('[aria-pressed=true]')].map((n) => n.textContent)
      ).toEqual(['appearance.' + preference]);
    } finally {
      act(() => root?.unmount());
    }
  }
);

it('switches away from the effective dark theme even when following the system', () => {
  theme.theme = 'system';
  render(<ThemeToggle />);
  fireEvent.click(screen.getByRole('button', { name: 'toggleTheme' }));
  expect(theme.setTheme).toHaveBeenCalledWith('light');
});
