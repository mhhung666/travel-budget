'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import LocationAutocomplete, { LocationOption } from '@/components/location/LocationAutocomplete';
import { Trip } from '@/types';

import { ResponsiveFormSheet } from '@/components/common/ResponsiveFormSheet';
import { TripNameField } from '@/components/trips/TripNameField';
import { Button } from '@/components/ui/button';
import { readTripDates, TripDateFields } from '@/components/trips/TripDateFields';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { dayDiff } from '@/lib/itineraryDayTarget';

export interface EditTripFormData {
  name: string;
  description: string;
  start_date: string;
  end_date: string;
  destination_location: LocationOption | null;
}

interface EditTripDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: EditTripFormData) => Promise<void>;
  trip: Trip | null;
}

export default function EditTripDialog({ open, onClose, onSubmit, trip }: EditTripDialogProps) {
  const tTrip = useTranslations('trip');
  const tCommon = useTranslations('common');
  const tTrips = useTranslations('trips');

  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    description: '',
    start_date: '',
    end_date: '',
  });
  const [destinationLocation, setDestinationLocation] = useState<LocationOption | null>(null);

  /**
   * 出發日的變動量（天）；'cleared'＝原本有出發日但被清空（行程日將只剩 Day N）。
   * null＝沒有影響行程日期的變動。
   */
  const dates = readTripDates(form);
  const originalStart = trip?.start_date
    ? new Date(trip.start_date).toISOString().slice(0, 10)
    : null;
  const startDateShift: number | 'cleared' | null = !originalStart
    ? null
    : !form.start_date.trim()
      ? 'cleared'
      : dates.start.iso && dates.start.iso !== originalStart
        ? dayDiff(originalStart, dates.start.iso)
        : null;

  useEffect(() => {
    if (open && trip) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 開啟對話框時用 trip 帶入表單，為刻意的同步
      setForm({
        name: trip.name,
        description: trip.description || '',
        start_date: trip.start_date ? new Date(trip.start_date).toISOString().split('T')[0] : '',
        end_date: trip.end_date ? new Date(trip.end_date).toISOString().split('T')[0] : '',
      });
      const toOption = (loc: Trip['destination_location']): LocationOption | null =>
        loc
          ? {
              name: loc.name,
              names: loc.names,
              display_name: loc.display_name,
              lat: loc.lat,
              lon: loc.lon,
              country: loc.country,
              country_code: loc.country_code,
              ...(loc.picker ? { picker: loc.picker } : {}),
            }
          : null;
      setDestinationLocation(toOption(trip.destination_location));
      setError('');
    }
  }, [open, trip]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!trip || isSaving || dates.errorId) return;
    if (!form.name.trim()) {
      e.currentTarget.reportValidity();
      return;
    }
    setIsSaving(true);
    setError('');

    try {
      await onSubmit({
        ...form,
        start_date: dates.start.iso,
        end_date: dates.end.iso,
        name: form.name.trim(),
        destination_location: destinationLocation,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={(val) => {
        if (!val && !isSaving) onClose();
      }}
      title={tTrip('editTrip')}
      desktopClassName="sm:max-w-[500px]"
      footer={
        <>
          <Button
            className="max-md:hidden"
            type="button"
            variant="outline"
            disabled={isSaving}
            onClick={onClose}
          >
            {tCommon('cancel')}
          </Button>
          <Button
            className="max-md:h-12 max-md:w-full max-md:text-base"
            form="edit-trip-form"
            type="submit"
            aria-describedby={dates.errorId}
            disabled={isSaving || !!dates.errorId}
          >
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {tTrip('saveEdit')}
          </Button>
        </>
      }
    >
      <form id="edit-trip-form" onSubmit={handleSubmit}>
        <fieldset disabled={isSaving} className="min-w-0 space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <TripNameField value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <div className="space-y-2">
            <Label htmlFor="description">{tTrips('create.description')}</Label>
            <Textarea
              id="description"
              maxLength={2000}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={3}
            />
          </div>

          <LocationAutocomplete
            disabled={isSaving}
            value={destinationLocation}
            onChange={setDestinationLocation}
            label={tTrips('create.destination')}
            placeholder={tTrips('create.destinationPlaceholder')}
            helperText={tTrips('create.destinationHelp')}
          />

          <TripDateFields
            dates={dates}
            onChange={(key, value) => {
              setForm((current) => ({ ...current, [key]: value }));
            }}
          />

          {/* 行程日的日期＝出發日 + (Day N - 1)，改出發日會整段平移，先預覽位移天數。 */}
          {startDateShift !== null && (
            <p className="text-xs text-warning" role="status">
              {startDateShift === 'cleared'
                ? tTrip('startDateCleared')
                : tTrip(startDateShift > 0 ? 'startDateShiftLater' : 'startDateShiftEarlier', {
                    days: Math.abs(startDateShift),
                  })}
            </p>
          )}
        </fieldset>
      </form>
    </ResponsiveFormSheet>
  );
}
