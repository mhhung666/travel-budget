import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { ActionQueryError } from '@/lib/actionQuery';

/**
 * 空白引導要配合權限（docs/archive/history/UX_IMPROVEMENTS.md）。
 * 沒有新增權限的人看到的說明，不能叫他去按畫面上不存在的按鈕。
 */

const state = vi.hoisted(() => ({
  search: '',
  isMember: true,
  role: 'admin' as string | null,
  days: [] as import('@/types').ItineraryDay[],
  readPhotos: vi.fn(),
  photos: [] as { id: string; caption: string; thumb_url: string; itinerary_day_id: string }[],
  photoFailure: null as Error | null,
  createDay: vi.fn(),
  mutateActivity: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'trip' }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('@/hooks/useEditTrip', () => ({
  useEditTrip: () => ({
    editTripDialog: { open: false, openDialog: vi.fn(), closeDialog: vi.fn() },
    handleEditTrip: vi.fn(),
  }),
}));
vi.mock('@/components/trips/space/TripSpaceContext', () => ({
  useTripSpaceActions: () => ({ openAddExpense: vi.fn() }),
}));
vi.mock('@/hooks/queries', () => {
  const empty = { data: [], isLoading: false, isError: false, refetch: vi.fn() };
  // 每個 mutation 名稱都給同一組空殼，頁面要哪個都拿得到。
  const mutations = () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_target, key) =>
        key === 'mutateActivity' ? vi.fn() : { isPending: false, mutateAsync: vi.fn() },
    });
  return {
    useItinerary: () => ({ ...empty, data: state.days }),
    useCommentCounts: () => ({ ...empty, data: {} }),
    useChecklists: () => empty,
    usePhotos: (id: string, enabled = true) => {
      state.readPhotos(id, enabled);
      // A disabled query can still return the previous member's cached data.
      return { ...empty, data: state.photos, failureReason: state.photoFailure };
    },
    useNotes: () => empty,
    useSettlement: () => ({ ...empty, data: undefined }),
    useTripCollectionLinks: () => ({ ...empty, data: undefined }),
    useTrip: () => ({ ...empty, data: { start_date: '2026-01-01', end_date: '2026-01-03' } }),
    useTripShell: () => ({ data: { role: state.role } }),
    useTripMembership: () => ({
      currentUser: { id: 'me' },
      members: [],
      isMember: state.isMember,
      isAdmin: state.role === 'admin',
      isLoading: false,
      query: { data: true, isError: false, refetch: vi.fn() },
      isResolved: true,
    }),
    useItineraryMutations: () => ({
      update: { isPending: false, mutateAsync: vi.fn() },
      remove: { isPending: false, mutateAsync: vi.fn() },
      mutateActivity: { isPending: false, mutateAsync: state.mutateActivity },
      create: { isPending: false, mutateAsync: state.createDay },
    }),
    useChecklistMutations: mutations,
    usePhotoMutations: mutations,
    useNoteMutations: mutations,
  };
});
vi.mock('@/components/common/ClientQueryBoundary', () => ({
  ClientQueryBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/trips/detail/TripContextOverview', () => ({ default: () => null }));
vi.mock('@/components/trips/DeferredDialogs', async () => ({
  EditTripDialog: () => null,
  ItineraryDayDialog: ({
    open,
    onSubmit,
    onClose,
  }: {
    open: boolean;
    onSubmit: (data: { title: string; content: string; location: null }) => Promise<void>;
    onClose: () => void;
  }) =>
    open ? (
      <button
        onClick={async () => {
          await onSubmit({ title: 'New day', content: '', location: null });
          onClose();
        }}
      >
        submit-day
      </button>
    ) : null,
  ActivityFormDialog: (await import('@/components/trips/detail/itinerary/ActivityFormDialog'))
    .default,
  NewChecklistSheet: () => null,
  NoteEditDialog: () => null,
  PlanNoteSheet: () => null,
}));
vi.mock('@/components/location/LocationAutocomplete', () => ({ default: () => null }));
vi.mock('@/components/collections/DeferredDialogs', () => ({
  FlightRecordDialog: () => null,
  StayRecordDialog: () => null,
}));
vi.mock('@/components/export', () => ({ ExportMenu: () => null }));
vi.mock('@/components/trips/detail/album', async () => ({
  AlbumShareDialog: () => null,
  PhotoUploadButton: () => <button>upload</button>,
  PhotoLightbox: ({ index }: { index: number | null }) =>
    index === null ? null : <div role="dialog" aria-label="photo" />,
  PhotoGrid: ({
    photos,
    onSelect,
  }: {
    photos: { caption: string }[];
    onSelect: (index: number) => void;
  }) => <button onClick={() => onSelect(0)}>{photos[0].caption}</button>,
  DayPhotoStrip: (await import('@/components/trips/detail/album/DayPhotoStrip')).DayPhotoStrip,
}));
vi.mock('@/components/trips/detail/notes', () => ({
  NoteComposer: () => null,
  NoteCard: () => null,
  NoteEditDialog: () => null,
  PlanNoteSheet: () => null,
}));

import TripExpenses from '@/components/trips/detail/TripExpenses';
import { EMPTY_EXPENSE_FILTERS } from '@/lib/expenseFilters';
import ItineraryPage from '@/app/(app)/trips/[id]/page';
import ChecklistsPage from '@/app/(app)/trips/[id]/checklists/page';
import NotesPage from '@/app/(app)/trips/[id]/notes/page';
import AlbumPage from '@/app/(app)/trips/[id]/album/page';

const cases = [
  { name: 'itinerary', Page: ItineraryPage, editorRole: 'admin', addLabel: 'addDay' },
  { name: 'checklists', Page: ChecklistsPage, editorRole: 'member', addLabel: 'addList' },
  { name: 'album', Page: AlbumPage, editorRole: 'member', addLabel: 'upload' },
  { name: 'notes', Page: NotesPage, editorRole: 'member', addLabel: null },
] as const;

beforeEach(() => {
  state.search = '';
  state.isMember = true;
  state.role = 'admin';
  state.days = [];
  state.readPhotos.mockClear();
  state.photos = [];
  state.photoFailure = null;
  state.createDay.mockReset();
  state.mutateActivity.mockReset();
  state.toast.mockReset();
});
afterEach(cleanup);

/** 頁面內部仍會呼叫 useQueryClient，給一個乾淨的 client 就夠。 */
function renderPage(Page: () => React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const content = () => (
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  );
  const view = render(content());
  return { ...view, refresh: () => view.rerender(content()) };
}

function setupActivityDays() {
  state.days = [1, 2].map((dayNumber) => ({
    id: `day-${dayNumber}`,
    trip_id: 'trip',
    day_number: dayNumber,
    title: `Day title ${dayNumber}`,
    content: '',
    revision: 0,
    location: null,
    created_at: '',
    updated_at: '',
    activities:
      dayNumber === 1
        ? []
        : [
            {
              id: 'meal',
              revision: 0,
              title: 'Dinner',
              type: 'food',
              time: '19:00',
              end_time: null,
              location: null,
              note: '',
              confirmation_code: '',
              attachments: [],
            },
          ],
  }));
}

describe('member photos', () => {
  beforeEach(() => {
    state.photos = [
      { id: 'p', caption: 'Private day', thumb_url: '/day.jpg', itinerary_day_id: 'day-1' },
    ];
  });

  it('requests the album only while there are itinerary days and closes a removed day', () => {
    const view = renderPage(ItineraryPage);
    expect(state.readPhotos).toHaveBeenLastCalledWith('trip', false);
    setupActivityDays();
    view.refresh();
    expect(state.readPhotos).toHaveBeenLastCalledWith('trip', true);
    fireEvent.click(screen.getByRole('button', { name: 'Private day' }));
    expect(screen.getByRole('dialog', { name: 'photo' })).toBeInTheDocument();
    state.days = state.days.slice(1);
    view.refresh();
    expect(screen.queryByRole('dialog', { name: 'photo' })).toBeNull();
  });

  it.each([
    { name: 'itinerary', Page: ItineraryPage },
    { name: 'album', Page: AlbumPage },
  ])('keeps $name photos on network failure and hides them on lost access', ({ Page }) => {
    setupActivityDays();
    const view = renderPage(Page);
    const photo = () => screen.queryByRole('button', { name: 'Private day' });
    const viewer = () => screen.queryByRole('dialog', { name: 'photo' });
    fireEvent.click(screen.getByRole('button', { name: 'Private day' }));
    state.photoFailure = new Error('offline');
    view.refresh();
    expect(photo()).toBeInTheDocument();
    expect(viewer()).toBeInTheDocument();

    state.photoFailure = new ActionQueryError('denied', 'FORBIDDEN');
    view.refresh();
    expect(photo()).toBeNull();
    expect(viewer()).toBeNull();
    state.photoFailure = null;
    view.refresh();
    expect(viewer()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Private day' }));
    state.role = null;
    state.isMember = false;
    view.refresh();
    expect(state.readPhotos).toHaveBeenLastCalledWith('trip', false);
    expect(photo()).toBeNull();
    expect(viewer()).toBeNull();
  });
});

it.each(['Escape', 'close', 'cancel', 'save', 'edit', 'removed'])(
  'returns focus to the activity entry after closing with %s',
  async (action) => {
    setupActivityDays();
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
    const user = userEvent.setup();
    const view = renderPage(ItineraryPage);
    const editing = action === 'edit' || action === 'removed';
    const trigger = editing
      ? screen.getByRole('button', { name: /moreActions.*Dinner/ })
      : screen.getAllByRole('button', { name: 'add' })[1];
    trigger.focus();
    await user.keyboard('{Enter}');
    if (editing) await user.click(screen.getByRole('menuitem', { name: 'edit' }));
    await screen.findByRole('heading', { name: editing ? 'editInDay' : 'addToDay' });
    if (action === 'removed') {
      state.days[1] = { ...state.days[1], activities: [] };
      view.refresh();
    }
    if (action === 'cancel' || action === 'close') {
      await user.click(screen.getByRole('button', { name: action }));
    } else if (action === 'save') {
      fireEvent.change(screen.getByPlaceholderText('titlePlaceholder'), {
        target: { value: 'Walk' },
      });
      await user.click(screen.getByRole('button', { name: 'save' }));
      expect(state.mutateActivity).toHaveBeenCalledOnce();
    } else {
      await user.keyboard('{Escape}');
    }
    const target =
      action === 'removed' ? screen.getByRole('heading', { name: 'Day title 2' }) : trigger;
    await waitFor(() => expect(target).toHaveFocus());
    expect(state.toast).toHaveBeenCalledTimes(action === 'save' ? 1 : 0);
  }
);

it('locks an activity during save, preserves a rejected draft and announces a retry only after exit', async () => {
  setupActivityDays();
  const user = userEvent.setup();
  let finish!: () => void;
  state.mutateActivity.mockRejectedValueOnce(new Error('conflict')).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const dialogsAtSuccess: (HTMLElement | null)[] = [];
  state.toast.mockImplementation(() => dialogsAtSuccess.push(screen.queryByRole('dialog')));
  renderPage(ItineraryPage);
  const trigger = screen.getAllByRole('button', { name: 'add' })[1];
  await user.click(trigger);
  const title = await screen.findByPlaceholderText('titlePlaceholder');
  await user.type(title, 'Walk');
  const save = screen.getByRole('button', { name: 'save' });
  await user.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  expect(title).toHaveValue('Walk');
  await user.dblClick(save);
  await user.keyboard('{Escape}');
  expect(title).toBeDisabled();
  expect(save).toBeDisabled();
  expect(state.mutateActivity).toHaveBeenCalledTimes(2);
  expect(state.toast).not.toHaveBeenCalled();
  await act(async () => finish());
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(dialogsAtSuccess).toEqual([null]);
  expect(state.toast).toHaveBeenCalledWith({ title: 'addedToDay', type: 'background' });
});

it.each(['Escape', 'cancel', 'confirm'])(
  'returns focus to a usable day control after closing activity deletion with %s',
  async (action) => {
    setupActivityDays();
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
    const user = userEvent.setup();
    renderPage(ItineraryPage);
    const menu = screen.getByRole('button', { name: /moreActions.*Dinner/ });
    const add = screen.getAllByRole('button', { name: 'add' })[1];
    menu.focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'remove' }));
    if (action === 'Escape') await user.keyboard('{Escape}');
    else await user.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(action === 'confirm' ? add : menu).toHaveFocus());
    expect(state.mutateActivity).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
    expect(state.toast).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
  }
);

