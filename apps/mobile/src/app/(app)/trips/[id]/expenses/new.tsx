import { useLocalSearchParams } from 'expo-router';
import { NewExpenseScreen } from '@/features/expenses/NewExpenseScreen';
export default function NewExpenseRoute() {
  const { id, selection, activityId, dayId } = useLocalSearchParams<{
    id: string;
    selection?: string;
    activityId?: string;
    dayId?: string;
  }>();
  return (
    <NewExpenseScreen
      tripId={id}
      selection={selection}
      source={dayId || activityId ? { dayId, activityId } : undefined}
    />
  );
}
