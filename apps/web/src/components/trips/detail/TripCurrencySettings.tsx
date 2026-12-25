'use client';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useId, useEffect, useState } from 'react';
import { Coins, Loader2, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { TripCurrencySettings } from '@/types';
import type { SetCurrencySettingsInput } from '@/lib/validation';
import { getCurrencyLabel } from '@/constants/currencies';
import { useExchangeRates } from '@/hooks/queries';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import CurrencyCombobox from './CurrencyCombobox';

interface TripCurrencySettingsCardProps {
  settings: TripCurrencySettings | null;
  revision?: string;
  /** 只有 admin 能改（與預算、旅程資訊一致）；非 admin 唯讀展示。 */
  canEdit: boolean;
  onSave: (input: SetCurrencySettingsInput) => Promise<void>;
}

type Row = { code: string; rate: string };

/**
 * 旅程幣別設定卡（設定頁）：以可搜尋下拉加入這趟旅程會用到的幣別（全 ISO 4217），
 * 每個外幣可鎖定自訂匯率（如換現金的實際匯率；留空 = 用即時匯率），並指定新增支出的
 * 預設幣別。只影響之後的預填與顯示，既有支出保留當時匯率（不追溯）。
 */
export default function TripCurrencySettingsCard({
  settings,
  revision,
  canEdit,
  onSave,
}: TripCurrencySettingsCardProps) {
  const baseCurrency = useLedgerCurrency();
  const fieldId = useId();
  const t = useTranslations('trip');
  const tLedger = useTranslations('ledger');
  const locale = useLocale();
  const ratesQuery = useExchangeRates(baseCurrency);
  const { data: liveRates = { [baseCurrency]: 1 } } = ratesQuery;

  const [dirty, setDirty] = useState(false);
  const [capturedRevision, setCapturedRevision] = useState(revision);
  const [rows, setRows] = useState<Row[]>([]);
  const [defaultCurrency, setDefaultCurrency] = useState(baseCurrency);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  // trip 載入 / 儲存成功後同步表單（settings 是 server 狀態的鏡像）
  useEffect(() => {
    if (dirty) return;
    const next: Row[] = (settings?.currencies ?? []).map((c) => ({
      code: c.code,
      rate: c.rate != null ? String(c.rate) : '',
    }));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 以 server 端設定同步表單，為刻意的同步
    setRows(next);
    setCapturedRevision(revision);
    setDefaultCurrency(settings?.default_currency ?? baseCurrency);
  }, [settings, baseCurrency, revision, dirty]);

  const codes = rows.map((r) => r.code);
  // 預設幣別可選：旅程基準幣 + 已加入的幣別（去重）
  const defaultOptions = Array.from(new Set([baseCurrency, ...codes]));

  const addCurrency = (code: string) => {
    setDirty(true);
    setRows((prev) => (prev.some((r) => r.code === code) ? prev : [...prev, { code, rate: '' }]));
  };

  const removeCurrency = (code: string) => {
    setDirty(true);
    setRows((prev) => prev.filter((r) => r.code !== code));
    setDefaultCurrency((prev) => (prev === code ? baseCurrency : prev));
  };

  const setRate = (code: string, rate: string) => {
    setDirty(true);
    setRows((prev) => prev.map((r) => (r.code === code ? { ...r, rate } : r)));
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError('');
    try {
      const currencies = rows.map((r) => {
        const n = parseFloat(r.rate);
        return {
          code: r.code,
          rate: r.code !== baseCurrency && Number.isFinite(n) && n > 0 ? n : null,
        };
      });
      await onSave({
        base_currency: baseCurrency,
        expected_revision: capturedRevision,
        default_currency: defaultCurrency === baseCurrency ? null : defaultCurrency,
        currencies,
      });
      setDirty(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <QueryStatus query={ratesQuery} />
      <CardHeader className="px-4 pb-2 sm:px-6">
        <CardTitle className="text-base font-bold flex items-center gap-2">
          <Coins className="h-4 w-4" />
          {t('currencySettings.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-4 sm:px-6">
        <p className="text-sm text-muted-foreground">{t('currencySettings.description')}</p>

        {canEdit && <CurrencyCombobox excluded={codes} onSelect={addCurrency} />}

        <div className="space-y-2">
          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed py-6 text-center text-sm text-muted-foreground">
              {t('currencySettings.empty')}
            </p>
          ) : (
            rows.map((row) => {
              const isBase = row.code === baseCurrency;
              const live = liveRates[row.code];
              return (
                <div
                  key={row.code}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto]"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{row.code}</div>
                    <div className="text-xs text-muted-foreground">
                      {getCurrencyLabel(row.code, locale)}
                    </div>
                  </div>
                  {isBase ? (
                    <span className="col-span-full text-xs text-muted-foreground sm:col-auto">
                      {t('currencySettings.baseCurrency')}
                    </span>
                  ) : (
                    <div className="col-span-full min-w-0 sm:col-auto">
                      <Input
                        aria-label={`${row.code} · ${t('currencySettings.customRate')}`}
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        value={row.rate}
                        onChange={(e) => setRate(row.code, e.target.value)}
                        disabled={!canEdit}
                        placeholder={
                          live != null
                            ? t('currencySettings.ratePlaceholder', { rate: live.toFixed(4) })
                            : '—'
                        }
                        className="h-9 w-full"
                      />
                      {ratesQuery.rateDates?.[row.code] && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('currencySettings.referenceRateDate', {
                            date: ratesQuery.rateDates[row.code],
                          })}
                        </p>
                      )}
                    </div>
                  )}
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="col-start-2 row-start-1 size-11 text-muted-foreground sm:col-start-3"
                      onClick={() => removeCurrency(row.code)}
                      aria-label={`${t('currencySettings.remove')} · ${row.code}`}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2">
          <Label
            id={`${fieldId}-currencySettings-defaultCurrencyLabel-label`}
            htmlFor={`${fieldId}-currencySettings-defaultCurrencyLabel`}
          >
            {t('currencySettings.defaultCurrencyLabel')}
          </Label>
          <Select
            value={defaultCurrency}
            onValueChange={(v) => {
              setDirty(true);
              setDefaultCurrency(v);
            }}
            disabled={!canEdit}
          >
            <SelectTrigger
              id={`${fieldId}-currencySettings-defaultCurrencyLabel`}
              aria-labelledby={`${fieldId}-currencySettings-defaultCurrencyLabel-label`}
              className="h-auto w-full max-w-full whitespace-normal text-left sm:w-72 [&>span]:line-clamp-none [&>span]:min-w-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {defaultOptions.map((code) => (
                <SelectItem key={code} value={code}>
                  {code} · {getCurrencyLabel(code, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <p className="text-xs text-muted-foreground">{t('currencySettings.hint')}</p>

        {dirty && (
          <Button
            type="button"
            variant="outline"
            className="h-auto max-w-full whitespace-normal"
            onClick={() => {
              setDirty(false);
              setError('');
            }}
          >
            {tLedger('reload')}
          </Button>
        )}
        {error && <p className="text-sm text-destructive">{ledgerErrorMessage(error, tLedger)}</p>}

        {canEdit && (
          <Button
            onClick={handleSave}
            disabled={isSaving}
            className="h-auto w-full gap-2 whitespace-normal sm:w-auto"
          >
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('currencySettings.save')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
