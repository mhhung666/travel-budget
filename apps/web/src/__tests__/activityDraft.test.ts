import { describe, expect, it } from 'vitest';
import {
  dayActivitiesToDrafts,
  draftsToPayload,
  makeEmptyActivity,
  draftTransportProblem,
} from '@/lib/activityDraft';
import type { Activity } from '@/types';

describe('activity draft identity', () => {
  it('keeps stored identity through editing even if the render key changes', () => {
    const activity: Activity = {
      revision: 0,
      id: '507f1f77bcf86cd799439015',
      title: 'Original',
      type: 'other',
      time: null,
      end_time: null,
      location: null,
      location_name: '',
      note: '',
      confirmation_code: '',
      attachments: [],
    };
    const [draft] = dayActivitiesToDrafts([activity]);
    draft.key = 'different-render-key';
    draft.title = 'Edited';
    expect(draftsToPayload([draft])[0]).toMatchObject({ id: activity.id, title: 'Edited' });
  });

  it('preserves travel mode and distinguishes clearing from a legacy payload', () => {
    const stop = {
      ...makeEmptyActivity(),
      title: 'Tower',
      travelMode: 'metro' as const,
      travelMinutes: '25',
    };
    expect(draftsToPayload([stop])[0].travel_time).toEqual({ mode: 'metro', minutes: 25 });
    expect(draftsToPayload([{ ...stop, travelMinutes: '' }])[0].travel_time).toBeNull();
    expect(draftsToPayload([{ ...makeEmptyActivity(), title: 'Walk' }])[0]).not.toHaveProperty(
      'travel_time'
    );
  });

  it('marks new activities explicitly without sending their temporary render keys', () => {
    const draft = makeEmptyActivity();
    draft.title = 'New';
    const [payload] = draftsToPayload([draft]);
    expect(draft.key).toBeTruthy();
    expect(payload.id).toBeNull();
    expect(payload).not.toHaveProperty('key');
  });
});

describe('transport draft rules', () => {
  it('needs a complete pair or matching ticket and explicit date on a new overnight route', () => {
    const leg = { ...makeEmptyActivity(), title: 'Ride', type: 'ground_transport' as const };
    expect(draftTransportProblem(leg)).toBe('endpoints');
    expect(
      draftTransportProblem({
        ...leg,
        ticketDetails: { kind: 'flight', fields: { from: 'TPE', to: 'HKG' } },
      })
    ).toBe('endpoints');
    const train = {
      ...leg,
      ticketDetails: {
        kind: 'rail' as const,
        fields: { fromStation: '陽朔', toStation: '廣州南' },
      },
    };
    expect(draftTransportProblem(train)).toBeUndefined();
    const night = { ...train, time: '23:30', endTime: '02:00', endDayOffset: null };
    expect(draftTransportProblem(night)).toBe('offset');
    expect(draftTransportProblem({ ...night, endDayOffset: 1 })).toBeUndefined();
    expect(draftTransportProblem({ ...night, endDayOffset: 0 })).toBeUndefined();
  });
  it('allows unrelated edits to legacy legs but checks an edited route', () => {
    const [old] = dayActivitiesToDrafts([
      {
        id: 'a'.repeat(24),
        revision: 1,
        type: 'flight',
        title: 'Flight',
        time: '22:00',
        end_time: '01:00',
        location: null,
        location_name: 'airport',
        note: '',
        confirmation_code: '',
        attachments: [],
      },
    ]);
    expect(draftTransportProblem({ ...old, note: 'new note' })).toBeUndefined();
    expect(draftTransportProblem({ ...old, locationName: 'HKG' })).toBe('endpoints');
    expect(draftTransportProblem({ ...old, endTime: '01:30' })).toBe('offset');
    expect(draftTransportProblem({ ...old, locationName: 'TPE → HKG' })).toBeUndefined();
  });
});
