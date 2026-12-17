import { expect, it, vi } from 'vitest';
import { type ReactElement } from 'react';
import { expenseCategories } from '@travel-budget/contracts';
import { CategoryPicker } from './CategoryPicker';
import { categoryLabel } from './rows';
import { messages } from '@/i18n/messages';
import { colors } from '@/theme/tokens';
import { TravelIcon } from '@/components/TravelIcon';
const h = vi.hoisted(() => ({ locale: 'zh' as keyof typeof messages, scale: 1, width: 320 }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: () => [h.width, vi.fn()],
}));
vi.mock('react-native', () => ({
  View: 'View',
  Pressable: 'Pressable',
  Text: 'Text',
  useWindowDimensions: () => ({ fontScale: h.scale }),
}));
vi.mock('@/components/ui', () => ({ usePalette: () => colors.light }));
vi.mock('@/i18n/useMessages', () => ({
  useMessages: () => messages[h.locale],
  useAppLocale: () => h.locale,
}));
type Item = ReactElement<{
  accessibilityLabel: string;
  accessibilityState: { selected: boolean; disabled: boolean };
  onPress: () => void;
  style: (s: { pressed: boolean }) => { width: number; minHeight: number };
  testID: string;
}>;
it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
  'labels every category and adapts the grid for large text in %s',
  (locale) => {
    h.locale = locale;
    const change = vi.fn();
    for (const scale of [1, 2]) {
      h.scale = scale;
      const grid = CategoryPicker({
        codes: expenseCategories,
        selected: 'food',
        disabled: false,
        onChange: change,
        testPrefix: 'pick-',
      });
      const buttons = grid.props.children as Item[];
      expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual(
        expenseCategories.map((c) => categoryLabel(c, messages[locale]))
      );
      expect(
        buttons.filter((b) => b.props.accessibilityState.selected).map((b) => b.props.testID)
      ).toEqual(['pick-food']);
      const first = buttons[0].props.style({ pressed: false });
      expect(first.width).toBeGreaterThanOrEqual(scale === 2 ? 120 : 48);
      expect(first.minHeight).toBeGreaterThanOrEqual(48);
      buttons.find((b) => b.props.testID === 'pick-tickets')!.props.onPress();
    }
    expect(change.mock.calls).toEqual([['tickets'], ['tickets']]);
  }
);
it('hides decorative glyphs and disables locked options', () => {
  expect(
    TravelIcon({ name: 'food', color: colors.light.text }).props.accessibilityElementsHidden
  ).toBe(true);
  const tree = CategoryPicker({
    codes: ['food'],
    selected: 'food',
    disabled: true,
    onChange: vi.fn(),
    testPrefix: 'pick-',
  });
  expect(tree.props.children[0].props.disabled).toBe(true);
});
