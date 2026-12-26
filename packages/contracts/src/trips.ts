import { z } from 'zod';
import {
  clientRequestIdSchema,
  currencyCodeSchema,
  dateSchema,
  utcTimestampSchema,
  idSchema,
  ledgerFields,
  ledgerInputFields,
  mutationIdentity,
  resourceRevisionSchema,
} from './primitives.ts';

export const tripSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string().nullable(),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  destination: z.string().nullable(),
  archived: z.boolean(),
  memberCount: z.number().int().nonnegative(),
  mySpent: z.number(),
  myBalance: z.number(),
  phase: z.enum(['upcoming', 'ongoing', 'past', 'unscheduled']),
});
export type MobileTrip = z.infer<typeof tripSchema>;

// Optional supplementary figures have an independent response. Old trip lists remain valid.
export const TRIP_ESTIMATE_BATCH_SIZE = 50;
export const tripEstimateIds = z.array(idSchema).min(1).max(TRIP_ESTIMATE_BATCH_SIZE);
const shareTotal = z
  .number()
  .nonnegative()
  .refine((n) => Math.round(n * 100) / 100 === n);
export const tripShareEstimatesSchema = z
  .object({
    displayCurrency: currencyCodeSchema,
    items: z
      .array(
        z
          .object({
            tripId: idSchema,
            ...ledgerFields,
            mySpent: shareTotal,
            displayAmount: shareTotal,
          })
          .strict()
      )
      .max(TRIP_ESTIMATE_BATCH_SIZE),
  })
  .strict();
export type TripShareEstimates = z.infer<typeof tripShareEstimatesSchema>;

export const landingSchema = tripSchema.extend({
  role: z.enum(['admin', 'member']),
  expenseCount: z.number().int().nonnegative(),
  todayGroupSpent: z.number(),
  budgetTotal: z.number().nullable(),
});
export const tripsSchema = z.object({
  items: z.array(tripSchema),
  nextPage: z.number().int().positive().nullable(),
});

export const currencySettingsSchema = z
  .object({
    default_currency: currencyCodeSchema.nullable(),
    currencies: z
      .array(
        z
          .object({
            code: currencyCodeSchema,
            rate: z.number().finite().positive().nullable(),
          })
          .strict()
      )
      .max(30),
  })
  .strict();

// E1: online confirmation; one account-scoped UUID survives every retry.
export const tripFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(2000).default(''),
    start_date: dateSchema.nullable().default(null),
    end_date: dateSchema.nullable().default(null),
  })
  .strict()
  .refine((v) => !v.start_date || !v.end_date || v.start_date <= v.end_date, 'Invalid date range');
export const tripCreateInput = tripFieldsSchema.safeExtend({
  client_request_id: clientRequestIdSchema.toLowerCase(),
});
export const inviteCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]{6,10}$/);
export const tripJoinInput = z
  .object({
    client_request_id: clientRequestIdSchema.toLowerCase(),
    invite_code: inviteCodeSchema,
  })
  .strict();
export const tripMutationResultSchema = z.object({
  tripId: idSchema,
  alreadyMember: z.boolean().optional(),
});
export const invitationSchema = z.object({ code: inviteCodeSchema, url: z.url() });
export type TripCreateInput = z.infer<typeof tripCreateInput>;
export type TripJoinInput = z.infer<typeof tripJoinInput>;
export type TripMutationResult = z.infer<typeof tripMutationResultSchema>;

// G1a: a location keeps its real coordinates; omitted changes preserve all historical fields.
export const tripLocationSchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    display_name: z.string().trim().min(1).max(2000),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    names: z.record(z.string(), z.string()).optional(),
    country: z.string().optional(),
    country_code: z.string().optional(),
  })
  .strict();
