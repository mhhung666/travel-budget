import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { NoteCard } from '@/components/trips/detail/notes/NoteCard';

vi.mock('@/components/trips/detail/ReceiptAttachments', () => ({ NoteThumb: () => null }));
afterEach(cleanup);

function mount(text: string) {
  const now = new Date().toISOString();
  const onToggleTask = vi.fn();
  render(
    <NoteCard
      tripId="trip"
      canEdit
      note={{
        id: 'note',
        trip_id: 'trip',
        text,
        author_id: 'me',
        author_name: 'Amy',
        attachments: [],
        pinned: false,
        planned_at: null,
        planned_day_number: null,
        created_at: now,
        updated_at: now,
      }}
      onEdit={vi.fn()}
      onTogglePin={vi.fn()}
      onPlan={vi.fn()}
      onDelete={vi.fn()}
      onToggleTask={onToggleTask}
    />
  );
  return onToggleTask;
}

it('bounds a long single paragraph preview and keeps the keyboard toggle focused', async () => {
  const text = '🚆 車站集合'.repeat(100) + '記得帶證件';
  const user = userEvent.setup();
  mount(text);
  const button = screen.getByRole('button', { name: /showAll/ });
  expect(button.querySelector('.line-clamp-3')).toBeVisible();
  expect(button.textContent?.length).toBeLessThan(200);
  expect(screen.queryByText(/記得帶證件/)).toBeNull();
  button.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByText(/記得帶證件/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'collapse' })).toHaveFocus();
  await user.keyboard(' ');
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText(/記得帶證件/)).toBeNull();
});

it('keeps markdown tasks interactive only in the expanded note', async () => {
  const text = '# 行李\n- [ ] 護照\n- [x] 車票\n- [ ] 衣服\n- [ ] 現金';
  const toggle = mount(text);
  const user = userEvent.setup();
  expect(screen.queryByRole('checkbox')).toBeNull();
  await user.click(screen.getByRole('button', { name: /showAll/ }));
  await user.click(screen.getAllByRole('checkbox')[0]);
  expect(toggle).toHaveBeenCalledWith(text.replace('[ ]', '[x]'));
});

it('leaves a short note immediately readable', () => {
  mount('晚上六點見');
  expect(screen.getByText('晚上六點見')).toBeVisible();
  expect(screen.queryByRole('button', { name: /showAll/ })).toBeNull();
});
