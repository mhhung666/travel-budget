import {
  budgetContextV2Schema,
  budgetMutationResultV2Schema,
  budgetV2Input,
  expenseCreateV2Input,
  expenseDeleteV2Input,
  expenseDetailV2Schema,
  expenseEditContextV2Schema,
  expenseMutationResultSchema,
  expenseOptionsV2Schema,
  expensePreviewV2Input,
  expensePreviewV2Schema,
  expenseRequestV2Schema,
  expenseSearchInputSchema,
  expenseSearchV2Schema,
  expensesV2Schema,
  expenseUpdateV2Input,
  paymentContextV2Schema,
  paymentCreateV2Input,
  paymentDeleteV2Input,
  paymentMutationResultSchema,
  paymentRevokeContextV2Schema,
  settlementV2Schema,
} from './expenses.ts';
import { mutationRequestV2Schema } from './mutations.ts';
import { ledgerCapabilitiesSchema, ledgerFields, ledgerSchema } from './primitives.ts';
import {
  receiptAttachmentsV2Schema,
  receiptUploadTicketSchema,
  receiptViewV2Schema,
  receiptWriteCommand,
  receiptWriteInput,
  receiptWriteStateSchema,
} from './receipts.ts';
import {
  invitationSchema,
  landingV2Schema,
  memberClaimInvitationSchema,
  memberMutationResultSchema,
  referenceRatesV2Schema,
  tripAccessContextSchema,
  tripAccessInput,
  tripAccessResultSchema,
  tripArchiveInput,
  tripCreateV2Input,
  tripCurrencyContextV2Schema,
  tripCurrencyV2Input,
  tripJoinV2Input,
  tripManagementResultSchema,
  tripMembersSchema,
  tripMutationResultSchema,
  tripSettingsSchema,
  tripsV2Schema,
  tripUpdateInput,
  virtualMemberCreateInput,
  virtualMemberRenameInput,
} from './trips.ts';

export {
  MAX_EXPENSE_AMOUNT,
  MAX_EXPENSE_DESCRIPTION,
  MAX_EXPENSE_MEMBERS,
  clientRequestIdSchema,
  currencyCodeSchema,
  dateSchema,
  expenseRate,
  idSchema,
  isCentShare,
  isPositiveCentAmount,
  ledgerCapabilitiesSchema,
  ledgerSchema,
  originalExpenseAmount,
  resourceRevisionSchema,
  utcTimestampSchema,
  type Ledger,
} from './primitives.ts';
export { COMMON_CURRENCY_CODES, CURRENCY_SYMBOLS, formatLedgerAmount } from './currencyDisplay.ts';
export * from './auth.ts';
export * from './notifications.ts';
export * from './itinerary.ts';
export * from './trips.ts';
export * from './expenses.ts';
export * from './reporting.ts';
export * from './travelMap.ts';
export * from './budgetPace.ts';
export * from './journey.ts';
export * from './travelTime.ts';
export * from './receipts.ts';
export * from './ticketDetails.ts';
export * from './tickets.ts';
export * from './mutations.ts';

export const v2Schemas = {
  V2ReceiptWriteInput: receiptWriteInput,
  V2ReceiptWriteCommand: receiptWriteCommand,
  V2ReceiptWriteState: receiptWriteStateSchema,
  V2ReceiptUploadTicket: receiptUploadTicketSchema,
  V2ReceiptAttachments: receiptAttachmentsV2Schema,
  V2ReceiptView: receiptViewV2Schema,
  V2ExpenseSearch: expenseSearchV2Schema,
  V2ExpenseSearchInput: expenseSearchInputSchema,
  V2BudgetInput: budgetV2Input,
  V2BudgetContext: budgetContextV2Schema,
  V2BudgetMutationResult: budgetMutationResultV2Schema,
  V2Ledger: ledgerSchema,
  V2Capabilities: ledgerCapabilitiesSchema,
  V2TripCreateInput: tripCreateV2Input,
  V2TripJoinInput: tripJoinV2Input,
  V2TripUpdateInput: tripUpdateInput,
  V2TripArchiveInput: tripArchiveInput,
  V2TripAccessInput: tripAccessInput,
  V2VirtualMemberCreateInput: virtualMemberCreateInput,
  V2VirtualMemberRenameInput: virtualMemberRenameInput,
  V2ExpenseCreateInput: expenseCreateV2Input,
  V2ExpensePreviewInput: expensePreviewV2Input,
  V2ExpenseUpdateInput: expenseUpdateV2Input,
  V2ExpenseDeleteInput: expenseDeleteV2Input,
  V2PaymentCreateInput: paymentCreateV2Input,
  V2PaymentDeleteInput: paymentDeleteV2Input,
  V2TripCurrencyInput: tripCurrencyV2Input,
  V2Trips: tripsV2Schema,
  V2Landing: landingV2Schema,
  V2Expenses: expensesV2Schema,
  V2ExpenseDetail: expenseDetailV2Schema,
  V2ExpenseOptions: expenseOptionsV2Schema,
  V2ExpensePreview: expensePreviewV2Schema,
  V2Settlement: settlementV2Schema,
  V2ExpenseEditContext: expenseEditContextV2Schema,
  V2PaymentContext: paymentContextV2Schema,
  V2PaymentRevokeContext: paymentRevokeContextV2Schema,
  V2TripCurrencyContext: tripCurrencyContextV2Schema,
  V2ReferenceRates: referenceRatesV2Schema,
  V2MutationRequest: mutationRequestV2Schema,
  V2ExpenseRequest: expenseRequestV2Schema,
  V2TripSettings: tripSettingsSchema.safeExtend(ledgerFields),
  V2TripMembers: tripMembersSchema.safeExtend(ledgerFields),
  V2TripAccessContext: tripAccessContextSchema.safeExtend(ledgerFields),
  V2MemberClaimInvitation: memberClaimInvitationSchema.safeExtend(ledgerFields),
  V2Invitation: invitationSchema.safeExtend(ledgerFields),
  V2TripMutationResult: tripMutationResultSchema.safeExtend(ledgerFields),
  V2TripManagementResult: tripManagementResultSchema.safeExtend(ledgerFields),
  V2MemberMutationResult: memberMutationResultSchema.safeExtend(ledgerFields),
  V2TripAccessResult: tripAccessResultSchema.safeExtend(ledgerFields),
  V2ExpenseMutationResult: expenseMutationResultSchema.safeExtend(ledgerFields),
  V2PaymentMutationResult: paymentMutationResultSchema.safeExtend(ledgerFields),
} as const;