it.each([
  { offset: 1, time: '22:25', end: '00:20', expected: '2026-01-02 00:20' },
  { offset: -1, time: '22:25', end: '00:20', expected: '2025-12-31 00:20' },
  { offset: null, time: '22:25', end: '00:20', expected: 'unconfirmed 00:20' },
  { offset: 1, time: null, end: null, expected: '2026-01-02 unknown' },
])(
  'single activity deletion describes its end date ($offset, $time)',
  async ({ offset, time, end, expected }) => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
    state.days = [
      {
        id: 'day',
        trip_id: 'trip',
        day_number: 1,
        title: 'Departure',
        content: '',
        revision: 0,
        location: null,
        created_at: '',
        updated_at: '',
        activities: [
          {
            id: 'flight',
            revision: 0,
            title: 'Overnight flight',
            type: 'flight',
            time,
            end_time: end,
            end_day_offset: offset,
            location: null,
            note: '',
            confirmation_code: '',
            attachments: [],
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderPage(ItineraryPage);
    await user.click(screen.getByRole('button', { name: /moreActions.*Overnight flight/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'remove' }));
    const confirmation = screen.getByRole('alertdialog');
    expect(confirmation).toHaveTextContent(`departure 2026-01-01 ${time ?? 'unknown'}`);
    expect(confirmation).toHaveTextContent(expected);
  }
);

describe('empty states follow what the viewer may actually do', () => {
  it.each(cases)('$name tells an editor how to start', ({ Page, editorRole, addLabel }) => {
    state.role = editorRole;
    renderPage(Page);
    expect(screen.getByText('emptyStateHint')).toBeInTheDocument();
    expect(screen.queryByText('emptyStateHintReadOnly')).not.toBeInTheDocument();
    if (addLabel) expect(screen.getByRole('button', { name: addLabel })).toBeInTheDocument();
  });

  it.each(cases)('$name explains the wait instead of a missing button', ({ Page, addLabel }) => {
    state.isMember = false;
    state.role = null;
    renderPage(Page);
    expect(screen.getByText('emptyStateHintReadOnly')).toBeInTheDocument();
    expect(screen.queryByText('emptyStateHint')).not.toBeInTheDocument();
    if (addLabel) expect(screen.queryByRole('button', { name: addLabel })).not.toBeInTheDocument();
  });

  it.each([
    { role: 'member', isMember: true, hint: 'clickToAdd' },
    { role: null, isMember: false, hint: 'noExpensesReadOnly' },
  ])('expenses explain what a $role can do', ({ isMember, hint }) => {
    render(
      <TripExpenses
        tripId="trip"
        expenses={[]}
        members={[]}
        isCurrentUserMember={isMember}
        isCurrentUserAdmin={false}
        filters={EMPTY_EXPENSE_FILTERS}
        onFiltersChange={vi.fn()}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it('itinerary does not point a non-admin member at the add-day button', () => {
    state.role = 'member';
    renderPage(ItineraryPage);
    expect(screen.getByText('emptyStateHintReadOnly')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'addDay' })).not.toBeInTheDocument();
  });

  it('itinerary omits the built-in AI import entry while keeping manual day creation for admins', () => {
    state.role = 'admin';
    renderPage(ItineraryPage);
    expect(screen.queryByRole('button', { name: /aiImport/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'addDay' })).toBeInTheDocument();
  });
});

it('focuses a newly created day after a delayed itinerary refresh', async () => {
  const created = {
    id: 'new-day',
    trip_id: 'trip',
    day_number: 3,
    title: 'New day',
    content: '',
    revision: 0,
    location: null,
    activities: [],
    created_at: '',
    updated_at: '',
  };
  state.createDay.mockResolvedValue(created);
  const scrollIntoView = vi.fn();
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrollIntoView;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={client}>
      <ItineraryPage />
    </QueryClientProvider>
  );
  try {
    const { rerender } = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'addDay' }));
    fireEvent.click(screen.getByRole('button', { name: 'submit-day' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'submit-day' })).toBeNull());
    // Let the initial frame pass while the refreshed itinerary still has no card.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
    state.days = [created];
    rerender(page());
    await waitFor(() => expect(document.getElementById('itinerary-day-3')).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledOnce();
  } finally {
    Element.prototype.scrollIntoView = previous;
  }
});

it('resolves an expense shortcut on the current day by activity ID, and never focuses a member link for a visitor', async () => {
  state.search = 'activity=meal';
  setupActivityDays();
  state.role = null;
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  try {
    const view = renderPage(ItineraryPage);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    state.role = 'member';
    view.refresh();
    await waitFor(() =>
      expect(document.getElementById('itinerary-activity-day-2-meal')).toHaveFocus()
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();
  } finally {
    Element.prototype.scrollIntoView = previous;
  }
});
