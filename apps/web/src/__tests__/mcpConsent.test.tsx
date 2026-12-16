import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TripReviewForm } from '@/app/(app)/settings/assistants/trips/[id]/TripReviewForm';
import TripPage from '@/app/(app)/settings/assistants/trips/[id]/page';
import MemberPage from '@/app/(app)/settings/assistants/members/[id]/page';
import { MemberReviewForm } from '@/app/(app)/settings/assistants/members/[id]/MemberReviewForm';
import { ExpenseChangeForm } from '@/app/(app)/settings/assistants/ledger/[id]/ExpenseChangeForm';
import { LedgerReviewForm } from '@/app/(app)/settings/assistants/ledger/[id]/LedgerReviewForm';
import { DraftAttachmentList } from '@/components/settings/DraftAttachmentList';
import { BatchReview } from '@/app/(app)/settings/assistants/itinerary/[id]/BatchReview';
import { DayReview } from '@/app/(app)/settings/assistants/itinerary/[id]/DayReview';
import ReviewPage from '@/app/(app)/settings/assistants/budget/[id]/page';
import History from '@/app/(app)/settings/assistants/activity/page';
import Activity from '@/app/(app)/settings/assistants/activity/[source]/[id]/page';
import Assistants from '@/app/(app)/settings/assistants/page';
import Authorize from '@/app/oauth/authorize/page';
import { ConsentForm } from '@/app/oauth/authorize/ConsentForm';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { hash } from '@/lib/mcp/oauth/config';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  approve: vi.fn(),
  connections: vi.fn(),
  recentActivity: vi.fn(),
  activityDetail: vi.fn(),
  undoActivity: vi.fn(),
  editPermissions: vi.fn(),
  pending: vi.fn(),
  pendingItineraries: vi.fn(),
  review: vi.fn(),
  decideBudget: vi.fn(),
  tripReview: vi.fn(),
  pendingTrips: vi.fn(),
  decideTrip: vi.fn(),
  memberReview: vi.fn(),
  decideMember: vi.fn(),
  revokeGrant: vi.fn(),
  refresh: vi.fn(),
  revalidate: vi.fn(),
  origin: vi.fn(),
  redirect: vi.fn((target: string) => {
    throw new Error(target);
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), refresh: mock.refresh }),
  redirect: mock.redirect,
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: mock.origin }) }));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('next-intl/server', () => ({
  getFormatter: async () => ({ dateTime: () => 'test', number: (n: number) => String(n) }),
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/auth', () => ({ getSession: mock.session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => ({ connection: { db: {} } }) }));
vi.mock('@/lib/mcp/ledgerDrafts', () => ({ pendingLedgerDrafts: async () => [] }));
vi.mock('@/lib/mcp/checklistDrafts', () => ({ pendingChecklistDrafts: async () => [] }));
vi.mock('@/lib/mcp/noteDrafts', () => ({ pendingNoteDrafts: async () => [] }));
vi.mock('@/lib/mcp/tripDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/tripDrafts')>()),
  pendingTripDrafts: mock.pendingTrips,
  tripReview: mock.tripReview,
  decideTrip: mock.decideTrip,
}));
vi.mock('@/lib/mcp/memberDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/memberDrafts')>()),
  pendingMemberDrafts: async () => [],
  memberReview: mock.memberReview,
  decideMember: mock.decideMember,
}));
vi.mock('@/lib/mcp/budgetDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/budgetDrafts')>()),
  pendingBudgetDrafts: mock.pending,
  budgetReview: mock.review,
  decideBudget: mock.decideBudget,
}));
vi.mock('@/lib/mcp/itineraryDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/itineraryDrafts')>()),
  pendingItineraries: mock.pendingItineraries,
}));
vi.mock('@/lib/mcp/activity', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/activity')>()),
  recentActivity: mock.recentActivity,
}));
vi.mock('@/lib/mcp/activityDetail', () => ({
  activityDetail: mock.activityDetail,
  undoActivity: mock.undoActivity,
}));
vi.mock('@/lib/mcp/oauth/grants', () => ({
  approve: mock.approve,
  pendingUpgrade: async () => null,
  connections: mock.connections,
  editPermissions: mock.editPermissions,
  revokeGrant: mock.revokeGrant,
  selection: () => [{ tripId: '1', scopes: [] }],
  memberTrips: async () => [{ id: '1', name: 'Ski', isAdmin: true }],
}));

