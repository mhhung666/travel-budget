'use client';

import { Trash2, AlertTriangle, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

interface TripDangerZoneProps {
  onDelete: () => void;
  onRegenerate: () => void;
  isRegenerating: boolean;
}

export default function TripDangerZone({
  onDelete,
  onRegenerate,
  isRegenerating,
}: TripDangerZoneProps) {
  const tTrip = useTranslations('trip');

  return (
    <details className="rounded-xl border border-destructive/30 bg-destructive/5 text-sm">
      <summary className="min-h-12 cursor-pointer px-4 py-3 font-semibold text-destructive-text">
        <AlertTriangle aria-hidden className="mx-2 inline size-4" />
        {tTrip('dangerZone')}
      </summary>
      <div className="space-y-4 px-4 pb-4">
        <div>
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-11 w-full gap-2 whitespace-normal"
            onClick={onRegenerate}
            disabled={isRegenerating}
          >
            <RefreshCw aria-hidden className={isRegenerating ? 'animate-spin' : undefined} />
            {tTrip('regenerateShare')}
          </Button>
          <p className="mt-2 text-muted-foreground">{tTrip('regenerateShareConfirmDesc')}</p>
        </div>
        <div>
          <Button
            type="button"
            variant="destructive"
            className="h-auto min-h-11 w-full gap-2 whitespace-normal"
            onClick={onDelete}
          >
            <Trash2 aria-hidden className="size-4" />
            {tTrip('deleteTrip')}
          </Button>
          <p className="mt-2 text-muted-foreground">{tTrip('deleteWarning')}</p>
        </div>
      </div>
    </details>
  );
}
