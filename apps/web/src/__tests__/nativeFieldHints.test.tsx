import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Input } from '@/components/ui/input';
import { CategoryPicker } from '@/components/trips/detail/expense-form/CategoryPicker';
import { CATEGORIES } from '@/constants/categories';

afterEach(cleanup);

it.each([
  ['date', 'pickDate', '2026-12-25'],
  ['time', 'pickTime', '13:45'],
  ['datetime-local', 'pickDateTime', '2026-12-25T13:45'],
  ['month', 'pickMonth', '2026-12'],
])('keeps the %s control, focus and label when replacing the empty hint', (type, hint, value) => {
  const ref = createRef<HTMLInputElement>();
  const change = vi.fn();
  const field = (raw: string) => (
    <label>
      Departure
      <Input type={type} value={raw} onChange={change} ref={ref} />
    </label>
  );
  const view = render(field(''));
  const input = screen.getByLabelText(/^Departure/);
  expect(input).toHaveAccessibleName('Departure');
  expect(ref.current).toBe(input);
  expect(screen.getByText(hint)).toHaveAttribute('aria-hidden', 'true');
  input.focus();
  fireEvent.change(input, { target: { value } });
  expect(change).toHaveBeenCalledOnce();
  view.rerender(field(value));
  expect(screen.queryByText(hint)).toBeNull();
  expect(input).toHaveValue(value);
  expect(input).toHaveFocus();
  view.rerender(field(''));
  expect(screen.getByText(hint)).toBeInTheDocument();
});

it('keeps a named, visibly checked icon as the selected category changes', () => {
  const select = vi.fn();
  const picker = (value: string) => <CategoryPicker value={value} onChange={select} />;
  const view = render(picker(CATEGORIES[0].code));
  for (const category of CATEGORIES) {
    const button = screen.getByRole('button', { name: category.nameKey });
    fireEvent.click(button);
    expect(select).toHaveBeenLastCalledWith(category.code);
    view.rerender(picker(category.code));
    expect(screen.getByRole('button', { pressed: true })).toBe(button);
    expect(button.querySelector('[data-travel-icon]')).toBeInTheDocument();
    expect(button.querySelector('.ticket-check')).toBeInTheDocument();
  }
});
