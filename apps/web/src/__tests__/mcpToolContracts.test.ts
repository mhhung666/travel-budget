// @vitest-environment node
import { expect, it } from 'vitest';
import { ITINERARY_APPEND_ACTIVITY_TYPES } from '@/lib/itineraryLimits';
import {
  TRAVEL_MODES,
  expenseCategories,
  quickExpenseItems,
  travelExpenseItems,
} from '@travel-budget/contracts';
import { CATEGORY_CODES } from '@/constants/categories';
import { allTripAccess, tripScopes } from '@/lib/mcp/access';
import { listTools } from '@/lib/mcp/tools';

const grant = {
  grantId: 'test',
  clientId: 'muse',
  actorId: 'a'.repeat(24),
  creationScopes: tripScopes.filter((s) => s.startsWith('trip-create:')),
  trips: allTripAccess([...tripScopes], [{ id: 'b'.repeat(24), isAdmin: true }]),
};
const tools = listTools(grant);
const find = (name: string) => tools.find((tool) => tool.name === name)!;

it('keeps expense writes, filters and budget categories aligned with all editable Web shortcuts', () => {
  expect(tools).toHaveLength(49);
  expect(CATEGORY_CODES).toEqual(expenseCategories);
  const categoryEnum = JSON.stringify(expenseCategories);
  const usingCategories = tools.filter((t) =>
    JSON.stringify(t.inputSchema).includes('"category":{')
  );
  expect(usingCategories).toHaveLength(9);
  for (const tool of usingCategories) {
    expect(JSON.stringify(tool.inputSchema)).toContain(categoryEnum);
    expect(JSON.stringify(tool.inputSchema)).not.toMatch(/subcategory|itemKey/i);
  }
  for (const name of [
    'propose_expense',
    'create_expense',
    'propose_expenses',
    'create_expenses',
    'propose_expense_update',
    'update_expense',
  ]) {
    const { description, inputSchema } = find(name);
    expect(JSON.stringify(inputSchema)).toContain('"itineraryActivity"');
    expect(description).toContain('itinerary:read');
    for (const [key, category] of [...quickExpenseItems, ...travelExpenseItems]) {
      expect(description).toMatch(new RegExp(category + '=[a-zA-Z,]*\\b' + key + '\\b'));
    }
  }
  expect(find('list_expenses').inputSchema.properties).toMatchObject({
    includeSplits: { type: 'boolean' },
    activityId: { type: 'string' },
  });
  expect(find('list_expenses').description).toContain('itineraryDayTotal');
  expect(find('get_expense').description).toContain('expenses:edit');
});

it('advertises the same six travel modes and eight selectable types for every itinerary write', () => {
  for (const name of [
    'propose_itinerary',
    'update_itinerary',
    'propose_itinerary_batch',
    'append_itinerary_batch',
    'propose_itinerary_edits',
    'edit_itinerary',
  ]) {
    const { inputSchema, description } = find(name);
    const contract = JSON.stringify(inputSchema);
    expect(contract).toContain('"travelTime"');
    expect(contract).toContain(JSON.stringify(TRAVEL_MODES));
    expect(contract).toContain(JSON.stringify(ITINERARY_APPEND_ACTIVITY_TYPES));
    expect(contract).not.toContain('"transport"');
    expect(description).toContain('travelTime');
    expect(description).toContain('search_itinerary_places');
    expect(description).toContain('itinerary:places:write');
    expect(contract).toContain('"fromPlace"');
    expect(description).toContain('fromPlace:{id}');
    expect(description).toContain('ONE activity per leg');
    expect(description).toContain('endDayOffset');
    expect(description).toContain('locationName');
    expect(contract).toContain('"branchConfirmed"');
    expect(contract).toContain('pick_');
    expect(contract).not.toMatch(/"lat"|"lon"|"picker"|"display_name"/);
  }
  expect(find('get_itinerary').description).toContain('previousDay');
});

it('keeps each optional local-day view on its existing read tool', () => {
  for (const name of ['list_trips', 'get_itinerary', 'get_my_budget', 'get_settlement']) {
    const { inputSchema, description } = find(name);
    expect(inputSchema.properties).toMatchObject({ today: { type: 'string', format: 'date' } });
    expect(description).toContain('today');
  }
  expect(find('get_itinerary').inputSchema.properties).toMatchObject({
    localTime: { type: 'string' },
  });
  expect(find('get_my_budget').description).toContain('pace.todaySpent');
  expect(find('get_settlement').description).toContain('recordedPaymentCount');
});

