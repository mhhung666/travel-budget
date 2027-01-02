'use client';

import { useId, useState } from 'react';
import { parseTravelTime, TRAVEL_MODES, type TravelTime } from '@travel-budget/contracts';
import { TicketFieldsEditor } from '@/components/trips/TicketFields';
import ActivityTimeFields from './ActivityTimeFields';
import { Plus, Trash2, ArrowDownUp, ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ActivityType } from '@/types';
import { sortActivities } from '@/lib/itineraryActivities';
import LocationAutocomplete from '@/components/location/LocationAutocomplete';
import { isLegType } from '@/lib/places/transport';
import { draftTransportProblem, makeEmptyActivity, type ActivityDraft } from '@/lib/activityDraft';
export {
  makeEmptyActivity,
  dayActivitiesToDrafts,
  draftsToPayload,
  type ActivityDraft,
} from '@/lib/activityDraft';
import { TicketUploader } from '@/components/trips/detail/ReceiptAttachments';
import { ACTIVITY_TYPE_ORDER, ACTIVITY_TYPE_ICON } from './activityMeta';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * 單一活動的編輯卡（時間 / 標題 / 類型 / 地點 / 確認碼 / 備註 / 票券）。抽出共用，
 * 供 ActivityListEditor（整天多列）與 ActivityFormDialog（手機友善的單一新增）共用。
 * 給 onRemove 時右上角顯示刪除鈕（清單情境）；不給則隱藏（單一新增情境）。
 */
