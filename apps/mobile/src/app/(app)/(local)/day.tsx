import { useLocalSearchParams } from 'expo-router';
import { idSchema } from '@travel-budget/contracts';
import { DayScreen } from '@/features/reminders/DayScreen';

export default function DayRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const parsed = idSchema.safeParse(id);
  return <DayScreen key={parsed.data} tripId={parsed.data} />;
}