const issuer = 'https://budget.example';
const redirect_uri = 'https://muse.ai/api/hatch/oauth/callback';
const params = {
  response_type: 'code',
  client_id: 'muse',
  redirect_uri,
  resource: issuer + '/api/mcp',
  code_challenge_method: 'S256',
  code_challenge: hash('v'.repeat(50)),
  state: 'state',
};
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  mock.session.mockResolvedValue({ userId: 'owner', username: 'test' });
  mock.origin.mockReturnValue(issuer);
  mock.pending.mockResolvedValue([]);
  mock.pendingTrips.mockResolvedValue([]);
  mock.pendingItineraries.mockResolvedValue([]);
  mock.recentActivity.mockResolvedValue([]);
  mock.approve.mockResolvedValue('code123');
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('uses one opt-in for future trips and keeps expense history separate from drafts', async () => {
  const decide = vi.fn().mockResolvedValue(undefined);
  render(
    <ConsentForm
      trips={[{ id: '1', name: 'Ski' }]}
      requested={[
        'trips:read',
        'members:read',
        'expenses:read',
        'expenses:draft',
        'settlement:read',
        'repayment:draft',
      ]}
      decide={decide}
    />
  );
  fireEvent.click(screen.getByLabelText('Ski'));
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  expect(screen.queryByLabelText('Ski')).toBeNull();
  const field = (key: string) => screen.getByLabelText('features.' + key);
  expect(field('budget')).toBeDisabled();
  const draft = (key: string) => field(key).querySelector('option[value="draft"]');
  expect(draft('expenses')).toBeDisabled();
  expect(field('expenses').querySelector('option[value="direct"]')).toBeDisabled();
  const set = (key: string, value: string) => fireEvent.change(field(key), { target: { value } });
  set('members', 'read');
  set('expenses', 'draft');
  expect(screen.getByLabelText('history')).not.toBeChecked();
  expect(draft('repayment')).toBeDisabled();
  set('settlement', 'read');
  set('repayment', 'draft');
  set('members', 'off');
  for (const key of ['expenses', 'settlement', 'repayment']) expect(field(key)).toHaveValue('off');
  set('members', 'read');
  set('expenses', 'draft');
  fireEvent.click(screen.getByRole('button', { name: 'permissions.allowAll' }));
  await waitFor(() => expect(decide).toHaveBeenCalledOnce());
  const data = decide.mock.calls[0][0];
  expect(data.get('allTrips')).toBe('on');
  expect(data.has('trip')).toBe(false);
  expect(JSON.parse(data.get('permissions'))).toEqual(['members:read', 'expenses:draft']);
});
it.each(['upgrade', 'edit', 'session', 'origin'])(
  'saves settings through the bound connection with explicit consent (%s)',
  async (scenario) => {
    const legacy = scenario === 'upgrade';
    mock.connections.mockResolvedValueOnce([
      {
        _id: 'g',
        clientName: 'Demo',
        expiresAt: new Date(),
        scope: 'trips:read budget:read budget:draft',
        trips: legacy ? [{ tripId: '1', scopes: ['budget:read'] }] : [],
        ...(legacy
          ? {}
          : { allTripScopes: ['budget:read', 'budget:draft'], permissionRevision: 2 }),
      },
    ]);
    mock.editPermissions.mockResolvedValue(true);
    render(await Assistants());
    fireEvent.click(screen.getByRole('button', { name: legacy ? 'upgrade' : 'edit' }));
    const save = screen.getByRole('button', { name: 'save' });
    const budget = screen.getByLabelText('features.budget');
    if (legacy) {
      expect(save).toBeDisabled();
      expect(budget).toHaveValue('read');
      fireEvent.click(screen.getByLabelText('replace'));
      fireEvent.change(screen.getByLabelText('verify'), { target: { value: 'confirm' } });
    } else expect(budget).toHaveValue('draft');
    fireEvent.change(budget, { target: { value: 'read' } });
    if (scenario === 'session') mock.session.mockResolvedValueOnce({ userId: 'peer' });
    if (scenario === 'origin') mock.origin.mockReturnValueOnce('https://other.example');
    fireEvent.click(save);
    if (['session', 'origin'].includes(scenario)) {
      expect(await screen.findByRole('alert')).toHaveTextContent('failed');
      expect(mock.editPermissions).not.toHaveBeenCalled();
    } else {
      expect(await screen.findByRole('status')).toHaveTextContent('saved');
      const args = mock.editPermissions.mock.calls[0];
      expect(args[3]).toBe('g');
      expect(args[4]).toBe(legacy ? 0 : 2);
      expect(args[5].get('allTrips')).toBe('on');
      expect(JSON.parse(args[5].get('permissions'))).toEqual(['budget:read']);
    }
  }
);
it('enables direct itinerary changes on an existing draft-only connection and requests reauthorization', async () => {
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'g',
      clientName: 'Muse',
      expiresAt: new Date(),
      scope: 'trips:read itinerary:read itinerary:draft',
      trips: [],
      allTripScopes: ['itinerary:read', 'itinerary:draft'],
    },
  ]);
  mock.editPermissions.mockResolvedValueOnce('password');
  render(await Assistants());
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  const itinerary = screen.getByLabelText('features.itinerary');
  expect(itinerary.querySelector('option[value="direct"]')).toBeEnabled();
  expect(screen.queryByLabelText('verify')).toBeNull();
  fireEvent.change(itinerary, { target: { value: 'direct' } });
  expect(screen.getByLabelText('acknowledge')).not.toBeChecked();
  expect(screen.getByLabelText('verify')).toBeRequired();
  fireEvent.click(screen.getByLabelText('acknowledge'));
  fireEvent.change(screen.getByLabelText('verify'), { target: { value: 'wrong' } });
  fireEvent.click(screen.getByRole('button', { name: 'start' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('password');
  const form = mock.editPermissions.mock.calls[0][5];
  expect(form.get('reauthorize')).toBe('on');
  expect(form.get('ack:itinerary:write')).toBe('on');
  expect(JSON.parse(form.get('permissions'))).toContain('itinerary:write');
  fireEvent.change(itinerary, { target: { value: 'read' } });
  expect(screen.queryByLabelText('verify')).toBeNull();
  expect(screen.getByRole('button', { name: 'save' })).toBeEnabled();
});
it('requires renewed consent for the exact settings selection and reports incomplete client scopes', async () => {
  const offer = {
    id: 'g',
    revision: 1,
    scopes: ['budget:read', 'budget:draft', 'budget:write'] as (
      'budget:read' | 'budget:draft' | 'budget:write'
    )[],
    offline: true,
  };
  const decide = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <ConsentForm trips={[]} offer={offer} requested={['trips:read']} decide={decide} />
  );
  expect(screen.getByRole('alert')).toHaveTextContent('budget:write');
  expect(screen.queryByRole('button', { name: 'permissions.complete' })).toBeNull();
  view.rerender(
    <ConsentForm
      trips={[]}
      offer={offer}
      requested={['trips:read', ...offer.scopes]}
      decide={decide}
    />
  );
  expect(screen.getByLabelText('budgetWrite')).not.toBeChecked();
  expect(screen.queryByLabelText('offline')).toBeNull();
  fireEvent.click(screen.getByLabelText('budgetWrite'));
  fireEvent.click(screen.getByLabelText('permissions.replace'));
  fireEvent.click(screen.getByRole('button', { name: 'permissions.complete' }));
  await waitFor(() => expect(decide).toHaveBeenCalledOnce());
  expect(decide.mock.calls[0][0].get('decision')).toBe('upgrade');
});
it('keeps existing direct access checked and asks only for a newly selected feature', async () => {
  const scopes = [
    'itinerary:read',
    'itinerary:draft',
    'itinerary:write',
    'budget:read',
    'budget:draft',
    'budget:write',
    'members:read',
    'members:draft',
    'members:write',
    'expenses:read',
    'expenses:draft',
    'expenses:write',
    'settlement:read',
  ];
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'muse',
      clientName: 'Meta Muse',
      expiresAt: new Date(Date.now() + 3600000),
      scope: ['trips:read', ...scopes, 'repayment:draft', 'repayment:write'].join(' '),
      trips: [],
      allTripScopes: scopes,
      permissionRevision: 3,
    },
  ]);
  mock.editPermissions.mockResolvedValueOnce(true);
  render(await Assistants());
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  const check = (feature: string) =>
    document.querySelector<HTMLInputElement>(`input[name="ack:${feature}:write"]`);
  open();
  for (const feature of ['itinerary', 'budget', 'members', 'expenses']) {
    expect(check(feature)).toBeChecked();
  }
  const repayment = screen.getByLabelText('features.repayment');
  fireEvent.change(repayment, { target: { value: 'direct' } });
  expect(check('repayment')).not.toBeChecked();
  expect(check('repayment')).toBeRequired();
  fireEvent.click(check('repayment')!);
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  open();
  expect(check('repayment')).toBeNull();
  expect(screen.getByLabelText('features.repayment')).toHaveValue('off');
  fireEvent.change(screen.getByLabelText('features.budget'), { target: { value: 'draft' } });
  expect(check('budget')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(mock.editPermissions).toHaveBeenCalledOnce());
  const form = mock.editPermissions.mock.calls[0][5] as FormData;
  expect(form.has('ack:budget:write')).toBe(false);
  expect(form.has('password')).toBe(false);
  for (const feature of ['itinerary', 'members', 'expenses']) {
    expect(form.getAll(`ack:${feature}:write`)).toEqual(['on']);
  }
});

it('preserves existing direct, advanced, history, and checklist checkboxes when adding notes reauthorization', async () => {
  const scopes = [
    'budget:read',
    'budget:draft',
    'budget:write',
    'members:read',
    'expenses:read',
    'expenses:draft',
    'expenses:write',
    'expenses:edit',
    'expenses:attach',
    'checklists:read',
    'checklists:draft',
    'checklists:write',
  ];
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'muse',
      clientName: 'Meta Muse',
      expiresAt: new Date(Date.now() + 3600000),
      scope: ['trips:read', ...scopes].join(' '),
      trips: [],
      allTripScopes: scopes,
      permissionRevision: 1,
    },
  ]);
  render(await Assistants());
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  for (const name of [
    'ack:budget:write',
    'ack:expenses:write',
    'ack:expenses:edit',
    'ack:expenses:attach',
    'ack:checklists:write',
  ]) {
    expect(document.querySelector<HTMLInputElement>(`input[name="${name}"]`)).toBeChecked();
  }
  expect(screen.getByLabelText('history')).toBeChecked();
  fireEvent.change(screen.getByLabelText('features.notes'), { target: { value: 'direct' } });
  const notesAck = document.querySelector<HTMLInputElement>('input[name="ack:notes:write"]')!;
  expect(notesAck).toBeRequired();
  expect(notesAck).not.toBeChecked();
  expect(screen.getByText('reauthTitle')).toBeInTheDocument();
  expect(screen.getByText('notesRead')).toBeInTheDocument();
  expect(screen.getByText('notesDraft')).toBeInTheDocument();
  expect(screen.getByText('notesWrite')).toBeInTheDocument();
  for (const name of [
    'ack:budget:write',
    'ack:expenses:write',
    'ack:expenses:edit',
    'ack:expenses:attach',
    'ack:checklists:write',
  ]) {
    expect(document.querySelector<HTMLInputElement>(`input[name="${name}"]`)).toBeChecked();
  }
  expect(screen.getByLabelText('history')).toBeChecked();
});

