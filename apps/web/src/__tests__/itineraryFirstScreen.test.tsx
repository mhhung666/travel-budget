import { locationForViewer } from '@/lib/places/project';
import { dayActivitiesToDrafts, draftsToPayload } from '@/lib/activityDraft';
import type * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { projectItineraryContinuations, activityAnchorId } from '@/lib/itineraryContinuations';
import TripContextOverview from '@/components/trips/detail/TripContextOverview';
import { ItineraryDayCard, ItineraryDayNav } from '@/components/trips/detail/itinerary';
import type { Activity, Checklist, ItineraryDay, Trip } from '@/types';

vi.mock('@/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ymd = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const baseTrip: Trip = {
  id: 'trip-1',
  name: 'Kyoto',
  description: '',
  start_date: ymd(10),
  end_date: ymd(14),
  destination_location: null,
  hash_code: 'abc123',
  created_at: '2026-06-01T00:00:00.000Z',
  archived_at: null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
};

const activity = (overrides: Partial<Activity> = {}): Activity => ({
  revision: 1,
  id: 'act-1',
  time: '23:59',
  end_time: null,
  title: 'Dinner',
  type: 'food',
  location: null,
  note: '',
  confirmation_code: '',
  attachments: [],
  ...overrides,
});

const day = (dayNumber: number, activities: Activity[] = []): ItineraryDay => ({
  revision: 1,
  id: `day-${dayNumber}`,
  trip_id: 'trip-1',
  day_number: dayNumber,
  title: `Day title ${dayNumber}`,
  content: '',
  location: null,
  activities,
  created_at: '2026-06-01T00:00:00.000Z',
  updated_at: '2026-06-01T00:00:00.000Z',
});

