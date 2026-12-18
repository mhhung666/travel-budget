import { useLocalSearchParams } from 'expo-router';
import { TicketsScreen } from '@/features/itinerary/TicketsScreen';
export default function TicketsRoute() {
  const { id, activityId } = useLocalSearchParams<{ id: string; activityId?: string }>();
  return <TicketsScreen key={id + (activityId ?? '')} tripId={id} initial={activityId} />;
}
