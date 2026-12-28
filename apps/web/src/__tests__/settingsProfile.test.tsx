import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileSection } from '@/components/settings/ProfileSection';

const h = vi.hoisted(() => ({ read: vi.fn(), update: vi.fn(), invalidate: vi.fn() }));
vi.mock('@/components/providers/PrivateScope', () => ({ useExpectedAccount: () => 'a' }));
vi.mock('@/actions', () => ({ getCurrentUser: h.read, updateProfile: h.update }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: h.invalidate }),
}));
vi.mock('@/hooks/queries', () => ({ tripKeys: { currentUser: ['currentUser'] } }));
vi.mock('@/components/AvatarUploader', () => ({ default: () => <span>Avatar</span> }));
vi.mock('@/components/skeletons', () => ({ AccountSettingsSkeleton: () => <span>Loading</span> }));
vi.mock('@/components/settings/EmailChangeSection', () => ({
  EmailChangeSection: ({
    currentEmail,
    onCurrent,
  }: {
    currentEmail: string;
    onCurrent: (email: string) => void;
  }) => <button onClick={() => onCurrent('new@example.invalid')}>{currentEmail}</button>,
}));
const user = { id: 'a', display_name: 'Alice', username: 'alice', email: 'old@example.invalid' };
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('offers a retry without showing an empty, editable account after a failed read', async () => {
  h.read
    .mockResolvedValueOnce({ success: false })
    .mockResolvedValueOnce({ success: true, data: user });
  render(<ProfileSection />);
  await screen.findByText('errors.fetchUser');
  expect(screen.queryByText('Avatar')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  await screen.findByText(user.email);
  expect(screen.getByLabelText('profile.displayName')).toHaveValue('Alice');
  expect(h.read).toHaveBeenCalledTimes(2);
  expect(h.read).toHaveBeenLastCalledWith('a', true);
});

it('trims manual edits and preserves a newer email while the display name is saving', async () => {
  h.read.mockResolvedValueOnce({ success: true, data: user });
  let resolve!: (value: { success: boolean }) => void;
  h.update.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  render(<ProfileSection />);
  const field = await screen.findByLabelText('profile.displayName');
  const save = screen.getByRole('button', { name: 'profile.saveChanges' });
  for (const name of ['  ', ' Alice ']) {
    fireEvent.change(field, { target: { value: name } });
    expect(save).toBeDisabled();
  }
  fireEvent.change(field, { target: { value: ' Alex ' } });
  fireEvent.click(save);
  expect(h.update).toHaveBeenCalledWith({ display_name: 'Alex' }, 'a');
  expect(field).toBeDisabled();
  fireEvent.click(screen.getByText(user.email));
  resolve({ success: true });
  await waitFor(() => expect(field).toBeEnabled());
  expect(field).toHaveValue('Alex');
  expect(screen.getByText('new@example.invalid')).toBeVisible();
  expect(save).toBeDisabled();
  expect(screen.getByText('profile.updateSuccess')).toBeVisible();
  expect(h.invalidate).toHaveBeenCalledTimes(2);
});
