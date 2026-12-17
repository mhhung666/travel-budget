import { useLocalSearchParams } from 'expo-router';
import { ExpenseDetailScreen } from '@/features/expenses/ExpenseDetailScreen';
export default function ExpenseRoute() {
  const { id, expenseId, from } = useLocalSearchParams<{
    id: string;
    expenseId: string;
    from?: string;
  }>();
  return <ExpenseDetailScreen tripId={id} expenseId={expenseId} fromStats={from === 'stats'} />;
}
