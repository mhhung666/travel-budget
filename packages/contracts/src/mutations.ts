import { z } from 'zod';
import {
  budgetMutationResultSchema,
  expenseMutationResultSchema,
  paymentMutationResultSchema,
} from './expenses.ts';
import { idSchema, ledgerFields, ledgerSchema } from './primitives.ts';
import {
  memberMutationResultSchema,
  tripAccessResultSchema,
  tripManagementResultSchema,
  tripMutationResultSchema,
} from './trips.ts';

export const mutationRequestSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_found') }),
  z
    .object({
      status: z.literal('committed'),
      operation: z.enum([
        'trip.create',
        'trip.join',
        'trip.update',
        'trip.currency',
        'budget.set',
        'trip.archive',
        'trip.access',
        'member.create',
        'member.rename',
        'expense.update',
        'expense.delete',
        'payment.create',
        'payment.delete',
      ]),
      resourceId: idSchema,
      result: z.union([
        expenseMutationResultSchema.strict(),
        paymentMutationResultSchema.strict(),
        tripManagementResultSchema.strict(),
        tripMutationResultSchema.strict(),
        budgetMutationResultSchema,
        memberMutationResultSchema,
        tripAccessResultSchema,
      ]),
    })
    .refine(
      (v) =>
        v.operation === 'budget.set'
          ? 'updated' in v.result && v.result.updated === true && v.resourceId === v.result.tripId
          : v.operation === 'trip.access'
            ? 'exited' in v.result && v.resourceId === v.result.tripId
            : v.operation.startsWith('member.')
              ? 'memberId' in v.result && v.resourceId === v.result.memberId
              : v.operation.startsWith('expense.')
                ? 'expenseId' in v.result &&
                  v.resourceId === v.result.expenseId &&
                  (v.operation === 'expense.update'
                    ? !!v.result.revision
                    : v.result.deleted === true)
                : v.operation.startsWith('payment.')
                  ? 'paymentId' in v.result &&
                    v.resourceId === v.result.paymentId &&
                    (v.operation === 'payment.create'
                      ? !!v.result.revision
                      : v.result.deleted === true)
                  : v.operation === 'trip.update' ||
                      v.operation === 'trip.currency' ||
                      v.operation === 'trip.archive'
                    ? !('exited' in v.result) &&
                      !('memberId' in v.result) &&
                      !('expenseId' in v.result) &&
                      !('paymentId' in v.result) &&
                      v.resourceId === v.result.tripId &&
                      (v.operation !== 'trip.archive'
                        ? 'revision' in v.result && !!v.result.revision
                        : 'archived' in v.result && v.result.archived !== undefined)
                    : !('exited' in v.result) &&
                      !('memberId' in v.result) &&
                      !('expenseId' in v.result) &&
                      !('paymentId' in v.result) &&
                      !('revision' in v.result) &&
                      !('archived' in v.result) &&
                      !('updated' in v.result) &&
                      v.resourceId === v.result.tripId,
      'Receipt outcome does not match its operation'
    ),
  z.object({
    status: z.literal('rejected'),
    operation: z.enum([
      'trip.create',
      'trip.join',
      'trip.update',
      'trip.currency',
      'budget.set',
      'trip.archive',
      'trip.access',
      'member.create',
      'member.rename',
      'expense.update',
      'expense.delete',
      'payment.create',
      'payment.delete',
    ]),
    code: z.enum([
      'INVITATION_INVALID',
      'FORBIDDEN',
      'RESOURCE_CHANGED',
      'RESOURCE_GONE',
      'VALIDATION_ERROR',
      'SETTLEMENT_CHANGED',
    ]),
    tripId: idSchema.optional(),
  }),
]);
export type MutationRequest = z.infer<typeof mutationRequestSchema>;

export const mutationRequestV2Schema = z.discriminatedUnion('status', [
  mutationRequestSchema.options[0],
  z
    .object({
      ...mutationRequestSchema.options[1].shape,
      ledger: ledgerSchema,
      result: z.union([
        expenseMutationResultSchema.safeExtend(ledgerFields).strict(),
        paymentMutationResultSchema.safeExtend(ledgerFields).strict(),
        tripManagementResultSchema.safeExtend(ledgerFields).strict(),
        tripMutationResultSchema.safeExtend(ledgerFields).strict(),
        budgetMutationResultSchema.safeExtend(ledgerFields).strict(),
        memberMutationResultSchema.safeExtend(ledgerFields).strict(),
        tripAccessResultSchema.safeExtend(ledgerFields).strict(),
      ]),
    })
    .refine((v) => {
      const { ledger: _resultLedger, ...result } = v.result;
      return (
        v.ledger.baseCurrency === _resultLedger.baseCurrency &&
        mutationRequestSchema.safeParse({ ...v, result }).success
      );
    }, 'Receipt outcome or unit does not match'),
  z.object({
    ...mutationRequestSchema.options[2].shape,
    code: z.enum([
      ...mutationRequestSchema.options[2].shape.code.options,
      'LEDGER_CURRENCY_MISMATCH',
      'FEATURE_NOT_AVAILABLE',
      'CLIENT_UPGRADE_REQUIRED',
    ]),
    ledger: ledgerSchema.optional(),
  }),
]);
export type LedgerMutationRequest = z.infer<typeof mutationRequestV2Schema>;
