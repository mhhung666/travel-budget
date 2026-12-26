'use client';
import { dayHeading } from '@/lib/itineraryDayTitle';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ItineraryDay } from '@/types';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TagInput } from '@/components/ui/tag-input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

interface AdvancedFieldsProps {
  itineraryDays: ItineraryDay[];
  itineraryDayIds: string[];
  onItineraryDayToggle: (dayId: string) => void;
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  existingTags: string[];
}

/** 「更多設定」欄位：關聯行程日／標籤（收據由外層組進同一折疊區）。 */
export function AdvancedFields({
  itineraryDays,
  itineraryDayIds,
  onItineraryDayToggle,
  tags,
  onTagsChange,
  existingTags,
}: AdvancedFieldsProps) {
  const tExpense = useTranslations('expense');
  const tItinerary = useTranslations('itinerary');

  return (
    <>
      {itineraryDays.length > 0 && (
        <div className="space-y-2">
          <Label>{tExpense('form.itineraryDay')}</Label>
          <div className="space-y-2 rounded-lg border bg-background p-2">
            {itineraryDays.map((day) => {
              const checked = itineraryDayIds.includes(day.id);
              return (
                <div key={day.id} className="flex items-center gap-2">
                  <Checkbox
                    className="relative size-5 before:absolute before:-inset-3"
                    id={`itinerary-day-${day.id}`}
                    checked={checked}
                    onCheckedChange={() => onItineraryDayToggle(day.id)}
                  />
                  <Label
                    htmlFor={`itinerary-day-${day.id}`}
                    className="flex min-h-11 min-w-0 grow cursor-pointer items-center font-normal [overflow-wrap:anywhere]"
                  >
                    {dayHeading(tItinerary('dayLabel', { dayNumber: day.day_number }), day.title)}
                  </Label>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {itineraryDayIds.length > 1
              ? tExpense('form.itineraryDaysAveraged', { count: itineraryDayIds.length })
              : tExpense('form.itineraryDaysHint')}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label>{tExpense('form.tags')}</Label>
        <TagInput
          value={tags}
          onChange={onTagsChange}
          suggestions={existingTags}
          placeholder={tExpense('form.tagsPlaceholder')}
        />
      </div>
    </>
  );
}

// Keep the conversion field beside the amount, including when a rate is
// missing. A partially typed manual rate must not collapse its own input.
export function ExchangeRateField({
  currency,
  exchangeRate,
  onExchangeRateChange,
  loadingRates,
  ratesError,
  rateDate,
  onRefreshRates,
}: {
  currency: string;
  exchangeRate: string;
  onExchangeRateChange: (rate: string) => void;
  loadingRates: boolean;
  ratesError: string;
  rateDate?: string;
  onRefreshRates: () => void;
}) {
  const tExpense = useTranslations('expense');
  const baseCurrency = useLedgerCurrency();
  if (currency === baseCurrency) return null;
  return (
    <div className="space-y-2">
      <Label htmlFor="expense-exchange-rate">{tExpense('form.exchangeRate')}</Label>
      <div className="flex gap-2">
        <Input
          id="expense-exchange-rate"
          type="number"
          inputMode="decimal"
          aria-describedby="expense-rate-equation"
          value={exchangeRate}
          onChange={(e) => onExchangeRateChange(e.target.value)}
          min="0"
          step="any"
        />
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={onRefreshRates}
                disabled={loadingRates}
                className="h-11 w-11 shrink-0"
                aria-label={tExpense('form.refreshRate')}
              >
                {loadingRates ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>{tExpense('form.refreshRate')}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <p
        id="expense-rate-equation"
        className="text-sm text-muted-foreground [overflow-wrap:anywhere]"
      >
        {tExpense('form.rateEquation', {
          baseCurrency,
          currency,
          rate: Number(exchangeRate) > 0 ? String(Number(exchangeRate)) : '…',
        })}
      </p>
      {rateDate && (
        <p className="text-xs text-muted-foreground">
          {tExpense('form.referenceRateDate', { date: rateDate })}
        </p>
      )}
      {ratesError && <p className="text-sm text-destructive-text">{ratesError}</p>}
    </div>
  );
}