it('requires opt-in per trip and clears optional permissions on deselection', () => {
  render(
    <ConsentForm
      trips={[
        { id: '1', name: 'Ski' },
        { id: '2', name: 'City' },
      ]}
      requested={['trips:read', 'budget:read', 'budget:draft']}
      decide={vi.fn()}
    />
  );
  const allow = screen.getByRole('button', { name: 'allow' });
  expect(allow).toBeDisabled();
  const ski = screen.getByLabelText('Ski');
  fireEvent.click(ski);
  expect(allow).toBeEnabled();
  expect(screen.queryByLabelText('itinerary')).toBeNull();
  const budget = screen.getByLabelText('budget');
  expect(budget).not.toBeChecked();
  expect(screen.queryByLabelText('draft')).toBeNull();
  fireEvent.click(budget);
  expect(screen.getByLabelText('draft')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('draft'));
  fireEvent.click(budget);
  expect(screen.queryByLabelText('draft')).toBeNull();
  fireEvent.click(budget);
  expect(screen.getByLabelText('draft')).not.toBeChecked();
  fireEvent.click(ski);
  expect(allow).toBeDisabled();
  fireEvent.click(ski);
  expect(screen.getByLabelText('budget')).not.toBeChecked();
});
it('requires a fresh acknowledgement for direct access and clears it on downgrade', () => {
  render(
    <ConsentForm
      trips={[]}
      requested={['trips:read', 'budget:read', 'budget:draft', 'budget:write']}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  const budget = screen.getByLabelText('features.budget');
  expect(budget).toHaveValue('off');
  fireEvent.change(budget, { target: { value: 'direct' } });
  const ack = screen.getByLabelText('acknowledge');
  expect(ack).toBeRequired();
  expect(ack).toHaveAttribute('name', 'ack:budget:write');
  fireEvent.click(ack);
  fireEvent.change(budget, { target: { value: 'draft' } });
  expect(screen.queryByLabelText('acknowledge')).toBeNull();
  fireEvent.change(budget, { target: { value: 'direct' } });
  expect(screen.getByLabelText('acknowledge')).not.toBeChecked();
});
it('preserves a validated login return path and never redirects an invalid request', async () => {
  mock.session.mockResolvedValue(null);
  render(await Authorize({ searchParams: Promise.resolve({ ...params, redirect_uri: issuer }) }));
  expect(screen.getByRole('alert')).toHaveTextContent('invalid');
  expect(mock.redirect).not.toHaveBeenCalled();
  await expect(Authorize({ searchParams: Promise.resolve(params) })).rejects.toThrow(
    '/login?redirect='
  );
  const login = new URL(mock.redirect.mock.calls[0][0], issuer);
  const target = new URL(login.searchParams.get('redirect')!, issuer);
  expect(target.pathname).toBe('/oauth/authorize');
  expect(Object.fromEntries(target.searchParams)).toEqual(params);
});
it('keeps group accounting permissions separate and clears dependent checkboxes for the same trip', () => {
  render(
    <ConsentForm
      trips={[{ id: '1', name: 'Ski' }]}
      requested={[
        'trips:read',
        'members:read',
        'expenses:read',
        'expenses:draft',
        'settlement:read',
        'repayment:draft',
      ]}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText('Ski'));
  expect(screen.queryByLabelText('expensesDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('membersRead'));
  fireEvent.click(screen.getByLabelText('expensesDraft'));
  expect(screen.getByLabelText('expensesRead')).not.toBeChecked();
  expect(screen.queryByLabelText('repaymentDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('settlementRead'));
  fireEvent.click(screen.getByLabelText('repaymentDraft'));
  fireEvent.click(screen.getByLabelText('membersRead'));
  fireEvent.click(screen.getByLabelText('membersRead'));
  expect(screen.getByLabelText('expensesDraft')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('settlementRead'));
  expect(screen.getByLabelText('repaymentDraft')).not.toBeChecked();
});
const ownerId = '1'.repeat(24),
  peerId = '2'.repeat(24);
const people = [ownerId, peerId].map((id) => ({ id, displayName: 'Sam', isVirtual: false }));
const common = {
  tripId: 'a'.repeat(24),
  baseCurrency: 'TWD',
  amount: 99,
  requestId: '498a2312-499b-49fa-a61a-db7f1e99da56',
  expectedRevision: '0'.repeat(64),
};
it('updates split preview on edits and submits only on explicit confirmation', async () => {
  const decide = vi.fn().mockResolvedValue(null);
  render(
    <LedgerReviewForm
      members={people}
      proposal={{
        ...common,
        memberIds: [ownerId, peerId],
        payerId: ownerId,
        description: 'Lunch',
        date: '2027-02-03',
        category: 'food',
        currency: 'TWD',
        exchangeRate: 1,
        split: { mode: 'equal' },
      }}
      decide={decide}
    />
  );
  expect(screen.getAllByText('TWD 49.50')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText(/form.amount/), { target: { value: '100.01' } });
  expect(screen.getByText('TWD 50.01')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/Sam · 222222/, { selector: 'input' }));
  expect(screen.getAllByText('TWD 100.01')).toHaveLength(2);
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'applyExpense' }));
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(JSON.parse(decide.mock.calls[0][1].get('proposal'))).toMatchObject({
    memberIds: [ownerId],
    amount: 100.01,
  });
});
it('blocks self repayment and allows discarding invalid edits', async () => {
  const decide = vi.fn().mockResolvedValue(null);
  render(
    <LedgerReviewForm
      members={people}
      proposal={{ ...common, fromId: peerId, toId: ownerId }}
      decide={decide}
    />
  );
  const confirm = screen.getByRole('button', { name: 'applyRepayment' });
  expect(confirm).toBeEnabled();
  fireEvent.change(screen.getByLabelText('payee'), { target: { value: peerId } });
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'discard' }));
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(decide.mock.calls[0][1].get('decision')).toBe('discard');
});
async function decision(scope = 'trips:read') {
  const page = await Authorize({ searchParams: Promise.resolve({ ...params, scope }) });
  const form = page.props.children.find((child: { type: unknown }) => child.type === ConsentForm);
  return form.props.decide as (data: FormData) => Promise<void>;
}
it('requires explicit offline consent and cannot grant unrequested refresh access', async () => {
  const data = new FormData();
  data.set('decision', 'allow');
  const requested = 'trips:read offline_access';
  await expect((await decision(requested))(data)).rejects.toThrow(redirect_uri);
  data.set('offline_access', 'on');
  await expect((await decision(requested))(data)).rejects.toThrow(redirect_uri);
  await expect((await decision())(data)).rejects.toThrow(redirect_uri);
  expect(mock.approve.mock.calls.map((args) => args[2].requested)).toEqual([
    ['trips:read'],
    ['trips:read', 'offline_access'],
    ['trips:read'],
  ]);
});
it('binds consent to the session and origin and ignores submitted redirect and client overrides', async () => {
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'allow');
  data.set('redirect_uri', 'https://unregistered.example');
  data.set('client_id', 'another');
  mock.session.mockResolvedValueOnce({ userId: 'peer' });
  await expect(decide(data)).rejects.toThrow('not found');
  mock.origin.mockReturnValueOnce('https://unregistered.example');
  await expect(decide(data)).rejects.toThrow('not found');
  expect(mock.approve).not.toHaveBeenCalled();
  await expect(decide(data)).rejects.toThrow(redirect_uri);
  expect(mock.approve.mock.calls[0][2]).toMatchObject({
    clientId: 'muse',
    redirectUri: redirect_uri,
  });
  expect(new URL(mock.redirect.mock.calls[0][0]).searchParams.get('code')).toBe('code123');
});
it('returns access_denied without persisting a grant', async () => {
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'deny');
  await expect(decide(data)).rejects.toThrow('access_denied');
  expect(mock.approve).not.toHaveBeenCalled();
});

