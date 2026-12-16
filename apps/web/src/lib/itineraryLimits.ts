/** Shared capacity for manual, note and MCP itinerary writes. */
export const MAX_ACTIVITIES_PER_DAY = 15;

export const ITINERARY_APPEND_ACTIVITY_TYPES = [
  'sightseeing',
  'food',
  'flight',
  'ground_transport',
  'accommodation',
  'shopping',
  'activity',
  'other',
] as const;

export type ItineraryAppendActivityType = (typeof ITINERARY_APPEND_ACTIVITY_TYPES)[number];

export const ITINERARY_WRITE_LIMITS = {
  days: 14,
  activitiesPerDay: MAX_ACTIVITIES_PER_DAY,
  totalActivities: 120,
  dayTitleCharacters: 200,
  dayContentCharacters: 10_000,
  activityTitleCharacters: 200,
  locationNameCharacters: 300,
  activityNoteCharacters: 5_000,
  confirmationCodeCharacters: 200,
} as const;

/** Include in the same MongoDB write that appends activities. */
export function activityCapacityFilter(added: number) {
  return {
    $expr: {
      $lte: [{ $size: { $ifNull: ['$activities', []] } }, MAX_ACTIVITIES_PER_DAY - added],
    },
  };
}
