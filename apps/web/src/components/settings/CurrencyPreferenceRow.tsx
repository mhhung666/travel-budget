'use client';

import { checkTabAccount } from '@/lib/sessionChange';
import { useExpectedAccount } from '@/components/providers/PrivateScope';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Coins, ChevronDown, Loader2 } from 'lucide-react';
import {
  getLedgerCapabilities,
  saveCurrencyPreference,
  type AuthUserWithCreatedAt,
} from '@/actions';
import { CurrencyPicker } from '@/components/trips/CurrencyPicker';
import { Button } from '@/components/ui/button';
import { getCurrencyLabel } from '@/constants/currencies';
import { tripKeys, useCurrentUser } from '@/hooks/queries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useMediaQuery } from '@/hooks/useMediaQuery';

export function CurrencyPreferenceRow() {
  const locale = useLocale();
  const t = useTranslations('reportCurrency');
  const expectedAccount = useExpectedAccount();
  const userQuery = useCurrentUser();
  const user = userQuery.data;
  const client = useQueryClient();
  const online = useOnlineStatus();
  const desktop = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'uncertain'>('idle');
  const saving = useRef(false);
  useEffect(() => {
    if (state !== 'saved') return;
    const timer = setTimeout(() => setState('idle'), 3500);
    return () => clearTimeout(timer);
  }, [state]);
  const choices = useQuery({
    queryKey: ['ledgerCapabilities'],
    enabled: !!user && online,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const result = await getLedgerCapabilities();
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
  });
  const current = user?.preferred_currency ?? 'TWD';
  const codes = choices.data?.supportedBaseCurrencies ?? [];
  const label = getCurrencyLabel(current, locale);
  const busy = state === 'saving';
  const refresh = async () => {
    const response = await userQuery.refetch();
    if (response.isSuccess && response.data?.id === user?.id) setState('idle');
  };
  const save = async (preferredCurrency: string) => {
    if (
      !user ||
      !online ||
      !navigator.onLine ||
      saving.current ||
      state === 'uncertain' ||
      current === preferredCurrency
    )
      return;
    saving.current = true;
    setState('saving');
    try {
      const result = await saveCurrencyPreference({ preferredCurrency }, expectedAccount).then(
        checkTabAccount
      );
      if (client.getQueryData<AuthUserWithCreatedAt | null>(tripKeys.currentUser)?.id !== user.id)
        return;
      if (!result.success) {
        setState('uncertain');
        return;
      }
      await client.cancelQueries({ queryKey: tripKeys.currentUser, exact: true });
      client.setQueryData<AuthUserWithCreatedAt | null>(tripKeys.currentUser, (old) =>
        old?.id === user.id ? { ...old, preferred_currency: result.data.preferredCurrency } : old
      );
      setState('saved');
    } catch {
      // A dropped response is not evidence that the server did not save this setting.
      setState('uncertain');
    } finally {
      saving.current = false;
    }
  };
  return (
    <div id="display-currency" className="scroll-mt-24">
      <CurrencyPicker
        open={open && online}
        onOpenChange={setOpen}
        codes={codes}
        value={current}
        title={t('title')}
        onSelect={(code) => void save(code)}
        layout={desktop ? 'popover' : 'sheet'}
        autoFocusSearch={desktop}
        enterSelection={desktop ? 'active' : 'navigated'}
        trigger={
          <button
            type="button"
            disabled={!user || busy || !online || !codes.length || state === 'uncertain'}
            className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[8px] gap-y-1 rounded-lg px-[12px] py-3 text-left text-sm [overflow-wrap:anywhere] hover:bg-muted disabled:opacity-70"
          >
            <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 font-medium">
              <span className="flex min-w-0 items-center gap-[8px]">
                <Coins className="size-[16px] shrink-0 text-primary" aria-hidden />
                <span>{t('title')}</span>
              </span>
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
                {user ? current : '…'}
                {user && label !== current && (
                  <span className="text-xs text-muted-foreground">{label}</span>
                )}
              </span>
            </span>
            {busy ? (
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            ) : (
              <ChevronDown className="size-[16px] text-muted-foreground" aria-hidden />
            )}
            <span className="col-span-full text-xs text-muted-foreground">{t('settingHint')}</span>
          </button>
        }
      />
      <div role="status" className="text-sm text-muted-foreground">
        {!online ? (
          <p className="px-3 pb-2">{t('offline')}</p>
        ) : state === 'uncertain' || choices.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2">
            {state === 'uncertain' ? t('uncertain') : t('loadFailed')}
            <Button
              variant="outline"
              size="sm"
              disabled={userQuery.isFetching || choices.isFetching}
              onClick={() => (state === 'uncertain' ? void refresh() : void choices.refetch())}
            >
              {t('refresh')}
            </Button>
          </div>
        ) : (
          state === 'saved' && (
            <p className="px-3 pb-2 text-primary">{t('saved', { currency: current })}</p>
          )
        )}
      </div>
    </div>
  );
}