it('rejects a stale consent form after ten minutes or a password change', async () => {
  vi.useFakeTimers();
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'allow');
  mock.session.mockResolvedValueOnce({ userId: 'owner', authVersion: 1 });
  await expect(decide(data)).rejects.toThrow('not found');
  vi.advanceTimersByTime(600000);
  await expect(decide(data)).rejects.toThrow('not found');
  expect(mock.approve).not.toHaveBeenCalled();
});

it('hides pending deletion links after a downgrade and keeps authorized edit links', async () => {
  const link = { grantId: 'g', tripId: '1', createdAt: new Date() };
  mock.pendingItineraries.mockResolvedValueOnce([
    { ...link, _id: 'edit', requiredScope: 'itinerary:edit' },
    { ...link, _id: 'delete', requiredScope: 'itinerary:delete' },
  ]);
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'g',
      clientName: 'Demo',
      expiresAt: new Date(),
      trips: [{ tripId: '1', scopes: ['itinerary:read', 'itinerary:draft', 'itinerary:edit'] }],
    },
  ]);
  render(await Assistants());
  expect(screen.getByRole('link', { name: /reviewItinerary/ })).toHaveAttribute(
    'href',
    '/settings/assistants/itinerary/edit'
  );
});
it('shows recent activity for the signed-in user with unavailable trip names redacted', async () => {
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'g',
      clientName: 'Demo',
      expiresAt: new Date(),
      scope: 'trips:read',
      trips: [],
      allTripScopes: [],
    },
  ]);
  mock.recentActivity.mockResolvedValueOnce([
    {
      key: 'a',
      grantId: 'g',
      tripId: '1',
      feature: 'itinerary',
      date: '2027-01-02',
      status: 'applied',
      direct: true,
      decidedAt: new Date(),
    },
    {
      key: 'b',
      grantId: 'g',
      tripId: '2',
      feature: 'budget',
      status: 'discarded',
      decidedAt: new Date(),
    },
  ]);
  render(await Assistants());
  expect(mock.recentActivity).toHaveBeenCalledWith({}, 'owner', ['g']);
  expect(screen.getByText('Demo · Ski')).toBeVisible();
  expect(screen.getByText('Demo · unavailable')).toBeVisible();
  expect(screen.getByText(/activity.direct.*activity.applied/)).toBeVisible();
  expect(screen.getByText(/activity.reviewed.*activity.discarded/)).toBeVisible();
  expect(screen.getByText(/2027-01-02/)).toBeVisible();
});
async function openRevoke(index = 0) {
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'permissions.more' })[index], {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'revoke' }));
  await screen.findByRole('alertdialog');
}
it('shows only current trip names in settings and revokes the selected connection', async () => {
  mock.pending.mockResolvedValue([
    { _id: 'draft1', grantId: 'grant1', tripId: '1', createdAt: new Date() },
  ]);
  mock.connections.mockResolvedValue([
    {
      _id: 'grant1',
      clientName: 'Demo',
      expiresAt: new Date(),
      lastUsedAt: new Date(),
      trips: [
        { tripId: '1', scopes: ['budget:read', 'budget:draft'] },
        { tripId: '2', scopes: ['itinerary:read'] },
      ],
    },
  ]);
  render(await Assistants());
  expect(mock.connections).toHaveBeenCalledWith({}, 'owner', 0);
  expect(screen.getByRole('heading', { name: 'Demo' })).toBeVisible();
  fireEvent.click(screen.getByText('permissions.presetDraft'));
  expect(screen.getAllByText('Ski')).toHaveLength(2);
  expect(screen.getByRole('link', { name: /review/ })).toHaveAttribute(
    'href',
    '/settings/assistants/budget/draft1'
  );
  expect(screen.getByText('basic · budget · draft')).toBeVisible();
  expect(screen.getByText('unavailable')).toBeVisible();
  expect(screen.queryByText(/itinerary/)).toBeNull();
  mock.revokeGrant.mockResolvedValueOnce('revoked');
  await openRevoke();
  expect(mock.revokeGrant).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'permissions.cancel' }));
  expect(mock.revokeGrant).not.toHaveBeenCalled();
  await openRevoke();
  fireEvent.click(screen.getByRole('button', { name: 'permissions.confirmRevoke' }));
  expect(await screen.findByText('empty')).toBeVisible();
  expect(mock.refresh).toHaveBeenCalledOnce();
  await waitFor(() => expect(mock.revalidate).toHaveBeenCalledWith('/settings/assistants'));
  expect(mock.revokeGrant).toHaveBeenCalledWith({}, 'owner', 'grant1');
});