export function ActivityCard({
  tripId,
  activity,
  onChange,
  onRemove,
  date,
  dayNumber,
  endDate,
  onTimeIssueChange,
  timeRevision,
  onUploadingChange,
  compact = false,
  keepOptionsOpen = false,
}: {
  compact?: boolean;
  keepOptionsOpen?: boolean;
  onUploadingChange?: (busy: boolean) => void;
  timeRevision?: number;
  date?: string | null;
  dayNumber?: number;
  endDate?: string | null;
  onTimeIssueChange?: (issueId: string | undefined) => void;
  tripId: string;
  activity: ActivityDraft;
  onChange: (fields: Partial<ActivityDraft>) => void;
  onRemove?: () => void;
}) {
  const t = useTranslations('itinerary.activities');
  const id = useId();
  const travel = useTranslations('travelTime');
  const leg = isLegType(activity.type);
  const routeProblem = draftTransportProblem(activity);
  const minutes = activity.travelMinutes ?? '';
  const mode = activity.travelMode ?? 'other';
  const duration = parseTravelTime(minutes, mode);
  const [expanded, setExpanded] = useState(false);
  const showOptions = !compact || expanded;
  const LegacyTransportIcon = ACTIVITY_TYPE_ICON.transport;

  return (
    <div className="space-y-4">
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto flex size-11 shrink-0 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
          onClick={onRemove}
          title={t('remove')}
          aria-label={t('remove')}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      )}

      <div className="min-w-0 space-y-1">
        <Label htmlFor={id + '-title'}>{t('activityTitle')}</Label>
        <Input
          id={id + '-title'}
          required
          placeholder={t('titlePlaceholder')}
          value={activity.title}
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </div>
      <ActivityTimeFields
        key={timeRevision}
        compact={!showOptions}
        value={activity}
        onChange={onChange}
        date={date}
        dayNumber={dayNumber}
        endDate={endDate}
        onTimeIssueChange={onTimeIssueChange}
      />
      <div className="space-y-2">
        {leg && (
          <>
            <p className="text-sm text-muted-foreground">{t('routeInputHint')}</p>
            <LocationAutocomplete
              value={activity.fromLocation ?? null}
              onChange={(fromLocation) => onChange({ fromLocation, locationName: '' })}
              label={t('routeFrom')}
              placeholder={t('routePick')}
            />
          </>
        )}
        <LocationAutocomplete
          value={activity.location}
          onChange={(location) =>
            onChange({
              location,
              locationName: '',
              ...(leg && { fromLocation: activity.fromLocation ?? null }),
            })
          }
          label={t(leg ? 'routeTo' : 'locationLabel')}
          placeholder={t(leg ? 'routePick' : 'locationPlaceholder')}
        />
        {routeProblem && (
          <p role="alert" className="text-sm text-destructive-text">
            {t(
              routeProblem === 'multiple'
                ? 'routeMultiple'
                : routeProblem === 'offset'
                  ? 'routeOffset'
                  : 'routePair'
            )}
          </p>
        )}
        {leg && !activity.location && !activity.fromLocation && (
          <div className="space-y-1">
            <Label htmlFor={id + '-route'}>{t('routeFallback')}</Label>
            <Input
              id={id + '-route'}
              maxLength={300}
              value={activity.locationName}
              placeholder={activity.type === 'flight' ? 'TPE → NGO' : t('routeRailExample')}
              onChange={(e) => onChange({ locationName: e.target.value })}
            />
          </div>
        )}
      </div>

      {compact && (
        <Button
          type="button"
          variant="outline"
          aria-expanded={expanded}
          aria-controls={id + '-options'}
          aria-describedby={id + '-options-hint'}
          disabled={keepOptionsOpen || duration === undefined}
          onClick={() => setExpanded(!expanded)}
          className="h-auto min-h-11 w-full justify-between whitespace-normal text-left"
        >
          {t('moreOptions')}
          <ChevronDown aria-hidden className={expanded ? 'size-4 rotate-180' : 'size-4'} />
        </Button>
      )}
      {compact && (
        <p
          id={id + '-options-hint'}
          className={expanded ? 'sr-only' : 'text-sm text-muted-foreground'}
        >
          {t('moreOptionsHint')}
        </p>
      )}
      <div id={id + '-options'} hidden={!showOptions} className="space-y-4">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={id + '-type'}>{t('typeLabel')}</Label>
          <Select
            value={activity.type}
            onValueChange={(v) =>
              onChange({
                type: v as ActivityType,
                ...(!isLegType(v) && activity.fromLocation && { fromLocation: null }),
              })
            }
          >
            <SelectTrigger id={id + '-type'}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {activity.type === 'transport' && (
                <SelectItem value="transport">
                  <span className="flex items-center gap-2">
                    <LegacyTransportIcon className="h-3.5 w-3.5" />
                    {t('types.transport')}
                  </span>
                </SelectItem>
              )}
              {ACTIVITY_TYPE_ORDER.map((type) => {
                const Icon = ACTIVITY_TYPE_ICON[type];
                return (
                  <SelectItem key={type} value={type}>
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5" />
                      {t(`types.${type}`)}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <details className="rounded-xl border bg-background px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
            {travel('heading')}
            {duration
              ? ' · ' +
                travel(duration.mode) +
                ' ' +
                travel('minutes', { minutes: duration.minutes })
              : ''}
          </summary>
          <div className="grid gap-2 pb-3 sm:grid-cols-2">
            <label className="min-w-0 space-y-1 text-sm">
              {travel('duration')}
              <Input
                inputMode="numeric"
                type="text"
                maxLength={4}
                aria-invalid={duration === undefined}
                value={minutes}
                onChange={(event) => onChange({ travelMinutes: event.target.value })}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {travel('mode')}
              <select
                value={mode}
                className="min-h-11 max-w-full rounded-md border bg-background px-2"
                onChange={(event) =>
                  onChange({ travelMode: event.target.value as TravelTime['mode'] })
                }
              >
                {TRAVEL_MODES.map((option) => (
                  <option key={option} value={option}>
                    {travel(option)}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">{travel('help')}</p>
          </div>
        </details>
        {duration === undefined && (
          <p role="alert" className="text-sm text-destructive-text">
            {travel('invalid')}
          </p>
        )}
        <div className="grid min-w-0 gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + '-code'}>{t('confirmationCode')}</Label>
            <Input
              id={id + '-code'}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('confirmationCodePlaceholder')}
              value={activity.confirmationCode}
              onChange={(e) => onChange({ confirmationCode: e.target.value })}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + '-note'}>{t('note')}</Label>
            <Input
              id={id + '-note'}
              placeholder={t('notePlaceholder')}
              value={activity.note}
              onChange={(e) => onChange({ note: e.target.value })}
            />
          </div>
        </div>

        <TicketFieldsEditor activity={activity} onChange={onChange} />
        <div className="space-y-1.5">
          <h4 className="text-sm font-medium">{t('tickets')}</h4>
          <TicketUploader
            tripId={tripId}
            value={activity.attachments}
            onUploadingChange={onUploadingChange}
            onChange={(next) => onChange({ attachments: next })}
          />
        </div>
      </div>
    </div>
  );
}

interface ActivityListEditorProps {
  /** 票券附件上傳/檢視需要 trip 識別碼。 */
  tripId: string;
  activities: ActivityDraft[];
  onChange: (next: ActivityDraft[]) => void;
}

export default function ActivityListEditor({
  tripId,
  activities,
  onChange,
}: ActivityListEditorProps) {
  const t = useTranslations('itinerary.activities');

  const patch = (key: string, fields: Partial<ActivityDraft>) =>
    onChange(activities.map((a) => (a.key === key ? { ...a, ...fields } : a)));
  const remove = (key: string) => onChange(activities.filter((a) => a.key !== key));
  const add = () => onChange([...activities, makeEmptyActivity()]);
  // 依時間手動排序（有時間者升冪、無時間殿後）。刻意不在輸入時自動排序，避免列在打字時跳動。
  const sortByTime = () => onChange(sortActivities(activities));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label>{t('heading')}</Label>
        <div className="flex gap-1.5">
          {activities.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={sortByTime}
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              {t('sortByTime')}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={add}>
            <Plus className="h-3.5 w-3.5" />
            {t('add')}
          </Button>
        </div>
      </div>

      {activities.length === 0 ? (
        <p className="rounded-md border border-dashed py-4 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <div className="space-y-3">
          {activities.map((activity) => (
            <ActivityCard
              key={activity.key}
              tripId={tripId}
              activity={activity}
              onChange={(fields) => patch(activity.key, fields)}
              onRemove={() => remove(activity.key)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
