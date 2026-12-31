import { ROUTES } from '@/constants/routes';

// The summary, progress track, loading preview and loaded content share both
// edges. Keep the expense list's smaller gutters at high text zoom.
const column = 'container mx-auto px-4 sm:px-6';
export const tripColumns = {
  itinerary: `${column} max-w-4xl`,
  checklists: `${column} max-w-3xl`,
  expenses: 'container mx-auto max-w-3xl px-[min(1rem,5vw)] sm:px-6',
  stats: `${column} max-w-6xl`,
  album: `${column} max-w-5xl`,
  settlement: `${column} max-w-6xl`,
  notes: `${column} max-w-3xl`,
  activity: `${column} max-w-2xl`,
  settings: `${column} max-w-4xl`,
};

export function tripPaneForPath(id: string, path: string): keyof typeof tripColumns | undefined {
  switch (path) {
    case ROUTES.TRIP_DETAIL(id):
      return 'itinerary';
    case ROUTES.TRIP_CHECKLISTS(id):
      return 'checklists';
    case ROUTES.TRIP_EXPENSES(id):
      return 'expenses';
    case ROUTES.TRIP_STATS(id):
      return 'stats';
    case ROUTES.TRIP_ALBUM(id):
      return 'album';
    case ROUTES.TRIP_SETTLEMENT(id):
      return 'settlement';
    case ROUTES.TRIP_NOTES(id):
      return 'notes';
    case ROUTES.TRIP_ACTIVITY(id):
      return 'activity';
    case ROUTES.TRIP_SETTINGS(id):
      return 'settings';
  }
}
