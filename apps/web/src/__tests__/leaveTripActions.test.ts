import { beforeEach, expect, it, vi } from 'vitest';
import { leaveTrip, previewLeaveTrip } from '@/actions/leaveTrip.actions';

const h = vi.hoisted(() => ({
  session: vi.fn(),
  member: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  db: {},
}));
vi.mock('mongoose', () => ({ default: { connection: { db: h.db } } }));
vi.mock('@/lib/auth', () => ({ getSession: h.session }));
vi.mock('@/lib/permissions', () => ({ getTripMembership: h.member }));
vi.mock('@/lib/tripAccess', () => ({ readTripAccess: h.read, manageTripAccess: h.write }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: 'test' }) }));

const actor = 'a'.repeat(24);
const trip = 'b'.repeat(24);
const revision = 'c'.repeat(64);
const requestId = '11111111-1111-4111-8111-111111111111';
const code = 'travel12';
beforeEach(() => {
  vi.resetAllMocks();
  h.session.mockResolvedValue({ userId: actor });
  h.member.mockResolvedValue({ tripId: trip, role: 'member' });
});

it('returns only the fields required to confirm the current member’s exit', async () => {
  const preview = { name: 'Tokyo', accessRevision: revision, canLeave: false };
  h.read.mockResolvedValue({ ...preview, members: [{ username: 'private' }] });
  expect(await previewLeaveTrip(code, actor)).toEqual({ success: true, data: preview });
  expect(h.member).toHaveBeenCalledWith(actor, code, { validateChildren: false });
  expect(h.read).toHaveBeenCalledWith(h.db, actor, trip, 'test');
});

it('limits the confirmed operation to leaving as the signed-in member', async () => {
  h.write.mockResolvedValue({ action: 'leave', exited: true, tripId: trip });
  expect(await leaveTrip(trip, revision, requestId, actor)).toEqual({ success: true, data: null });
  expect(h.member).toHaveBeenCalledWith(actor, trip, { validateChildren: false });
  expect(h.write).toHaveBeenCalledExactlyOnceWith(
    h.db,
    actor,
    trip,
    {
      action: 'leave',
      expected_revision: revision,
      client_request_id: requestId,
    },
    'test'
  );
});

it('rejects changed accounts, missing memberships and malformed requests before any access operation', async () => {
  expect(await previewLeaveTrip(code, 'other')).toMatchObject({ code: 'UNAUTHORIZED' });
  expect(await leaveTrip(trip, revision, requestId, '')).toMatchObject({ code: 'UNAUTHORIZED' });
  expect(await leaveTrip(code, revision, 'bad', actor)).toMatchObject({ code: 'VALIDATION_ERROR' });
  expect(await previewLeaveTrip('../bad', actor)).toMatchObject({ code: 'VALIDATION_ERROR' });
  expect(h.member).not.toHaveBeenCalled();
  h.member.mockResolvedValue(null);
  expect(await previewLeaveTrip(code, actor)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await leaveTrip(code, revision, requestId, actor)).toMatchObject({ code: 'NOT_FOUND' });
  expect(h.read).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
});

it.each(['RESOURCE_CHANGED', 'VALIDATION_ERROR'])(
  'reports a rejected transaction (%s)',
  async (code) => {
    h.write.mockRejectedValue({ code });
    expect(await leaveTrip(trip, revision, requestId, actor)).toEqual({
      success: false,
      code,
      error: code,
    });
  }
);