it('advertises write-only confirmation codes, append semantics and only reviewed ticket removal', () => {
  expect(find('get_itinerary').inputSchema.properties).toMatchObject({
    includeAttachments: { type: 'boolean' },
    includeConfirmationStatus: { type: 'boolean' },
  });
  expect(find('get_itinerary').description).toContain('itinerary:attachments:read');
  for (const name of [
    'propose_itinerary',
    'update_itinerary',
    'propose_itinerary_batch',
    'append_itinerary_batch',
    'propose_itinerary_edits',
    'edit_itinerary',
  ]) {
    const { inputSchema, description } = find(name);
    const schema = JSON.stringify(inputSchema);
    expect(schema).toContain('"confirmationCode"');
    expect(schema).toContain('"uploadIds"');
    expect(description).toContain('PNR');
    expect(description).toContain('itinerary:confirmation:write');
    expect(description).toContain('append tickets');
    expect(schema.includes('"ticketDetails"')).toBe(name === 'propose_itinerary_edits');
    expect(schema.includes('"estimatedDeparture"')).toBe(name === 'propose_itinerary_edits');
    expect(schema).not.toContain('"seat"');
    expect(schema.includes('"removeAttachmentIds"')).toBe(name === 'propose_itinerary_edits');
  }
  expect(find('propose_itinerary_edits').description).toContain('itinerary:attachments:remove');
  expect(find('edit_itinerary').description).toContain('propose_itinerary_edits');
});

it('offers external one-place lookup only to authorized admins, independent of daily coordinates', () => {
  const tool = find('search_itinerary_places');
  expect(tool.annotations).toMatchObject({
    readOnlyHint: true,
    openWorldHint: true,
    destructiveHint: false,
  });
  expect(tool.inputSchema.required).toEqual(
    expect.arrayContaining(['tripId', 'query', 'userInitiated'])
  );
  expect(tool.inputSchema.properties).toMatchObject({
    city: { type: 'string' },
    userInitiated: { const: true },
  });
  expect(JSON.stringify(tool.outputSchema)).toContain('"address"');
  expect(JSON.stringify(tool.outputSchema)).not.toMatch(/"(lat|lon|picker|osm|tripId)"/);
  const allowed = (filter: (scope: string) => boolean, isAdmin = true) =>
    listTools({
      ...grant,
      trips: allTripAccess(tripScopes.filter(filter), [{ id: 'b'.repeat(24), isAdmin }]),
    }).map((t) => t.name);
  expect(allowed((s) => s !== 'itinerary:places:write')).not.toContain(tool.name);
  expect(allowed(() => true, false)).not.toContain(tool.name);
  expect(allowed((s) => s !== 'itinerary:places:read')).toContain(tool.name);
});

it('publishes day.place read, set, clear and preserve on the existing itinerary tools', () => {
  const read = find('get_itinerary');
  expect(read.description.slice(0, 150)).toContain('day.place');
  expect(read.inputSchema.properties).toMatchObject({
    includePlaceCoordinates: {
      type: 'boolean',
      description: expect.stringContaining('itinerary:places:read'),
    },
    placeQuery: { type: 'string', description: expect.stringContaining('day.place') },
  });
  expect(read.outputSchema).toMatchObject({
    type: 'object',
    properties: {
      days: {
        items: {
          required: expect.arrayContaining(['place']),
          properties: {
            place: {
              description: expect.stringContaining('day.place'),
              anyOf: [
                {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    countryCode: { type: 'string' },
                    level: { enum: expect.arrayContaining(['city', 'locality']) },
                    type: { enum: expect.arrayContaining(['airport', 'district']) },
                    parentId: {},
                    city: {},
                    admin1: {},
                    lat: { type: 'number' },
                    lon: { type: 'number' },
                  },
                },
                { type: 'null' },
              ],
            },
            placeNeedsReview: { const: true },
          },
        },
      },
    },
  });
  for (const name of ['propose_itinerary_edits', 'edit_itinerary']) {
    const edit = find(name);
    expect(edit.description.slice(0, 150)).toContain('day.place');
    expect(edit.description).toContain('overnight city');
    expect(edit.description).toContain('transfer-only days');
    expect(edit.inputSchema.properties).toMatchObject({
      edits: {
        items: {
          required: expect.not.arrayContaining(['place']),
          properties: {
            place: {
              description: expect.stringContaining('day.place'),
              anyOf: [
                {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id'],
                  properties: { id: { type: 'string' } },
                },
                { type: 'null' },
              ],
            },
          },
        },
      },
    });
  }
});