const draft = {
  id: hash('proposal'),
  tripId: '1',
  tripName: 'Ski',
  operationId: 'version',
  clientName: 'Assistant',
  expiresAt: new Date(),
  currency: 'JPY',
  status: 'pending',
  changes: [{ field: 'food', from: 6000, to: 8000 }],
};
const reviewPage = () => ReviewPage({ params: Promise.resolve({ id: draft.id }) });
it('only sends reviewed amounts on explicit confirmation and rechecks a lost response', async () => {
  mock.review.mockResolvedValueOnce(draft).mockResolvedValueOnce({ ...draft, status: 'applied' });
  mock.decideBudget.mockRejectedValueOnce(new Error('lost response'));
  render(await reviewPage());
  expect(mock.decideBudget).not.toHaveBeenCalled();
  const food = screen.getByLabelText('food');
  expect(food).toHaveValue(8000);
  fireEvent.change(food, { target: { value: '7200.11' } });
  expect(screen.getByText('suggested')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'apply' }));
  await waitFor(() => expect(mock.decideBudget).toHaveBeenCalledTimes(1));
  const [, identity, form] = mock.decideBudget.mock.calls[0];
  expect(identity).toEqual({ actorId: 'owner', id: draft.id, tripId: '1', operationId: 'version' });
  expect(Object.fromEntries(form)).toEqual({ 'amount:food': '7200.11', decision: 'apply' });
  expect(mock.review).toHaveBeenCalledTimes(2);
  expect(mock.revalidate).toHaveBeenCalledWith('/settings/assistants/budget/' + draft.id);
});
it.each(['origin', 'account'])('blocks a review submitted after changing %s', async (change) => {
  mock.review.mockResolvedValueOnce(draft);
  render(await reviewPage());
  if (change === 'origin') mock.origin.mockReturnValueOnce('https://other.example');
  else mock.session.mockResolvedValueOnce({ userId: 'peer' });
  fireEvent.click(screen.getByRole('button', { name: 'discard' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('missingDraft');
  expect(mock.decideBudget).not.toHaveBeenCalled();
});
it('never shows an editable form for a completed review', async () => {
  mock.review.mockResolvedValueOnce({ ...draft, status: 'applied' });
  render(await reviewPage());
  expect(screen.getByRole('status')).toHaveTextContent('applied');
  expect(screen.queryByRole('spinbutton')).toBeNull();
  expect(screen.queryByRole('button', { name: 'apply' })).toBeNull();
});

it.each(['origin', 'session', 'valid'])(
  'binds a new member approval to the displayed operation and owner (%s)',
  async (scenario) => {
    const id = 'm_' + 'a'.repeat(43);
    mock.memberReview.mockResolvedValueOnce({
      operationId: 'fixed',
      tripName: 'Ski',
      tripId: '1',
      displayName: 'Guest',
      memberId: null,
      previousName: null,
      expiresAt: new Date(),
      clientName: 'Demo',
      status: 'pending',
    });
    render(await MemberPage({ params: Promise.resolve({ id }) }));
    expect(screen.getByLabelText('memberName')).toHaveValue('Guest');
    expect(mock.decideMember).not.toHaveBeenCalled();
    if (scenario === 'origin') mock.origin.mockReturnValueOnce('https://other.example');
    if (scenario === 'session') mock.session.mockResolvedValueOnce({ userId: 'peer' });
    fireEvent.click(screen.getByRole('button', { name: 'applyVirtual' }));
    if (scenario === 'valid') {
      await waitFor(() =>
        expect(mock.revalidate).toHaveBeenCalledWith('/settings/assistants/members/' + id)
      );
      expect(mock.decideMember).toHaveBeenCalledWith(
        {},
        { actorId: 'owner', id, operationId: 'fixed', tripId: '1' },
        expect.any(FormData)
      );
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent('missingDraft');
      expect(mock.decideMember).not.toHaveBeenCalled();
    }
  }
);
it('gates virtual member drafts on admin status and explicit roster access for each trip', () => {
  render(
    <ConsentForm
      trips={[
        { id: '1', name: 'Admin trip', isAdmin: true },
        { id: '2', name: 'Other trip', isAdmin: false },
      ]}
      requested={['trips:read', 'members:read', 'members:draft']}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText('Other trip'));
  fireEvent.click(screen.getByLabelText('membersRead'));
  expect(screen.queryByLabelText('membersDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('Other trip'));
  fireEvent.click(screen.getByLabelText('Admin trip'));
  expect(screen.queryByLabelText('membersDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('membersRead'));
  expect(screen.getByLabelText('membersDraft')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('membersDraft'));
  fireEvent.click(screen.getByLabelText('membersRead'));
  fireEvent.click(screen.getByLabelText('membersRead'));
  expect(screen.getByLabelText('membersDraft')).not.toBeChecked();
});
it('shows the fixed rename target, allows editing only the new name and rejects no-ops', async () => {
  const decide = vi.fn().mockResolvedValue(null);
  render(
    <MemberReviewForm memberId="fixed-id" previousName="Guest" displayName="Alex" decide={decide} />
  );
  expect(screen.getByText('fixed-id')).toBeVisible();
  expect(screen.getByText('Guest')).toBeVisible();
  const input = screen.getByLabelText('memberName');
  const apply = screen.getByRole('button', { name: 'applyRename' });
  fireEvent.change(input, { target: { value: ' Guest ' } });
  expect(apply).toBeDisabled();
  fireEvent.change(input, { target: { value: 'Alex Chen' } });
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(Object.fromEntries(decide.mock.calls[0][1])).toEqual({
    displayName: 'Alex Chen',
    decision: 'apply',
  });
});
it('keeps advanced editing and deletion opt-in, clearing both when draft access is disabled', () => {
  render(
    <ConsentForm
      requested={[
        'trips:read',
        'itinerary:read',
        'itinerary:draft',
        'itinerary:edit',
        'itinerary:delete',
        'itinerary:write',
      ]}
      trips={[]}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  const feature = screen.getByLabelText('features.itinerary');
  fireEvent.change(feature, { target: { value: 'direct' } });
  expect(screen.queryByLabelText('deleteActivities')).toBeNull();
  fireEvent.click(screen.getByLabelText('editActivities'));
  const remove = screen.getByLabelText('deleteActivities');
  expect(remove).not.toBeChecked();
  expect(remove).toHaveAttribute('name', 'ack:itinerary:delete');
  fireEvent.click(remove);
  fireEvent.change(feature, { target: { value: 'read' } });
  fireEvent.change(feature, { target: { value: 'draft' } });
  expect(screen.getByLabelText('editActivities')).not.toBeChecked();
  expect(screen.queryByLabelText('deleteActivities')).toBeNull();
});
it('shows the target and requests explicit deletion confirmation on an editable batch', async () => {
  const decide = vi.fn(async (_previous: unknown, _form: FormData) => null);
  const id = '0'.repeat(24);
  render(
    <BatchReview
      edits={[
        {
          date: '2027-01-12',
          expectedDay: { id, revision: 0 },
          dayTitle: 'Day',
          changes: [
            { kind: 'delete', activityId: id, expectedActivityRevision: 0 },
            { kind: 'add', title: 'Museum', type: 'sightseeing' },
          ],
        },
      ]}
      labels={[{ id, title: 'Old stop', time: '10:00' }]}
      overlap={false}
      decide={decide}
    />
  );
  expect(screen.getByText(/Old stop/)).toBeVisible();
  expect(screen.getByLabelText('acceptDeletion')).toBeRequired();
  fireEvent.click(screen.getByRole('button', { name: 'applyBatch' }));
  expect(decide).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('activities.title'), { target: { value: 'Park' } });
  fireEvent.click(screen.getByLabelText('acceptDeletion'));
  fireEvent.click(screen.getByRole('button', { name: 'applyBatch' }));
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(decide.mock.calls[0][1].get('title:0:1')).toBe('Park');
  expect(decide.mock.calls[0][1].get('acceptDeletion')).toBe('on');
});
it('offers itinerary proposals only to an admin who opted into reading the same trip', () => {
  render(
    <ConsentForm
      trips={[
        { id: '1', name: 'Ski', isAdmin: true },
        { id: '2', name: 'City', isAdmin: false },
      ]}
      requested={['trips:read', 'itinerary:read', 'itinerary:draft']}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText('City'));
  fireEvent.click(screen.getByLabelText('itinerary'));
  expect(screen.queryByLabelText('itineraryDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('City'));
  fireEvent.click(screen.getByLabelText('Ski'));
  expect(screen.queryByLabelText('itineraryDraft')).toBeNull();
  fireEvent.click(screen.getByLabelText('itinerary'));
  const draft = screen.getByLabelText('itineraryDraft');
  expect(draft).not.toBeChecked();
  fireEvent.click(draft);
  fireEvent.click(screen.getByLabelText('itinerary'));
  fireEvent.click(screen.getByLabelText('itinerary'));
  expect(screen.getByLabelText('itineraryDraft')).not.toBeChecked();
});
it('preserves edits when an overlap needs acknowledgment and displays the explicit end date', async () => {
  const decide = vi.fn().mockResolvedValueOnce('overlap').mockResolvedValueOnce(null);
  render(
    <DayReview
      proposal={{
        kind: 'append',
        expectedDay: null,
        dayTitle: 'Flight',
        date: '2028-02-29',
        activities: [
          { type: 'flight', title: 'Outbound', time: '23:30', endTime: '06:00', endDayOffset: 1 },
        ],
      }}
      overlap={false}
      decide={decide}
    />
  );
  expect(screen.getByLabelText('timing.endDate')).toHaveValue('2028-03-01');
  fireEvent.change(screen.getByLabelText('activities.title'), {
    target: { value: 'Red-eye' },
  });
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'applyDay' }));
  const check = await screen.findByRole('checkbox');
  expect(screen.getByLabelText('activities.title')).toHaveValue('Red-eye');
  fireEvent.click(check);
  fireEvent.click(screen.getByRole('button', { name: 'applyDay' }));
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(2));
  expect(Object.fromEntries(decide.mock.calls[1][1])).toMatchObject({
    'title:0': 'Red-eye',
    decision: 'apply',
    acceptOverlap: 'on',
  });
});

it('requires reading expense history before enabling edits and clears deletion when history is removed', () => {
  render(
    <ConsentForm
      trips={[]}
      requested={[
        'trips:read',
        'members:read',
        'expenses:read',
        'expenses:draft',
        'expenses:edit',
        'expenses:delete',
      ]}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  fireEvent.change(screen.getByLabelText('features.members'), { target: { value: 'read' } });
  fireEvent.change(screen.getByLabelText('features.expenses'), { target: { value: 'draft' } });
  expect(screen.queryByLabelText('editExpenses')).toBeNull();
  fireEvent.click(screen.getByLabelText('history'));
  expect(screen.queryByLabelText('deleteExpenses')).toBeNull();
  fireEvent.click(screen.getByLabelText('editExpenses'));
  const remove = screen.getByLabelText('deleteExpenses');
  expect(remove).not.toBeChecked();
  expect(remove).toHaveAttribute('name', 'ack:expenses:delete');
  fireEvent.click(remove);
  fireEvent.click(screen.getByLabelText('history'));
  expect(screen.queryByLabelText('deleteExpenses')).toBeNull();
  fireEvent.click(screen.getByLabelText('history'));
  expect(screen.getByLabelText('editExpenses')).not.toBeChecked();
});
it('requires a separate confirmation before deleting and never submits a target from the browser', async () => {
  const decide = vi.fn(async (_previous: unknown, _form: FormData) => null);
  const proposal = {
    tripId: '1'.repeat(24),
    expenseId: '2'.repeat(24),
    requestId: 'abc',
    expectedRevision: 'a'.repeat(64),
    baseCurrency: 'TWD',
  };
  render(<ExpenseChangeForm proposal={proposal} decide={decide} />);
  const apply = screen.getByRole('button', { name: 'applyExpenseDelete' });
  expect(apply).toBeDisabled();
  fireEvent.click(screen.getByLabelText('acceptExpenseDelete'));
  fireEvent.click(apply);
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(Object.fromEntries(decide.mock.calls[0][1])).toEqual({
    acceptDeletion: 'on',
    decision: 'apply',
  });
});

it('submits an empty basic proposal when only itineraryDayIds are updated', async () => {
  const decide = vi.fn(async (_previous: unknown, _form: FormData) => null);
  const proposal = {
    tripId: '1'.repeat(24),
    expenseId: '2'.repeat(24),
    requestId: 'abc',
    expectedRevision: 'a'.repeat(64),
    baseCurrency: 'TWD',
    changes: { mode: 'basic' as const, itineraryDayIds: [] },
  };
  render(<ExpenseChangeForm proposal={proposal} decide={decide} />);
  const apply = screen.getByRole('button', { name: 'applyExpenseUpdate' });
  expect(apply).not.toBeDisabled();
  fireEvent.click(apply);
  await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
  expect(Object.fromEntries(decide.mock.calls[0][1])).toEqual({
    proposal: '{}',
    decision: 'apply',
  });
});

it('keeps trip creation separate from admin editing and requires independent direct consent', () => {
  render(
    <ConsentForm
      trips={[{ id: '1', name: 'Ski', isAdmin: true }]}
      requested={[
        'trips:read',
        'trip-create:draft',
        'trip-create:write',
        'trip-settings:read',
        'trip-settings:draft',
        'trip-settings:write',
      ]}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText('Ski'));
  expect(screen.queryByLabelText('tripCreateDraft')).toBeNull();
  expect(screen.getByLabelText('tripSettingsRead')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  fireEvent.change(screen.getByLabelText('features.tripCreate'), { target: { value: 'direct' } });
  expect(screen.getByLabelText('features.tripSettings')).toHaveValue('off');
  const create = document.querySelector<HTMLInputElement>('input[name="ack:trip-create:write"]')!;
  expect(create).toBeRequired();
  fireEvent.click(create);
  fireEvent.change(screen.getByLabelText('features.tripSettings'), { target: { value: 'direct' } });
  expect(create).toBeChecked();
  expect(document.querySelector('input[name="ack:trip-settings:write"]')).not.toBeChecked();
});

it('independently authorizes checklists and notes with separate direct acknowledgements', () => {
  render(
    <ConsentForm
      trips={[{ id: '1', name: 'Kyoto', isAdmin: false }]}
      requested={[
        'trips:read',
        'checklists:read',
        'checklists:draft',
        'checklists:write',
        'notes:read',
        'notes:draft',
        'notes:write',
      ]}
      decide={vi.fn()}
    />
  );
  fireEvent.click(screen.getByLabelText(/permissions.all/));
  fireEvent.change(screen.getByLabelText('features.checklists'), { target: { value: 'direct' } });
  expect(screen.getByLabelText('features.notes')).toHaveValue('off');
  const checklistsAck = document.querySelector<HTMLInputElement>(
    'input[name="ack:checklists:write"]'
  )!;
  expect(checklistsAck).toBeRequired();
  expect(document.querySelector('input[name="ack:notes:write"]')).toBeNull();
  fireEvent.change(screen.getByLabelText('features.notes'), { target: { value: 'draft' } });
  expect(screen.getByLabelText('features.notes')).toHaveValue('draft');
});
it('shows original trip values and warns about shifted itinerary dates before saving edits', async () => {
  const before = {
    name: 'Ski',
    startDate: '2027-01-12',
    endDate: '2027-01-18',
    description: '',
    destination: null,
  };
  const decide = vi.fn().mockResolvedValue(null);
  render(
    <TripReviewForm
      before={before}
      next={{ ...before, startDate: '2027-01-14' }}
      keys={['startDate']}
      baseCurrency="JPY"
      decide={decide}
    />
  );
  expect(screen.getByText('2027-01-12')).toBeInTheDocument();
  expect(screen.getByText('trip.dateHint')).toBeInTheDocument();
  const start = screen.getByLabelText('trip.startDate');
  fireEvent.change(start, { target: { value: '2027-01-20' } });
  expect(screen.getByRole('button', { name: 'trip.update' })).toBeDisabled();
  fireEvent.change(start, { target: { value: '2027-01-13' } });
  fireEvent.click(screen.getByRole('button', { name: 'trip.update' }));
  await waitFor(() => expect(decide).toHaveBeenCalledOnce());
  expect(Object.fromEntries(decide.mock.calls[0][1])).toEqual({
    decision: 'apply',
    startDate: '2027-01-13',
  });
});

it('links a creation draft from the assistant even when it has no trips', async () => {
  const id = 't_' + 'b'.repeat(43);
  mock.connections.mockResolvedValueOnce([
    {
      _id: 'first',
      clientName: 'Muse',
      expiresAt: new Date(),
      scope: 'trips:read trip-create:draft',
      trips: [],
      allTripScopes: ['trip-create:draft'],
    },
  ]);
  mock.pendingTrips.mockResolvedValueOnce([
    { _id: id, kind: 'trip-create', tripId: null, grantId: 'first', createdAt: new Date() },
  ]);
  render(await Assistants());
  expect(screen.getByRole('link', { name: /trip.reviewCreate/ })).toHaveAttribute(
    'href',
    '/settings/assistants/trips/' + id
  );
});
it.each(['origin', 'session', 'valid'])(
  'binds the first trip to the displayed proposal and owner (%s)',
  async (scenario) => {
    const id = 't_' + 'a'.repeat(43);
    mock.tripReview.mockResolvedValueOnce({
      operationId: 'op',
      tripId: null,
      expiresAt: new Date(),
      clientName: 'Demo',
      status: 'pending',
      before: null,
      baseCurrency: 'JPY',
      keys: ['name', 'description', 'startDate', 'endDate', 'destination'],
      next: { name: 'Snow', description: '', startDate: null, endDate: null, destination: null },
    });
    mock.decideTrip.mockResolvedValue({ status: 'applied', tripId: 'created' });
    render(await TripPage({ params: Promise.resolve({ id }) }));
    expect(screen.getByLabelText('trip.name')).toHaveValue('Snow');
    expect(mock.decideTrip).not.toHaveBeenCalled();
    if (scenario === 'origin') mock.origin.mockReturnValueOnce('https://other.example');
    if (scenario === 'session') mock.session.mockResolvedValueOnce({ userId: 'peer' });
    fireEvent.click(screen.getByRole('button', { name: 'trip.create' }));
    if (scenario === 'valid') {
      await waitFor(() => expect(mock.revalidate).toHaveBeenCalledWith('/trips/created'));
      expect(mock.decideTrip).toHaveBeenCalledWith(
        {},
        { actorId: 'owner', id, operationId: 'op' },
        expect.any(FormData)
      );
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent('missingDraft');
      expect(mock.decideTrip).not.toHaveBeenCalled();
    }
  }
);
it('shows attachment consent options, previews uploaded files and confirms receipt-only drafts', async () => {
  render(
    <ConsentForm
      trips={[{ id: '1', name: 'Yangshuo', isAdmin: true }]}
      requested={[
        'trips:read',
        'members:read',
        'expenses:draft',
        'expenses:attach',
        'itinerary:read',
        'itinerary:draft',
        'itinerary:attach',
      ]}
      decide={async () => {}}
    />
  );
  fireEvent.click(screen.getByLabelText(/permissions\.all/));
  fireEvent.change(screen.getByLabelText('features.members'), { target: { value: 'read' } });
  fireEvent.change(screen.getByLabelText('features.expenses'), { target: { value: 'draft' } });
  fireEvent.change(screen.getByLabelText('features.itinerary'), { target: { value: 'draft' } });
  expect(screen.getByLabelText('attachExpenses')).toBeInTheDocument();
  expect(screen.getByLabelText('attachItinerary')).toBeInTheDocument();

  cleanup();
  render(
    <DraftAttachmentList
      attachments={[
        {
          uploadId: 'u_' + 'a'.repeat(43),
          contentType: 'image/jpeg',
          size: 309000,
          fileName: 'receipt.jpg',
          url: 'https://r2.test/receipt.jpg',
        },
        {
          uploadId: 'u_' + 'b'.repeat(43),
          contentType: 'application/pdf',
          size: 2 * 1024 * 1024,
          fileName: 'flight.pdf',
          url: 'https://r2.test/flight.pdf',
        },
      ]}
    />
  );
  expect(screen.getByAltText('receipt.jpg')).toHaveAttribute('src', 'https://r2.test/receipt.jpg');
  expect(screen.getByText('flight.pdf')).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'openAttachment' })).toHaveLength(2);

  cleanup();
  const decide = vi.fn().mockResolvedValue(null);
  render(
    <ExpenseChangeForm
      proposal={{
        tripId: 'a'.repeat(24),
        requestId: '10d75dc8-1e38-47d0-b9b2-5da5cb91195f',
        baseCurrency: 'TWD',
        expectedRevision: 'b'.repeat(64),
        expenseId: 'c'.repeat(24),
        uploadIds: ['u_' + 'a'.repeat(43)],
      }}
      decide={decide}
    />
  );
  expect(screen.queryByRole('checkbox')).toBeNull();
  const apply = screen.getByRole('button', { name: 'applyExpenseReceipts' });
  expect(apply).toBeEnabled();
});

it('filters the history by current grant, trip and feature before paging', async () => {
  mock.connections.mockResolvedValueOnce([
    { _id: 'g', clientName: 'Demo', trips: [], allTripScopes: [] },
  ]);
  mock.recentActivity.mockResolvedValueOnce(
    Array.from({ length: 21 }, (_, i) => ({
      key: 'a' + i,
      source: 'budget',
      id: 'id' + i,
      grantId: 'g',
      tripId: '1',
      feature: 'budget',
      status: 'applied',
      direct: true,
      decidedAt: new Date(),
    }))
  );
  render(
    await History({ searchParams: Promise.resolve({ grant: 'g', trip: '1', feature: 'budget' }) })
  );
  expect(mock.recentActivity).toHaveBeenCalledWith({}, 'owner', ['g'], {
    tripId: '1',
    feature: 'budget',
    page: 1,
  });
  expect(screen.getByLabelText('activity.feature')).toHaveValue('budget');
  expect(screen.getByRole('link', { name: 'activity.next' }).getAttribute('href')).toContain(
    'page=2'
  );
  expect(screen.getAllByRole('link', { name: /activity.direct/ })).toHaveLength(20);
});
it.each([true, false])(
  'binds restore to a signed-in same-origin action (valid origin=%s)',
  async (valid) => {
    const target = { source: 'budget', id: 'a'.repeat(43) };
    mock.activityDetail.mockResolvedValueOnce({
      tripId: '1',
      tripName: 'Ski',
      feature: 'budget',
      clientName: 'Demo',
      canUndo: true,
      decidedAt: new Date(),
      changes: [{ field: 'total', before: 5000, after: 9000, unit: 'TWD' }],
    });
    render(await Activity({ params: Promise.resolve(target), searchParams: Promise.resolve({}) }));
    expect(screen.getByText('TWD 5000')).toBeVisible();
    expect(screen.getByText('TWD 9000')).toBeVisible();
    if (!valid) mock.origin.mockReturnValueOnce('https://other.example');
    fireEvent.click(screen.getByRole('button', { name: /undo/ }));
    if (valid) {
      await waitFor(() => expect(mock.undoActivity).toHaveBeenCalledWith({}, 'owner', target));
      expect(mock.revalidate).toHaveBeenCalledWith('/settings/assistants/activity');
      expect(mock.revalidate).toHaveBeenCalledWith('/trips/1/settlement');
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent('denied');
      expect(mock.undoActivity).not.toHaveBeenCalled();
    }
  }
);
it('explains incomplete undo reasons both statically and when undo fails validation', async () => {
  const target = { source: 'ledger', id: 'e_' + 'b'.repeat(43) };
  mock.activityDetail.mockResolvedValueOnce({
    tripId: '1',
    tripName: 'Yangshuo',
    feature: 'expenseUpdate',
    clientName: 'Muse',
    canUndo: false,
    undoBlockedReason: 'incomplete',
    decidedAt: new Date(),
    changes: [{ field: 'amount', before: 300, after: 600, unit: 'TWD' }],
  });
  render(await Activity({ params: Promise.resolve(target), searchParams: Promise.resolve({}) }));
  expect(screen.getByText('activity.incomplete')).toBeVisible();

  cleanup();
  mock.activityDetail
    .mockResolvedValueOnce({
      tripId: '1',
      tripName: 'Yangshuo',
      feature: 'expenseUpdate',
      clientName: 'Muse',
      canUndo: true,
      decidedAt: new Date(),
      changes: [{ field: 'amount', before: 300, after: 600, unit: 'TWD' }],
    })
    .mockResolvedValueOnce({
      tripId: '1',
      tripName: 'Yangshuo',
      feature: 'expenseUpdate',
      clientName: 'Muse',
      canUndo: true,
      decidedAt: new Date(),
      changes: [{ field: 'amount', before: 300, after: 600, unit: 'TWD' }],
    });
  mock.undoActivity.mockRejectedValueOnce(new TripWriteError('VALIDATION_ERROR'));
  render(await Activity({ params: Promise.resolve(target), searchParams: Promise.resolve({}) }));
  fireEvent.click(screen.getByRole('button', { name: /undo/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('incomplete');
});

it('applies one preset to selected trips, preserving the role limits and separate all-trip settings', () => {
  render(
    <ConsentForm
      trips={[
        { id: '1', name: 'Ski', isAdmin: true },
        { id: '2', name: 'City' },
        { id: '3', name: 'Beach' },
      ]}
      requested={[
        'trips:read',
        'itinerary:read',
        'itinerary:draft',
        'itinerary:write',
        'budget:read',
        'budget:draft',
        'expenses:read',
        'trip-create:draft',
        'offline_access',
      ]}
      decide={vi.fn()}
    />
  );
  const toggle = (name: string | RegExp) => fireEvent.click(screen.getByLabelText(name));
  const preset = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
  const form = () => new FormData(screen.getByLabelText('offline').closest('form')!);
  toggle('Ski');
  toggle('City');
  toggle('offline');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'City' } });
  expect(screen.getByLabelText('Beach')).not.toBeVisible();
  expect(screen.getByLabelText('Ski')).toBeVisible();
  preset('presetDraft');
  expect(form().getAll('trip')).toEqual(['1', '2']);
  expect(form().get('itinerary:draft:1')).toBe('on');
  expect(form().has('itinerary:draft:2')).toBe(false);
  expect(form().get('budget:draft:2')).toBe('on');
  expect(form().has('expenses:read:1')).toBe(false);
  expect(form().has('trip-create:draft:1')).toBe(false);
  toggle(/permissions.all/);
  preset('presetRead');
  expect(form().has('trip')).toBe(false);
  expect(JSON.parse(String(form().get('permissions')))).toEqual(['itinerary:read', 'budget:read']);
  toggle(/permissions.all/);
  expect(form().get('itinerary:draft:1')).toBe('on');
  expect(form().has('permissions')).toBe(false);
  preset('presetFull');
  const apply = screen.getByRole('button', { name: 'applyPreset' });
  expect(apply).toBeDisabled();
  const box = screen.getByRole('checkbox', { name: /itineraryWrite/ });
  expect(box).not.toBeChecked();
  expect(box).toHaveAccessibleName(/Ski/);
  expect(box).not.toHaveAccessibleName(/City/);
  fireEvent.click(box);
  fireEvent.click(apply);
  expect(form().get('itinerary:write:1')).toBe('on');
  expect(form().has('itinerary:write:2')).toBe(false);
  preset('presetRead');
  expect([...form().keys()].filter((k) => k.includes(':draft') || k.includes(':write'))).toEqual(
    []
  );
  preset('clear');
  expect([...form().keys()]).toEqual(['trip', 'trip', 'offline_access']);
  toggle(/permissions.all/);
  expect(JSON.parse(String(form().get('permissions')))).toEqual(['itinerary:read', 'budget:read']);
});

it('requires each new direct and advanced authorization, with no acknowledgement left after downgrading', () => {
  render(
    <ConsentForm
      trips={[]}
      requested={[
        'trips:read',
        'itinerary:read',
        'itinerary:draft',
        'itinerary:write',
        'itinerary:edit',
        'itinerary:delete',
        'itinerary:attach',
      ]}
      decide={vi.fn()}
    />
  );
  const all = screen.getByLabelText(/permissions.all/);
  fireEvent.click(all);
  const form = () => new FormData(all.closest('form')!);
  const full = screen.getByRole('button', { name: /presetFull/ });
  fireEvent.click(full);
  const apply = screen.getByRole('button', { name: 'applyPreset' });
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(4);
  for (const box of boxes) {
    expect(box).not.toBeChecked();
    expect(apply).toBeDisabled();
    fireEvent.click(box);
  }
  expect(form().get('permissions')).toBe('[]');
  fireEvent.click(apply);
  for (const op of ['edit', 'delete', 'attach', 'write'])
    expect(form().getAll('ack:itinerary:' + op)).toEqual(['on']);
  fireEvent.click(screen.getByRole('button', { name: /presetRead/ }));
  expect([...form().keys()]).toEqual(['allTrips', 'permissions']);
  expect(JSON.parse(String(form().get('permissions')))).toEqual(['itinerary:read']);
  fireEvent.click(full);
  expect(screen.getByRole('button', { name: 'applyPreset' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  expect(JSON.parse(String(form().get('permissions')))).toEqual(['itinerary:read']);
});

it('keeps edits to a different connection when retrying an uncertain revocation', async () => {
  const grants = ['first', 'second'].map((id) => ({
    _id: id,
    clientName: 'Muse',
    expiresAt: new Date(),
    scope: 'trips:read budget:read budget:draft',
    allTripScopes: ['budget:read', 'budget:draft'],
    trips: [],
  }));
  mock.connections.mockResolvedValue(grants);
  const pending = Promise.withResolvers<string>();
  mock.revokeGrant.mockRejectedValueOnce(new Error('timeout')).mockReturnValueOnce(pending.promise);
  render(await Assistants());
  fireEvent.click(screen.getAllByRole('button', { name: 'edit' })[0]);
  const budget = screen.getByLabelText('features.budget');
  fireEvent.change(budget, { target: { value: 'read' } });
  await openRevoke(1);
  const cancel = screen.getByRole('button', { name: 'permissions.cancel' });
  await waitFor(() => expect(cancel).toHaveFocus());
  fireEvent.click(screen.getByRole('button', { name: 'permissions.confirmRevoke' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('permissions.revokeFailed');
  expect(mock.connections).toHaveBeenCalledTimes(2);
  expect(screen.getByText('#second')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'permissions.retry' }));
  const processing = screen.getByRole('button', { name: 'permissions.revoking' });
  expect(processing).toBeDisabled();
  fireEvent.click(processing);
  expect(cancel).toBeDisabled();
  pending.resolve('inactive');
  expect(await screen.findByText('permissions.inactive')).toBeVisible();
  expect(mock.revokeGrant).toHaveBeenCalledTimes(2);
  expect(mock.revokeGrant).toHaveBeenLastCalledWith({}, 'owner', 'second');
  expect(screen.queryByText('#second')).toBeNull();
  expect(screen.getByText('#first')).toBeVisible();
  expect(budget).toBeInTheDocument();
  expect(budget).toHaveValue('read');
});

it('renders the external assistant transition guide and MCP URL when APP_URL is configured', async () => {
  mock.connections.mockResolvedValueOnce([]);
  render(await Assistants());
  expect(screen.getByRole('heading', { name: 'transition.title' })).toBeInTheDocument();
  expect(screen.getByText('transition.body')).toBeInTheDocument();
  expect(screen.getByText(issuer + '/api/mcp')).toBeInTheDocument();
  expect(screen.getByText('transition.connectHint')).toBeInTheDocument();
});

it('shows the unavailable connection notice when APP_URL is unset', async () => {
  vi.stubEnv('APP_URL', '');
  mock.connections.mockResolvedValueOnce([]);
  render(await Assistants());
  expect(screen.getByRole('heading', { name: 'transition.title' })).toBeInTheDocument();
  expect(screen.getByText('transition.connectUnavailable')).toBeInTheDocument();
  expect(screen.queryByText('transition.connectHint')).not.toBeInTheDocument();
});