export const tripChangesSchema = z
  .object({
    name: tripFieldsSchema.shape.name.optional(),
    description: z.string().trim().max(2000).optional(),
    start_date: dateSchema.nullable().optional(),
    end_date: dateSchema.nullable().optional(),
    destination_location: tripLocationSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Changes required')
  .refine((v) => !v.start_date || !v.end_date || v.start_date <= v.end_date, 'Invalid date range');
export const tripUpdateInput = z
  .object({ ...mutationIdentity, changes: tripChangesSchema })
  .strict();
export const tripArchiveInput = z.object({ ...mutationIdentity, archived: z.boolean() }).strict();
export const tripSettingsSchema = z.object({
  tripId: idSchema,
  name: z.string(),
  description: z.string(),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  destination: tripLocationSchema.nullable(),
  role: z.enum(['admin', 'member']),
  archived: z.boolean(),
  revision: resourceRevisionSchema,
  archiveRevision: resourceRevisionSchema,
});
export const tripManagementResultSchema = z
  .object({
    tripId: idSchema,
    revision: resourceRevisionSchema.optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => (v.revision !== undefined) !== (v.archived !== undefined), 'Outcome required');
export type TripSettings = z.infer<typeof tripSettingsSchema>;
export type TripUpdateInput = z.infer<typeof tripUpdateInput>;
export type TripArchiveInput = z.infer<typeof tripArchiveInput>;
export type TripManagementResult = z.infer<typeof tripManagementResultSchema>;
export type TripLocation = z.infer<typeof tripLocationSchema>;

// G2a: 1 foreign unit = TWD; settings never rewrite existing expenses.
export const tripCurrencyInput = z
  .object({
    ...mutationIdentity,
    settings: currencySettingsSchema,
  })
  .strict();
export const tripCurrencyContextSchema = z.object({
  tripId: idSchema,
  role: z.enum(['admin', 'member']),
  revision: resourceRevisionSchema,
  settings: currencySettingsSchema.nullable(),
  supportedCurrencies: z.array(currencyCodeSchema),
});
const referenceRateFields = z.object({
  rates: z.record(currencyCodeSchema, z.number().finite().positive()),
  dates: z.record(currencyCodeSchema, dateSchema),
  provider: z.literal('Frankfurter'),
});
/** Every quote is per one unit of `base`, which is itself 1 and needs no publication date. */
const quotedIn = (base: string, v: z.infer<typeof referenceRateFields>) =>
  v.rates[base] === 1 &&
  Object.keys(v.rates).every((code) => code === base || v.dates[code] !== undefined);
// The TWD daily snapshot (public GET and the server's rebase source).
export const referenceRatesSchema = referenceRateFields.refine(
  (v) => quotedIn('TWD', v),
  'Publication date required'
);
export type TripCurrencyInput = z.infer<typeof tripCurrencyInput>;
export type TripCurrencyContext = z.infer<typeof tripCurrencyContextSchema>;
export type CurrencySettings = z.infer<typeof currencySettingsSchema>;
export type ReferenceRates = z.infer<typeof referenceRatesSchema>;

// G1b member management. IDs and virtual flags are member-only; no login identifiers.
export const virtualMemberNameSchema = z.string().trim().min(1).max(200);
export const tripMembersSchema = z.object({
  tripId: idSchema,
  role: z.enum(['admin', 'member']),
  revision: resourceRevisionSchema,
  members: z.array(
    z.object({
      id: idSchema,
      displayName: z.string(),
      isVirtual: z.boolean(),
      role: z.enum(['admin', 'member']),
      joinedAt: utcTimestampSchema.nullable(),
    })
  ),
});
export const virtualMemberCreateInput = z
  .object({ ...mutationIdentity, display_name: virtualMemberNameSchema })
  .strict();
export const virtualMemberRenameInput = virtualMemberCreateInput;
export const memberMutationResultSchema = z
  .object({ tripId: idSchema, memberId: idSchema, revision: resourceRevisionSchema })
  .strict();
export type TripMembers = z.infer<typeof tripMembersSchema>;
export type VirtualMemberCreateInput = z.infer<typeof virtualMemberCreateInput>;
export type VirtualMemberRenameInput = z.infer<typeof virtualMemberRenameInput>;
export type MemberMutationResult = z.infer<typeof memberMutationResultSchema>;

// G1c: destructive/member access operations use a fresh online context.
export const tripAccessContextSchema = tripMembersSchema.extend({
  name: z.string(),
  accessRevision: resourceRevisionSchema,
  expenseCount: z.number().int().nonnegative(),
  paymentCount: z.number().int().nonnegative(),
  canLeave: z.boolean(),
});
export const tripAccessInput = z.discriminatedUnion('action', [
  z
    .object({
      ...mutationIdentity,
      action: z.literal('role'),
      member_id: idSchema.toLowerCase(),
      role: z.enum(['admin', 'member']),
    })
    .strict(),
  z
    .object({ ...mutationIdentity, action: z.literal('remove'), member_id: idSchema.toLowerCase() })
    .strict(),
  z.object({ ...mutationIdentity, action: z.literal('leave') }).strict(),
  z.object({ ...mutationIdentity, action: z.literal('delete') }).strict(),
]);
export const tripAccessResultSchema = z
  .object({
    tripId: idSchema,
    action: z.enum(['role', 'remove', 'leave', 'delete']),
    exited: z.boolean(),
  })
  .strict()
  .refine(
    (v) => v.exited === (v.action === 'leave' || v.action === 'delete'),
    'Invalid exit result'
  );
export const memberClaimInvitationSchema = z.object({ url: z.url() });
export type TripAccessContext = z.infer<typeof tripAccessContextSchema>;
export type TripAccessInput = z.infer<typeof tripAccessInput>;
export type TripAccessResult = z.infer<typeof tripAccessResultSchema>;

// v2 trip, list and currency extensions
export const tripCreateV2Input = tripCreateInput.safeExtend(ledgerInputFields);
export const tripJoinV2Input = tripJoinInput;
export const tripCurrencyV2Input = tripCurrencyInput.safeExtend(ledgerInputFields);
export const tripV2Schema = tripSchema.safeExtend(ledgerFields);
/** Explicit list modes are additive; omitted parameters preserve installed clients. */
export const tripListQuerySchema = z
  .object({
    page: z
      .string()
      .regex(/^[1-9]\d{0,5}$/)
      .default('1'),
    date: dateSchema.optional(),
    archive: z.enum(['all', 'unarchived', 'archived']).default('all'),
    sort: z.enum(['legacy', 'list', 'quick-add']).default('legacy'),
    preferred_trip_id: idSchema.optional(),
  })
  .strict()
  .refine((value) => value.sort !== 'quick-add' || value.archive === 'unarchived', {
    message: 'Quick-add requires unarchived trips',
    path: ['archive'],
  })
  .refine((value) => !value.preferred_trip_id || value.sort === 'quick-add', {
    message: 'Preference requires quick-add ordering',
    path: ['preferred_trip_id'],
  });
export const tripListMetadataSchema = z.object({
  preferredTripId: idSchema.optional(),
  archive: z.enum(['all', 'unarchived', 'archived']),
  sort: z.enum(['legacy', 'list', 'quick-add']),
  date: dateSchema,
  counts: z.object({
    unarchived: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
  }),
  quickAdd: z.object({
    candidateCount: z.number().int().nonnegative(),
    ongoingCount: z.number().int().nonnegative(),
    directTripId: idSchema.nullable(),
  }),
});
export const tripsV2Schema = tripsSchema.safeExtend({
  items: z.array(tripV2Schema),
  metadata: tripListMetadataSchema.optional(),
});
/** New selection readers require metadata; old servers cannot masquerade as filtered results. */
export const tripSelectionV2Schema = tripsV2Schema.safeExtend({ metadata: tripListMetadataSchema });
export type TripListQuery = z.infer<typeof tripListQuerySchema>;
export type TripListMetadata = z.infer<typeof tripListMetadataSchema>;
export const landingV2Schema = landingSchema.safeExtend(ledgerFields);
export const tripCurrencyContextV2Schema = tripCurrencyContextSchema.safeExtend(ledgerFields);
// Rebased to the trip base, so it must not inherit the snapshot's TWD = 1 rule.
export const referenceRatesV2Schema = referenceRateFields
  .extend({ ...ledgerFields, unavailable: z.array(currencyCodeSchema) })
  .refine((v) => quotedIn(v.ledger.baseCurrency, v), 'Publication date required');