const overviewProps = {
  days: [] as ItineraryDay[],
  todaySpent: 0,
  isMember: true,
  isAdmin: false,
  onEdit: vi.fn(),
  onAddExpense: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('itinerary first screen', () => {
  it('keeps the recap and personal payment status private even if a stale recap prop is present', () => {
    const trip = { ...baseTrip, start_date: ymd(-4), end_date: ymd(-1) };
    const recap = {
      status: 'others' as const,
      days: 4,
      expenseCount: 2,
      paid: 80,
      share: 80,
      average: 20,
      remaining: -10,
      balance: 0,
      total: 100,
      transfers: 1,
      mine: 0,
      payments: 0,
    };
    const { rerender } = render(
      <TripContextOverview {...overviewProps} trip={trip} recap={recap} />
    );
    expect(screen.getByTestId('trip-recap')).toHaveTextContent('others');
    expect(screen.getByTestId('trip-recap')).toHaveTextContent('over');
    expect(screen.getByRole('link', { name: 'check' })).toHaveAttribute(
      'href',
      '/trips/abc123/settlement'
    );
    rerender(<TripContextOverview {...overviewProps} trip={trip} recap={recap} isMember={false} />);
    expect(screen.queryByTestId('trip-recap')).toBeNull();
    rerender(<TripContextOverview {...overviewProps} trip={baseTrip} recap={recap} />);
    expect(screen.queryByTestId('trip-recap')).toBeNull();
  });

  it('condenses the pre-trip state into one line', () => {
    const checklists = [{ items: [{ done: true }, { done: true }] }] as unknown as Checklist[];
    render(<TripContextOverview {...overviewProps} trip={baseTrip} checklists={checklists} />);

    expect(screen.getByText('startsIn · checklistDone')).not.toBeNull();
    expect(screen.queryByRole('link', { name: 'viewChecklist' })).toBeNull();
  });

  it('omits checklist status until checklists have loaded', () => {
    render(<TripContextOverview {...overviewProps} trip={baseTrip} />);

    expect(screen.getByText('startsIn')).not.toBeNull();
  });

  it('points ongoing trips at today and the next activity', () => {
    const trip = { ...baseTrip, start_date: ymd(-1), end_date: ymd(2) };
    render(
      <TripContextOverview {...overviewProps} trip={trip} days={[day(1), day(2, [activity()])]} />
    );

    expect(screen.getByText('heading')).toBeInTheDocument();
    expect(screen.getByText('next')).toBeInTheDocument();
    expect(screen.getByText('spent')).toBeInTheDocument();
    expect(screen.queryByText('noBudget')).toBeNull();
    expect(screen.queryByText('remaining')).toBeNull();
    expect(screen.getByRole('link', { name: 'viewToday' }).getAttribute('href')).toBe(
      '#itinerary-day-2'
    );
  });

  it('says today is done instead of pointing back at a past activity', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 17, 20, 0));
    try {
      const trip = { ...baseTrip, start_date: ymd(-1), end_date: ymd(2) };
      render(
        <TripContextOverview
          {...overviewProps}
          trip={trip}
          days={[day(2, [activity({ time: '09:00', title: 'Breakfast' })])]}
        />
      );

      expect(screen.getByText('done')).toBeInTheDocument();
      expect(screen.queryByText('next')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('jumps between days from the sticky day switcher', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const days = [day(1), day(2), day(3)];
    render(
      <>
        <ItineraryDayNav
          days={days}
          datesByDayId={new Map(days.map((d) => [d.id, null]))}
          todayDayNumber={2}
        />
        {days.map((d) => (
          <div key={d.id} id={`itinerary-day-${d.day_number}`} />
        ))}
      </>
    );

    expect(screen.getByRole('navigation', { name: 'dayNav' })).not.toBeNull();
    expect(screen.getByText('today')).not.toBeNull();
    const day3 = screen.getByRole('button', { name: /Day 3/ });
    fireEvent.click(day3);

    expect(scrollTo).toHaveBeenCalledOnce();
    scrollTo.mockRestore();
    expect(day3.getAttribute('aria-current')).toBe('location');
  });
});

describe('itinerary day card actions', () => {
  beforeEach(() => {
    // Radix dropdown relies on pointer capture APIs jsdom lacks.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
  });

  const renderCard = (
    isAdmin: boolean,
    importedActivityIds = new Set<string>(),
    cardDay = day(1, [activity({ type: 'flight', title: 'BR 198' })]),
    extra: Partial<Parameters<typeof ItineraryDayCard>[0]> = {}
  ) => {
    const handlers = {
      onEdit: vi.fn(),
      onAddActivity: vi.fn(),
      onDelete: vi.fn(),
      onEditActivity: vi.fn(),
      onDeleteActivity: vi.fn(),
      onImportActivity: vi.fn(),
    };
    render(
      <ItineraryDayCard
        day={cardDay}
        tripId="trip-1"
        isAdmin={isAdmin}
        importedActivityIds={importedActivityIds}
        photos={[]}
        onSelectPhoto={vi.fn()}
        {...handlers}
        {...extra}
      />
    );
    return handlers;
  };

  it('shows the verified day and activity labels while submitting only the original picker fields', () => {
    const source = {
      name: '香港',
      country_code: 'CN',
      display_name: '沙田區, 香港, 中國',
      lat: 22.39,
      lon: 114.19,
    };
    const row = day(4, [activity({ location: locationForViewer(source, true) })]);
    row.location = locationForViewer(
      {
        name: 'Sisa Chorakhe Yai',
        country_code: 'TH',
        lat: 13.681,
        lon: 100.747,
        display_name: '素万那普国际机场, Sisa Chorakhe Yai, Thailand',
        names: { zh: '素万那普国际机场' },
      },
      true
    );
    renderCard(true, new Set(), row);
    expect(screen.getByText('🇹🇭 素萬那普國際機場')).toBeVisible();
    expect(screen.getByText('🇭🇰 沙田')).toBeVisible();
    expect(screen.queryByText(/🇨🇳|Sisa Chorakhe Yai|素万那普国际机场/)).toBeNull();
    const drafts = dayActivitiesToDrafts(row.activities);
    expect(drafts[0].location?.place?.id).toBe('hk:sha-tin');
    expect(draftsToPayload(drafts)[0].location).toEqual(source);
  });

  const booking = day(1, [
    activity({
      title: 'BR 198',
      type: 'flight',
      time: '23:59',
      end_time: '03:25',
      end_day_offset: 1,
      confirmation_code: 'PNR-123',
      ticket_details: { kind: 'flight', fields: { flightNumber: 'BR198', seat: '21A' } },
    }),
  ]);

  it('lets a member open the booking with Enter and returns focus without editing or recording', async () => {
    const user = userEvent.setup();
    const onRecord = vi.fn();
    const handlers = renderCard(false, new Set(), booking, {
      date: '2028-02-29',
      isMember: true,
      onRecord,
    });
    const trigger = screen.getByRole('button', { name: 'viewActivity' });
    trigger.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'activityDetails' });
    expect(within(dialog).getByRole('region', { name: 'BR 198' })).toHaveAttribute('tabindex', '0');
    expect(dialog).toHaveTextContent('2028-02-29 23:59');
    expect(dialog).toHaveTextContent('2028-03-01 03:25');
    expect(dialog).toHaveTextContent('21A');
    expect(within(dialog).getByText('PNR-123')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(handlers.onEditActivity).not.toHaveBeenCalled();
    expect(onRecord).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /recordFor/ }));
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not reveal private booking data to a non-member even with stale activity props', () => {
    renderCard(false, new Set(), booking, { isMember: false });
    expect(screen.getByText('BR 198')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'viewActivity' })).toBeNull();
    expect(screen.queryByText(/PNR-123|21A|viewTicketDetails/)).toBeNull();
  });

  it('opens a member expense from its source day and exposes both expense links', () => {
    const onRecord = vi.fn();
    const items = ['first', 'second'].map((id) => ({
      id,
      date: '2028-02-29',
      amount: 10,
      description: id,
    }));
    renderCard(false, new Set(), day(3, [activity({ end_day_offset: 1 })]), {
      date: '2028-02-29',
      onRecord,
      expenseCurrency: 'USD',
      dayTotal: 10,
      expenseGroups: new Map([['act-1', { activityId: 'act-1', total: 20, myShare: 4, items }]]),
    });
    fireEvent.click(screen.getByRole('button', { name: /recordFor/ }));
    expect(onRecord).toHaveBeenCalledWith({
      link: { dayId: 'day-3', activityId: 'act-1' },
      description: 'Dinner',
      category: 'food',
      date: '2028-02-29',
    });
    expect(screen.getByText(/myShare/)).toBeInTheDocument();
    expect(screen.getByText(/dayTotal/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/spending/));
    for (const item of items)
      expect(screen.getByText(item.description).closest('a')).toHaveAttribute(
        'href',
        '/trips/trip-1/expenses?expense=' + item.id
      );
  });

  it.each([
    { time: '22:25', end_time: '00:20', end_day_offset: 1, shown: ['22:25', '00:20 +1'] },
    { time: '09:00', end_time: null, end_day_offset: 0, shown: ['09:00'] },
    { time: null, end_time: '10:00', end_day_offset: 0, shown: ['10:00'] },
    { time: null, end_time: null, end_day_offset: null, shown: [] },
  ])(
    'renders only supplied clocks with no repeated date paragraph: $shown',
    ({ shown, ...fields }) => {
      renderCard(false, new Set(), day(1, [activity({ ...fields, type: 'other' })]));
      const row = document.getElementById(activityAnchorId('day-1', 'act-1'))!;
      const clock = row.querySelector('[data-activity-clock]');
      if (shown.length) expect(clock?.textContent).toBe(shown.join(''));
      else {
        expect(clock).toBeNull();
        expect(row.className).not.toContain('max-content');
      }
      expect(row.textContent).not.toMatch(/unknown|時間未定|Departure|出發|→/);
      expect(row.textContent).not.toContain('nextDay');
    }
  );
  it('shows the editable default as a single heading and a single localized date', () => {
    const date = '2028-02-29';
    renderCard(true, new Set(), { ...day(1), title: 'dayLabel · ' + date }, { date });
    expect(screen.getByRole('heading', { name: 'dayLabel' })).toBeVisible();
    expect(document.querySelectorAll('time[datetime="2028-02-29"]')).toHaveLength(1);
    expect(screen.queryByText('Day 1')).toBeNull();
    expect(screen.queryByText(/dayLabel ·/)).toBeNull();
  });

  it('keeps day settings beside the heading in a bounded grid instead of a wrapped full row', () => {
    renderCard(true);
    const control = screen.getByRole('button', { name: 'dayActions' });
    expect(control.parentElement?.className).toContain('max-w-36');
    expect(control.parentElement?.parentElement?.className).toContain(
      'grid-cols-[minmax(0,1fr)_auto]'
    );
  });
  it('offers notes and add activity on an empty day without the Markdown placeholder', async () => {
    const user = userEvent.setup();
    const empty = day(1);
    const handlers = renderCard(true, new Set(), empty);
    expect(screen.queryByText('dayContentPlaceholder')).toBeNull();
    expect(screen.getByText('empty')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'addDayNotes' }));
    expect(handlers.onEdit).toHaveBeenCalledWith(empty, 'notes');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(handlers.onAddActivity).toHaveBeenCalledWith(empty);
    await user.click(screen.getByRole('button', { name: 'dayActions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'editDay' }));
    expect(handlers.onEdit).toHaveBeenLastCalledWith(empty);
  });

  it('keeps read-only empty days free of editing prompts', () => {
    renderCard(false, new Set(), day(1));
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('dayContentPlaceholder')).toBeNull();
  });

  it('tucks activity edit and remove behind the overflow menu', async () => {
    const user = userEvent.setup();
    const handlers = renderCard(true);

    expect(screen.queryByRole('button', { name: 'edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'remove' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /moreActions · .*23:59.* · BR 198/ }));
    expect(screen.getByRole('menu')).toHaveTextContent('BR 198');
    await user.click(await screen.findByRole('menuitem', { name: 'remove' }));

    expect(handlers.onDeleteActivity).toHaveBeenCalledOnce();
  });

  it('opens the same menu on a touch hold without also opening details', async () => {
    const user = userEvent.setup();
    const handlers = renderCard(true);
    const trigger = screen.getByRole('button', { name: 'viewActivity' });
    const touch = new Event('pointerdown', { bubbles: true });
    Object.defineProperties(touch, { pointerType: { value: 'touch' }, timeStamp: { value: 1 } });
    fireEvent(trigger, touch);
    fireEvent.click(trigger, { detail: 1 });
    await user.click(await screen.findByRole('menuitem', { name: 'edit' }));
    expect(handlers.onEditActivity).toHaveBeenCalledOnce();
    expect(handlers.onDeleteActivity).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('handles the native context menu without granting edit access or opening details', async () => {
    renderCard(false, new Set(), booking, { isMember: true });
    const trigger = screen.getByRole('button', { name: 'viewActivity' });
    fireEvent.contextMenu(trigger);
    fireEvent.click(trigger, { detail: 1 });
    expect(await screen.findByRole('menuitem', { name: 'importToCollections' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'edit' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'remove' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps collection import available to non-admin members', async () => {
    const user = userEvent.setup();
    const handlers = renderCard(false);

    expect(screen.queryByRole('button', { name: 'dayActions' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /moreActions/ }));
    expect(screen.queryByRole('menuitem', { name: 'edit' })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'importToCollections' }));

    expect(handlers.onImportActivity).toHaveBeenCalledOnce();
  });

  it('shows only the imported badge when nothing else is actionable', () => {
    renderCard(false, new Set(['act-1']));

    expect(screen.queryByRole('button', { name: /moreActions/ })).toBeNull();
    expect(screen.getByText('imported')).not.toBeNull();
  });
});

it('CD3 preserves actual activity counts and focuses the original row from a continuation-only day', () => {
  const source = day(1, [
    activity({ end_day_offset: 1, end_time: '00:20', title: 'Original flight' }),
  ]);
  const target = day(2);
  const hints = projectItineraryContinuations([source, target]);
  const renderDay = (d: ItineraryDay) => (
    <ItineraryDayCard
      key={d.id}
      day={d}
      continuations={hints.get(d.id)}
      tripId="trip-1"
      isAdmin={false}
      importedActivityIds={new Set()}
      photos={[]}
      onSelectPhoto={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onAddActivity={vi.fn()}
      onEditActivity={vi.fn()}
      onDeleteActivity={vi.fn()}
      onImportActivity={vi.fn()}
    />
  );
  render(
    <>
      {renderDay(source)}
      {renderDay(target)}
    </>
  );
  expect(screen.getByText('0')).toBeDefined();
  expect(screen.getByText('1')).toBeDefined();
  expect(screen.getByText('empty')).toBeDefined();
  const original = document.getElementById(activityAnchorId(source.id, source.activities[0].id))!;
  const scroll = vi.fn();
  original.scrollIntoView = scroll;
  fireEvent.click(screen.getByRole('button', { name: /view · source/ }));
  expect(document.activeElement).toBe(original);
  expect(original.className).toContain('focus:ring-2');
  expect(scroll).toHaveBeenCalledOnce();
});

it('offers today activity shortcuts, a personal overrun and upcoming member bookings only', async () => {
  const onAddExpense = vi.fn();
  const props = {
    ...overviewProps,
    trip: { ...baseTrip, start_date: '2028-02-28', end_date: '2028-03-01' },
    now: new Date(2028, 1, 29, 9, 30),
    budgetTotal: 50,
    mySpent: 50.01,
    todaySpent: 110,
    onAddExpense,
    days: [
      day(1, [
        activity({
          id: 'flight',
          title: 'Flight',
          time: '22:00',
          end_day_offset: 1,
          end_time: '10:30',
          confirmation_code: 'A1',
        }),
      ]),
      day(2, [activity({ id: 'meal', time: '11:00', title: 'Lunch' })]),
      day(3, [
        activity({ id: 'concert', time: '20:00', title: 'Concert', confirmation_code: 'B2' }),
      ]),
    ],
  };
  const { rerender } = render(<TripContextOverview {...props} />);
  expect(screen.getByText('over')).toBeInTheDocument();
  expect(screen.getByText(/0\.01/)).toBeInTheDocument();
  expect(screen.getByText('A1')).toBeInTheDocument();
  expect(screen.getByText('B2')).toBeInTheDocument();
  expect(screen.getAllByText('Lunch')[0].closest('a')).toHaveAttribute(
    'href',
    '#itinerary-activity-day-2-meal'
  );
  expect(screen.queryByRole('button', { name: 'quickExpense' })).toBeNull();
  expect(onAddExpense).not.toHaveBeenCalled();
  rerender(<TripContextOverview {...props} isMember={false} />);
  expect(screen.queryByTestId('trip-today')).toBeNull();
  expect(screen.queryByText('B2')).toBeNull();
  expect(screen.queryByText('over')).toBeNull();
});
it('shows empty day status without duplicating the persistent expense action', () => {
  const trip = { ...baseTrip, start_date: '2028-02-28', end_date: '2028-03-01' };
  render(<TripContextOverview {...overviewProps} trip={trip} now={new Date(2028, 1, 29)} />);
  expect(screen.getByText('empty')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'viewToday' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'quickExpense' })).toBeNull();
});
