import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Itinerary } from '@travel-budget/contracts';
import {
  DayController,
  selectedToday,
  type Choice,
  type ChoiceStore,
  type Device,
} from './controller';
import { saveForToday } from './save';
import { deviceZone, upcoming, type DayPlan } from './plan';

const day = '2026-04-28';
const at = (time: string) => new Date(day + 'T' + time + ':00');
const tripId = 'a'.repeat(24);
const owner = { environment: 'https://local.invalid', accountId: 'b'.repeat(24) };
const choice: Choice = {
  ...owner,
  tripId,
  day,
  zone: deviceZone(),
  widget: true,
  lead: 15,
  liveUntil: null,
};
const trip: Itinerary = {
  tripId,
  startDate: day,
  endDate: day,
  days: [
    {
      id: 'c'.repeat(24),
      dayNumber: 1,
      date: day,
      outsideTripRange: false,
      title: 'private',
      content: 'secret',
      location: null,
      activities: [
        {
          id: 'd'.repeat(24),
          title: 'restaurant',
          confirmationCode: 'private',
          type: 'sightseeing',
          time: '14:00',
          endTime: null,
          travelTime: { mode: 'metro', minutes: 30 },
          location: null,
          locationName: 'home',
          note: '',
        },
      ],
    },
  ],
};
const preview = upcoming(trip, at('12:00'), 15).entries;
const plan: DayPlan = { entries: preview, locale: 'en', widget: true, liveUntil: null };
const ok = () => true;
function setup(initial: string | null = null) {
  let value = initial;
  const store = {
    read: vi.fn(async () => value),
    remove: vi.fn(async () => {
      value = null;
    }),
    save: vi.fn(async (input: string) => {
      value = input;
    }),
  } satisfies ChoiceStore;
  const device = {
    journeyCapabilities: vi.fn(async () => ({
      widget: true,
      live: true,
      running: false,
      alerts: true,
      scheduled: 0,
    })),
    requestJourneyAlerts: vi.fn(async () => true),
    syncJourney: vi.fn(async (_json: string, _manual: boolean) => {}),
    clearJourney: vi.fn(async () => {}),
  } satisfies Device;
  const controller = new DayController(device, store);
  const read = vi.fn(async (): Promise<Itinerary | undefined> => trip);
  const request = {
    controller,
    selection: choice,
    locale: plan.locale,
    preview,
    current: ok,
    read,
    now: () => at('12:00'),
  };
  return { controller, store, device, value: () => value, read, request };
}
afterEach(() => {
  vi.useRealTimers();
});

describe('one device schedule', () => {
  it('persists the owner separately, projects times only, and does not cancel a pending alarm as its minute arrives', async () => {
    const { controller, device, value, request } = setup();
    expect(await saveForToday(request)).toBe('enabled');
    expect(JSON.parse(value()!)).toEqual(choice);
    const active = controller.getSnapshot().selection!;
    expect(JSON.parse(device.syncJourney.mock.calls[0][0])).toEqual(plan);
    expect(device.syncJourney.mock.calls[0][1]).toBe(true);
    vi.useFakeTimers().setSystemTime(at('13:15'));
    await controller.apply(
      active,
      { ...plan, entries: upcoming(trip, at('13:15'), 15).entries },
      false,
      ok
    );
    expect(device.syncJourney).toHaveBeenCalledTimes(1);
    const updated = {
      ...plan,
      locale: 'jp' as const,
      tripId,
      entries: [{ ...preview[0], title: 'private' }],
    };
    await controller.apply(active, updated, false, ok);
    const [json, manual] = device.syncJourney.mock.calls.at(-1)!;
    expect(JSON.parse(json)).toEqual({ ...plan, locale: 'jp' });
    expect(manual).toBe(false);
    expect(device.requestJourneyAlerts).toHaveBeenCalledTimes(1);
  });
  it('accepts the restored selection for the matching owner and visible trip only', async () => {
    const { controller, device } = setup(JSON.stringify(choice));
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    await controller.restore(owner, day, choice.zone);
    const saved = controller.getSnapshot().selection;
    expect(saved).toEqual(choice);
    expect(selectedToday(saved, owner, day, choice.zone, ok)).toBe(true);
    expect(selectedToday(saved, owner, day, choice.zone, () => false)).toBe(false);
    expect(selectedToday(saved, null, day, choice.zone, ok)).toBe(false);
    expect(device.syncJourney).not.toHaveBeenCalled();
    unsubscribe();
    await controller.clear();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(device.clearJourney).toHaveBeenCalledOnce();
  });
  it.each([
    { ...choice, environment: 'staging' },
    { ...choice, accountId: 'c'.repeat(24) },
    { ...choice, day: '2026-04-27' },
    { ...choice, zone: 'Other' },
  ])('forgets another account, installation environment, date or zone', async (saved) => {
    const { controller, device, value } = setup(JSON.stringify(saved));
    expect(selectedToday(saved, owner, day, choice.zone, ok)).toBe(false);
    await controller.restore(owner, day, choice.zone);
    expect(controller.getSnapshot()).toEqual({ ready: true, failed: false, selection: null });
    expect(value()).toBeNull();
    expect(device.clearJourney).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    'bad',
    JSON.stringify({ ...choice, secret: 'foreign' }),
    JSON.stringify({ ...choice, lead: 1 }),
  ])('purges orphaned or malformed consent', async (raw) => {
    const { controller, device, value } = setup(raw);
    await controller.restore(owner, day, choice.zone);
    expect(controller.getSnapshot()).toEqual({ ready: true, failed: !!raw, selection: null });
    expect(device.clearJourney).toHaveBeenCalledOnce();
    expect(value()).toBeNull();
  });
  it('rejects broader native requests and ignores an old background observer after replacing trips', async () => {
    const { controller, device } = setup();
    const narrowed = { ...choice, lead: null };
    await expect(controller.apply(narrowed, plan, true, ok)).rejects.toThrow();
    await expect(controller.apply({ ...choice, widget: false }, plan, true, ok)).rejects.toThrow();
    await expect(
      controller.apply(choice, { ...plan, liveUntil: preview[0].start }, true, ok)
    ).rejects.toThrow();
    expect(device.syncJourney).not.toHaveBeenCalled();
    await controller.apply(choice, plan, true, ok);
    const earlier = controller.getSnapshot().selection!;
    const changed = { ...choice, tripId: 'd'.repeat(24) };
    await controller.apply(changed, plan, true, ok);
    expect(await controller.apply(earlier, { ...plan, locale: 'zh' }, false, ok)).toBe(false);
    expect(controller.getSnapshot().selection).toEqual(changed);
    expect(device.syncJourney).toHaveBeenCalledTimes(2);
  });
  it.each(['sync', 'save', 'remove'])(
    'rolls back after a failed %s and can retry',
    async (stage) => {
      const { controller, device, store, value } = setup(JSON.stringify(choice));
      const fail =
        stage === 'sync' ? device.syncJourney : stage === 'save' ? store.save : store.remove;
      fail.mockRejectedValueOnce(new Error('interrupted'));
      await expect(controller.apply(choice, plan, true, ok)).rejects.toThrow();
      expect(controller.getSnapshot()).toEqual({ ready: true, failed: true, selection: null });
      expect(device.clearJourney).toHaveBeenCalledOnce();
      expect(value()).toBeNull();
      expect(await controller.apply(choice, plan, true, ok)).toBe(true);
      expect(controller.getSnapshot().failed).toBe(false);
    }
  );
  it('reports incomplete cleanup, but always attempts both operations and supports retry', async () => {
    const { controller, device, value } = setup(JSON.stringify(choice));
    device.clearJourney.mockRejectedValueOnce(new Error('unavailable'));
    await expect(controller.clear()).rejects.toThrow();
    expect(value()).toBeNull();
    expect(controller.getSnapshot().failed).toBe(true);
    await controller.clear();
    expect(controller.getSnapshot().failed).toBe(false);
  });
  it('serializes logout behind an in-flight native write without restoring consent', async () => {
    const { controller, device, value } = setup();
    let close: Promise<void> | undefined;
    device.syncJourney.mockImplementationOnce(async () => {
      close = controller.clear();
    });
    expect(await controller.apply(choice, plan, true, ok)).toBe(false);
    await close;
    expect(controller.getSnapshot().selection).toBeNull();
    expect(value()).toBeNull();
    expect(device.clearJourney).toHaveBeenCalled();
  });
});

