import { useLocalSearchParams } from 'expo-router';
import { ItineraryScreen } from '@/features/itinerary/ItineraryScreen';
export default function ItineraryRoute() {
  const { id, activityId } = useLocalSearchParams<{ id: string; activityId?: string }>();
  return <ItineraryScreen key={id + (activityId ?? '')} tripId={id} activityId={activityId} />;
}
