import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { combineReadStates, needsInitialPlaceholder } from '@/lib/queryReadState';
import { useTranslations } from 'next-intl';
import type { SetBudgetInput } from '@/lib/validation';
import { useDialog } from '@/hooks/useDialog';
import { useToast } from '@/hooks/use-toast';
import type { ExpenseFormData } from '@/components/trips/detail/expense-form';
import type { AddExpensePrefill } from '@/components/trips/space/TripSpaceContext';
import {
  useTripShell,
  useCurrentUser,
  useMembers,
  useExpenseTags,
  useItinerary,
  useExpenseMutations,
  useTripMutations,
} from '@/hooks/queries';

/**
 * Controller hook for the trip-space shell (trips/[id]/layout.tsx).
 *
 * The shell owns the cross-tab pieces of the trip space: the persistent
 * budget/total summary bar, the always-available "add expense" flow (FAB on
 * mobile, toolbar button on the expenses tab) and the budget dialog reached
 * from the "more" menu. Warm the signed-in member's split roster once the
 * shell grants access. Days and tag suggestions are only needed on demand.
 */
export function useTripSpace(tripId: string, loadExpenseForm = false) {
  const online = useOnlineStatus();
  const tBudget = useTranslations('budget');

  const { toast } = useToast();

  // 新增支出可帶預填（如清單購物項的品名）；dialog.data 存這份 prefill。
  const addExpenseDialog = useDialog<AddExpensePrefill>();
  const budgetDialog = useDialog();

  const shellQuery = useTripShell(tripId);
  const { data: shell } = shellQuery;
  const isMember = shell?.role != null && (!online || !shellQuery.isError);
  const shouldLoadForm = (loadExpenseForm || addExpenseDialog.open) && isMember;
  const userQuery = useCurrentUser(isMember);
  const { data: currentUser = null } = userQuery;
  const membersQuery = useMembers(tripId, isMember);
  const { data: members = [] } = membersQuery;
  const itineraryQuery = useItinerary(tripId, shouldLoadForm);
  const tagsQuery = useExpenseTags(tripId, shouldLoadForm);

  const { data: itineraryDays = [] } = itineraryQuery;
  const { data: existingTags = [] } = tagsQuery;
  const formQuery = combineReadStates(
    isMember ? [shellQuery, userQuery, membersQuery] : [shellQuery]
  );
  const formReady =
    isMember &&
    formQuery.data !== undefined &&
    (!online || !formQuery.isError) &&
    currentUser !== null &&
    members.some((member) => member.id === currentUser.id);

  // A basic split doesn't need tags or the full itinerary. Never infer that a
  // linked activity disappeared just because those reads are still pending.
  const needsDays = itineraryQuery.data === undefined || (online && !!itineraryQuery.isError);
  const needsTags = tagsQuery.data === undefined || (online && !!tagsQuery.isError);
  const optionsPreparation =
    shouldLoadForm && (needsDays || needsTags)
      ? {
          ...combineReadStates([
            ...(needsDays ? [itineraryQuery] : []),
            ...(needsTags ? [tagsQuery] : []),
          ]),
          needsDays,
        }
      : undefined;

  const expenseMutations = useExpenseMutations(tripId);
  const tripMutations = useTripMutations(tripId);

  // 常駐摘要條：登入者的分攤支出（＋已設定時的個人預算進度）。
  const budgetProgress = {
    total: shell?.budget?.total ?? null,
    totalSpent: shell?.total_spent ?? 0,
  };

  // The form decides whether to close or continue after the journal acknowledges this entry.
  const handleAddExpense = async (data: ExpenseFormData) => {
    return expenseMutations.create.enqueue({
      tripId,
      contractVersion: 2,
      input: {
        base_currency: shell!.ledger!.baseCurrency,
        payer_id: data.payer_id,
        original_amount: parseFloat(data.original_amount),
        currency: data.currency,
        exchange_rate: parseFloat(data.exchange_rate),
        description: data.description,
        category: data.category,
        date: data.date,
        splits: data.splits,
        attachments: data.attachments,
        ...(data.itinerary_activity ? { itinerary_activity: data.itinerary_activity } : {}),
        itinerary_day_ids: data.itinerary_day_ids,
        tags: data.tags,
      },
    });
  };

  const handleSetBudget = async (input: SetBudgetInput) => {
    await tripMutations.setBudget.mutateAsync(input);
    budgetDialog.closeDialog();
    toast({
      title: tBudget('success'),
    });
  };

  return {
    formQuery,
    formReady,
    optionsPreparation,
    shellQuery,
    trip: shell,
    shell,
    isLoading: needsInitialPlaceholder(shellQuery, online),
    members,
    currentUser,
    isMember,
    isAdmin: shell?.role === 'admin',
    itineraryDays,
    existingTags,
    budgetProgress,
    addExpenseDialog,
    budgetDialog,
    handleAddExpense,
    handleSetBudget,
  };
}