describe('explicit consent for today', () => {
  it('does not request notifications for a widget alone', async () => {
    const { request, device } = setup();
    const entries = upcoming(trip, at('12:00'), null).entries;
    expect(
      await saveForToday({ ...request, selection: { ...choice, lead: null }, preview: entries })
    ).toBe('enabled');
    expect(device.requestJourneyAlerts).not.toHaveBeenCalled();
    expect(JSON.parse(device.syncJourney.mock.calls[0][0]).entries[0].alert).toBeNull();
  });
  it('refuses an expired reminder without prompting', async () => {
    const { request, device } = setup();
    const entries = upcoming(trip, at('13:16'), 15).entries;
    expect(await saveForToday({ ...request, preview: entries, now: () => at('13:16') })).toBe(
      'noAlert'
    );
    expect(device.requestJourneyAlerts).not.toHaveBeenCalled();
  });
  it('keeps existing settings when notification permission is denied', async () => {
    const { request, read, device, value } = setup(JSON.stringify(choice));
    device.requestJourneyAlerts.mockResolvedValue(false);
    expect(await saveForToday(request)).toBe('permission');
    expect(read).not.toHaveBeenCalled();
    expect(value()).toBe(JSON.stringify(choice));
    expect(device.syncJourney).not.toHaveBeenCalled();
  });
  it('does not re-enable after logout in the permission prompt', async () => {
    const { request, device, controller, read } = setup();
    device.requestJourneyAlerts.mockImplementationOnce(async () => {
      await controller.clear();
      return true;
    });
    expect(await saveForToday(request)).toBe('changed');
    expect(read).not.toHaveBeenCalled();
    expect(device.syncJourney).not.toHaveBeenCalled();
  });
  it('rechecks membership, calendar, activity and countdown after confirmation', async () => {
    const { request, device, read } = setup();
    expect(await saveForToday({ ...request, selection: { ...choice, day: '2026-04-29' } })).toBe(
      'changed'
    );
    expect(await saveForToday({ ...request, selection: { ...choice, zone: 'Other' } })).toBe(
      'changed'
    );
    expect(await saveForToday({ ...request, current: () => false })).toBe('changed');
    expect(device.requestJourneyAlerts).not.toHaveBeenCalled();
    read
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ...trip, tripId: 'c'.repeat(24) })
      .mockResolvedValueOnce({ ...trip, days: [] });
    for (let i = 0; i < 3; i++) expect(await saveForToday(request)).toBe('changed');
    expect(await saveForToday({ ...request, now: () => at('13:16') })).toBe('changed');
    expect(
      await saveForToday({ ...request, selection: { ...choice, liveUntil: +at('15:00') } })
    ).toBe('changed');
    expect(
      await saveForToday({
        ...request,
        selection: { ...choice, liveUntil: +at('14:00') },
        now: () => at('05:59'),
      })
    ).toBe('changed');
    expect(device.syncJourney).not.toHaveBeenCalled();
  });
});
