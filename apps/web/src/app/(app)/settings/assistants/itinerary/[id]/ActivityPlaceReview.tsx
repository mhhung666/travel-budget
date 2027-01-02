import { useTranslations } from 'next-intl';
import type { PointPreview } from '@/lib/mcp/placeSearch';

export type ActivityPlaces = Record<string, PointPreview>;

export function ActivityPlaceReview({
  point,
  origin,
  previous,
}: {
  point: PointPreview | null | undefined;
  origin?: PointPreview | null;
  previous?: string;
}) {
  const t = useTranslations('assistants');
  const trip = useTranslations('itinerary');
  return (
    <div className="min-w-0 space-y-1 rounded-lg border bg-background px-3 py-2 text-sm [overflow-wrap:anywhere]">
      <p className="font-medium">{trip('activities.locationName')}</p>
      {previous && (
        <p className="text-muted-foreground">{trip('placeBefore', { place: previous })}</p>
      )}
      {(origin === undefined ? [point] : [origin, point]).map((entry, i) => (
        <div key={i} className="space-y-1">
          {origin !== undefined && (
            <p className="text-xs text-muted-foreground">
              {trip(i ? 'activities.routeTo' : 'activities.routeFrom')}
            </p>
          )}
          {entry ? (
            <>
              <p className="font-semibold">
                {[entry.city, entry.name].filter(Boolean).join(' · ')}
              </p>
              <p>{entry.address}</p>
              <a
                className="text-xs text-muted-foreground underline"
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noopener noreferrer"
              >
                © OpenStreetMap contributors
              </a>
            </>
          ) : (
            <p className="text-destructive">
              {entry === null && origin === undefined
                ? t('clearActivityPlace')
                : t('missingActivityPlace')}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
