'use client';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { QueryStatus } from '@/components/common/QueryStatus';

import { lastTripCurrency, rememberTripCurrency } from '@/lib/entryDefaults';
import { captureConfirmedWebScope } from '@/lib/confirmedWebWrites';
import { useTripCreationConfirmation } from '@/hooks/useTripCreationConfirmation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronDown, Loader2 } from 'lucide-react';
import LocationAutocomplete, { LocationOption } from '@/components/location/LocationAutocomplete';
import { addFriendsToTrip, getLedgerCapabilities } from '@/actions';
import { useCurrentUser, useFriends } from '@/hooks/queries';
import type { Trip } from '@/types';

import { ResponsiveFormSheet } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { TripNameField } from './TripNameField';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { trackProductEvent } from '@/lib/productEvents';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { COMMON_CURRENCY_CODES, getCurrencyLabel } from '@/constants/currencies';
import { CurrencyPicker, CurrencySearchPanel } from './CurrencyPicker';

interface CreateTripDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (trip: Pick<Trip, 'id'>) => void;
}

const FORM_ID = 'create-trip-form';
const CAPABILITIES_KEY = ['ledgerCapabilities'] as const;
type Capabilities = {
  supportedBaseCurrencies: string[];
  nonTwdCreationEnabled: boolean;
};
function allowedCurrencies(data: Capabilities | undefined) {
  return [...new Set(data?.supportedBaseCurrencies ?? [])].filter(
    (code) => data?.nonTwdCreationEnabled || code === 'TWD'
  );
}
function capabilityCanCreate(
  state: { data?: Capabilities; status: string; fetchStatus: string } | undefined,
  value: string
) {
  return (
    state?.status === 'success' &&
    state.fetchStatus === 'idle' &&
    allowedCurrencies(state.data).includes(value)
  );
}

export default function CreateTripDialog({ open, onClose, onSuccess }: CreateTripDialogProps) {
  const t = useTranslations('trips');
  const tLedger = useTranslations('ledger');
  const client = useQueryClient();
  const online = useOnlineStatus();
  const confirmation = useTripCreationConfirmation(open);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const handled = useRef(new Set<string>());
  const openCreatedTrip = useRef<(() => void) | null>(null);
  const [created, setCreated] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [restored, setRestored] = useState<{ id: string; isCurrent: () => boolean } | null>(null);
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const locale = useLocale();
  const tCurrency = useTranslations('currencyPicker');
  const tCreation = useTranslations('currencyPicker.creation');
  const tReport = useTranslations('reportCurrency');
  const inFlight = useRef(false);
  const currencyField = useRef<HTMLElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const wasPickerOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasPickerOpen.current && !pickerOpen && open && !isDesktop)
      currencyField.current?.focus({ preventScroll: true });
    wasPickerOpen.current = pickerOpen;
  }, [pickerOpen, open, isDesktop]);
  const [baseCurrency, setBaseCurrency] = useState('TWD');
  const capabilities = useQuery({
    queryKey: CAPABILITIES_KEY,
    enabled: open && online,
    staleTime: 0,
    queryFn: async () => {
      const r = await getLedgerCapabilities();
      if (!r.success) throw new Error(r.error);
      return r.data;
    },
  });
  const tCommon = useTranslations('common');
  const codes = useMemo(() => allowedCurrencies(capabilities.data), [capabilities.data]);
  const selectedLabel = COMMON_CURRENCY_CODES.includes(baseCurrency)
    ? tCurrency(`names.${baseCurrency}`)
    : getCurrencyLabel(baseCurrency, locale);
  const selectedText =
    selectedLabel === baseCurrency ? baseCurrency : `${baseCurrency} · ${selectedLabel}`;
  const invalidCurrency =
    !confirmation.frozen && !!capabilities.data && !codes.includes(baseCurrency);
  const readOnlyCurrency =
    !pickerOpen && codes.length === 1 && codes[0] === 'TWD' && baseCurrency === 'TWD';
  // Retain the last known candidates for inspection after a failed refresh.
  // During a refresh stale choices cannot be selected or submitted.
  const canChoose = online && capabilities.fetchStatus === 'idle' && codes.length > 0;
  const capabilityReady = online && capabilities.isSuccess && capabilities.fetchStatus === 'idle';
  const account = useCurrentUser(open && online && !confirmation.frozen);
  const suggested = account.data?.preferred_currency;
  const userId = account.data?.id;
  const [initialCurrency, setInitialCurrency] = useState<string | null>(null);
  const canSubmit =
    open &&
    !created &&
    online &&
    confirmation.ready &&
    !confirmation.frozen &&
    !pickerOpen &&
    capabilityCanCreate(capabilities, baseCurrency);
  const closePicker = () => {
    setPickerOpen(false);
  };
  const changeCurrency = (code: string) => {
    if (!inFlight.current && !confirmation.frozen && canChoose && codes.includes(code)) {
      setInitialCurrency((initial) => initial ?? 'TWD');
      setBaseCurrency(code);
    }
  };

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    start_date: '',
    end_date: '',
  });
  const [destinationLocation, setDestinationLocation] = useState<LocationOption | null>(null);
  const [selectedFriends, setSelectedFriends] = useState<Set<string>>(new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draftRetained, setDraftRetained] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 建立當下即可挑好友一起加入（ROADMAP #12 Phase 3）。好友資料共用 useFriends 快取。
  // 進階欄位展開前不先請求好友，讓第一屏只專注在唯一必填的旅行名稱。
  const friendsQuery = useFriends(open && detailsOpen);
  const { data: friendsData } = friendsQuery;
  const friends = friendsData?.friends ?? [];

  const toggleFriend = (id: string) => {
    if (inFlight.current || confirmation.frozen) return;
    setSelectedFriends((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Restore once per fresh form. Never change currency under a user who
  // started filling the form before an account/capability read finished.
  const hasDraft = !!(
    formData.name ||
    formData.description ||
    formData.start_date ||
    formData.end_date ||
    destinationLocation ||
    selectedFriends.size
  );
  if (
    open &&
    capabilityReady &&
    userId &&
    initialCurrency === null &&
    confirmation.ready &&
    !confirmation.record &&
    !draftRetained &&
    !pickerOpen &&
    !submitting &&
    !created
  ) {
    const code = hasDraft ? baseCurrency : lastTripCurrency(userId, codes);
    setInitialCurrency(code);
    setBaseCurrency(code);
  }

  const resetForm = useCallback(() => {
    setInitialCurrency(null);
    setPickerOpen(false);
    setBaseCurrency('TWD');
    setDraftRetained(false);
    setError('');
    setFormData({ name: '', description: '', start_date: '', end_date: '' });
    setDestinationLocation(null);
    setSelectedFriends(new Set());
    setDetailsOpen(false);
  }, []);
  const handleClose = () => {
    if (!isConfirmationCurrent()) {
      onClose();
      return;
    }
    if (inFlight.current) return;
    if (pickerOpen) {
      closePicker();
      return;
    }
    if (confirmation.frozen) {
      onClose();
      return;
    }
    setDraftRetained(hasDraft || baseCurrency !== (initialCurrency ?? 'TWD'));
    onClose();
  };

  const { acknowledge, current: isConfirmationCurrent } = confirmation;
  const record = confirmation.record;
  // Keep submitted values throughout the exit animation. A new opening starts
  // fresh, while a scope change always clears the previous account's draft.
  if ((open && created) || (restored && !restored.isCurrent())) {
    setCreated(false);
    setRestored(null);
    setSubmittedId(null);
    resetForm();
  }
  if (
    record?.request.operation === 'trip.create' &&
    (!restored || restored.id !== record.request.body.client_request_id || !restored.isCurrent())
  ) {
    setRestored({
      id: record.request.body.client_request_id,
      isCurrent: captureConfirmedWebScope(client),
    });
    const body = record.request.body;
    setBaseCurrency(body.base_currency);
    setFormData({
      name: body.name,
      description: body.description,
      start_date: body.start_date ?? '',
      end_date: body.end_date ?? '',
    });
    setDestinationLocation(record.request.destination ?? null);
    setDraftRetained(false);
    if (submittedId !== body.client_request_id) setSelectedFriends(new Set());
  }
  const finish = useCallback(
    async (result: unknown, uuid: string, fromSubmit: boolean) => {
      const owner = captureConfirmedWebScope(client);
      if (!mounted.current || !owner() || handled.current.has(uuid)) return;
      const id = result && typeof result === 'object' && 'id' in result ? result.id : undefined;
      if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id))
        throw new Error('LEDGER_DATA_INVALID');
      handled.current.add(uuid);
      if (fromSubmit && selectedFriends.size > 0) {
        // The trip is already committed. Optional companion delivery cannot turn it into a failure.
        try {
          const added = await addFriendsToTrip(id, { friend_ids: [...selectedFriends] });
          if (added.success) trackProductEvent('activation_step', { step: 'companion_added' });
        } catch {
          /* Existing travel remains successful; members can be added from its settings. */
        }
      }
      if (!mounted.current || !owner()) return;
      trackProductEvent('activation_step', { step: 'trip_created' });
      acknowledge();
      // Adding friends revalidates the route. Pushing in that same transition
      // can replace the list's history entry. Wait for the sheet to unmount.
      if (fromSubmit) {
        if (userId) rememberTripCurrency(userId, baseCurrency);
        openCreatedTrip.current = () => {
          if (mounted.current && owner()) onSuccess({ id });
        };
      }
      setCreated(true);
      onClose();
      // A recovered receipt can close the dialog before its focus scope mounts.
      if (!fromSubmit) onSuccess({ id });
    },
    [client, onClose, onSuccess, selectedFriends, acknowledge, userId, baseCurrency]
  );
  useEffect(() => {
    if (
      open &&
      !submitting &&
      !confirmation.recovering &&
      record?.status === 'done' &&
      isConfirmationCurrent()
    ) {
      void finish(record.result, record.request.body.client_request_id, false).catch(
        (err: unknown) => {
          if (mounted.current && isConfirmationCurrent())
            setError(err instanceof Error ? err.message : String(err));
        }
      );
    }
  }, [open, submitting, confirmation.recovering, isConfirmationCurrent, record, finish]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      e.currentTarget.reportValidity();
      return;
    }
    if (
      inFlight.current ||
      !canSubmit ||
      !navigator.onLine ||
      !capabilityCanCreate(client.getQueryState<Capabilities>(CAPABILITIES_KEY), baseCurrency)
    )
      return;
    const owner = captureConfirmedWebScope(client);
    inFlight.current = true;
    setError('');
    setSubmitting(true);
    const uuid = crypto.randomUUID();
    setSubmittedId(uuid);
    try {
      const result = await confirmation.confirm({
        operation: 'trip.create',
        body: {
          client_request_id: uuid,
          base_currency: baseCurrency,
          ...formData,
          name: formData.name.trim(),
          start_date: formData.start_date || null,
          end_date: formData.end_date || null,
        },
        destination: destinationLocation || null,
      });
      if (mounted.current && owner()) await finish(result, uuid, true);
    } catch (err: unknown) {
      if (mounted.current && owner())
        setError(err instanceof Error ? err.message : tCommon('error.unknown'));
    } finally {
      if (mounted.current && owner()) setSubmitting(false);
      inFlight.current = false;
    }
  };
  const opening = created || record?.status === 'done';
  const locked = !open || opening || submitting || confirmation.frozen;
  const nameMissing = !formData.name.trim();
  const preparing = !confirmation.ready && !confirmation.query.isError && !confirmation.frozen;
  const blockedReason =
    !isConfirmationCurrent() || locked || pickerOpen
      ? null
      : !online || !capabilityReady || !codes.length
        ? 'trip-base-status'
        : invalidCurrency
          ? 'trip-base-error'
          : confirmation.query.isError
            ? 'trip-recovery-status'
            : preparing || nameMissing
              ? 'trip-create-hint'
              : null;
  const shownError = confirmation.error || error;
  const translatedError = ledgerErrorMessage(shownError, tLedger);

  const currencyTrigger = (
    <Button
      id="trip-base"
      ref={(node) => {
        currencyField.current = node;
      }}
      type="button"
      variant="outline"
      aria-labelledby="trip-base-label trip-base-value"
      aria-describedby={`trip-base-help${invalidCurrency ? ' trip-base-error' : ''} trip-base-status`}
      aria-invalid={invalidCurrency || undefined}
      aria-haspopup="dialog"
      aria-expanded={pickerOpen}
      disabled={locked || !canChoose}
      onClick={
        !isDesktop
          ? () => {
              if (!inFlight.current && !confirmation.frozen && canChoose) setPickerOpen(true);
            }
          : undefined
      }
      className="h-auto min-h-[52px] w-full justify-between rounded-xl bg-background px-3 py-3 text-left text-base font-normal whitespace-normal"
    >
      <span id="trip-base-value" className="min-w-0 break-words">
        {selectedText}
      </span>
      <ChevronDown aria-hidden="true" className="ml-3 size-5 shrink-0" />
    </Button>
  );

  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={(val) => !val && handleClose()}
      title={t('create.title')}
      description={t('create.formDescription')}
      onOpenAutoFocus={(event) => {
        if (pickerOpen) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        const navigate = openCreatedTrip.current;
        if (pickerOpen || navigate) event.preventDefault();
        openCreatedTrip.current = null;
        navigate?.();
      }}
      subview={
        !isDesktop && pickerOpen
          ? {
              title: tCreation('title'),
              content: (
                <CurrencySearchPanel
                  codes={codes}
                  value={baseCurrency}
                  title={tCreation('title')}
                  disabled={locked || !canChoose}
                  autoFocusSearch={false}
                  enterSelection="navigated"
                  layout="sheet"
                  onCancel={closePicker}
                  onSelect={(code) => {
                    changeCurrency(code);
                    closePicker();
                  }}
                />
              ),
            }
          : undefined
      }
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={(submitting || confirmation.recovering) && isConfirmationCurrent()}
            className="max-md:hidden"
          >
            {tCommon('cancel')}
          </Button>
          {blockedReason === 'trip-create-hint' && (
            <p
              id="trip-create-hint"
              role="status"
              className="self-center text-sm text-muted-foreground max-md:mb-2 md:mr-auto md:pr-2"
            >
              {preparing ? tCommon('loading') : t('create.enterNameToCreate')}
            </p>
          )}
          <Button
            type="submit"
            form={FORM_ID}
            disabled={locked || !canSubmit || nameMissing}
            aria-describedby={blockedReason ?? undefined}
            className="h-auto min-h-12 whitespace-normal max-md:w-full max-md:text-base disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
          >
            {(submitting || opening) && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            <span aria-live="polite">
              {opening
                ? tCreation('openingCreated')
                : submitting
                  ? tCreation('creating')
                  : tCommon('create')}
            </span>
          </Button>
        </>
      }
    >
      {!isConfirmationCurrent() ? (
        <p role="alert">{tCreation('scopeLost')}</p>
      ) : (
        <>
          {open &&
            !opening &&
            !submitting &&
            !confirmation.recovering &&
            (confirmation.frozen || confirmation.query.isError) && (
              <Alert>
                <AlertDescription className="space-y-2">
                  <p id="trip-recovery-status">
                    {confirmation.frozen ? tLedger('writeUnknown') : tLedger('storageInvalid')}
                  </p>
                  {confirmation.frozen && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={submitting || confirmation.recovering || !online}
                      onClick={() => void confirmation.recover()}
                    >
                      {tLedger('recover')}
                    </Button>
                  )}
                  {confirmation.query.isError && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={submitting || confirmation.query.isFetching}
                      onClick={() => void confirmation.query.refetch()}
                    >
                      {tCommon('retry')}
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            )}
          <form id={FORM_ID} onSubmit={handleSubmit}>
            <fieldset
              disabled={locked || pickerOpen}
              inert={pickerOpen || undefined}
              className="min-w-0 space-y-4"
            >
              {draftRetained && (
                <Alert>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>{t('create.draftRetained')}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        if (!inFlight.current && !confirmation.frozen) {
                          acknowledge();
                          resetForm();
                        }
                      }}
                      disabled={locked}
                    >
                      {t('create.clearDraft')}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {shownError && (
                <Alert variant="destructive">
                  <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
                  <AlertDescription>
                    {translatedError !== shownError
                      ? translatedError
                      : record?.status === 'rejected'
                        ? tLedger('writeRejected')
                        : confirmation.frozen
                          ? tLedger('writeUnknown')
                          : tCreation('preparationFailed')}
                  </AlertDescription>
                </Alert>
              )}

              <TripNameField
                value={formData.name}
                onChange={(name) => {
                  if (!inFlight.current && !confirmation.frozen) setFormData({ ...formData, name });
                }}
              />
              <div className="space-y-2">
                <Label htmlFor="trip-base" id="trip-base-label">
                  {tLedger('baseCurrency')}
                </Label>
                {readOnlyCurrency ? (
                  <div
                    id="trip-base"
                    ref={(node) => {
                      currencyField.current = node;
                    }}
                    role="group"
                    tabIndex={0}
                    aria-labelledby="trip-base-label trip-base-value"
                    aria-describedby="trip-base-help trip-base-status"
                    className="flex min-h-[52px] items-center rounded-xl border border-input bg-background px-3 py-3 text-base"
                  >
                    <span id="trip-base-value" className="break-words">
                      {selectedText}
                    </span>
                  </div>
                ) : isDesktop ? (
                  <CurrencyPicker
                    open={pickerOpen}
                    onOpenChange={(next) => {
                      if (next) {
                        if (!inFlight.current && !confirmation.frozen && canChoose)
                          setPickerOpen(true);
                      } else closePicker();
                    }}
                    codes={codes}
                    value={baseCurrency}
                    onSelect={changeCurrency}
                    title={tCreation('title')}
                    disabled={locked || !canChoose}
                    trigger={currencyTrigger}
                    onCloseAutoFocus={(event) => {
                      event.preventDefault();
                      if (!wasPickerOpen.current)
                        currencyField.current?.focus({ preventScroll: true });
                    }}
                  />
                ) : (
                  currencyTrigger
                )}
                <p id="trip-base-help" className="text-sm text-foreground">
                  {tCreation('description')}
                </p>
                {suggested &&
                  suggested !== 'TWD' &&
                  suggested !== baseCurrency &&
                  !account.isError &&
                  capabilityReady &&
                  codes.includes(suggested) &&
                  confirmation.ready &&
                  !locked && (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 h-auto max-w-full whitespace-normal"
                      onClick={() => {
                        if (
                          !capabilityCanCreate(
                            client.getQueryState<Capabilities>(CAPABILITIES_KEY),
                            suggested
                          )
                        )
                          return;
                        changeCurrency(suggested);
                        currencyField.current?.focus({ preventScroll: true });
                      }}
                    >
                      {tReport('useForTrip', { currency: suggested })}
                    </Button>
                  )}
                <div
                  id="trip-base-status"
                  role="status"
                  className="space-y-1 text-sm text-muted-foreground"
                >
                  {!online ? (
                    <p>{tCreation('offline')}</p>
                  ) : capabilities.isError || (capabilityReady && codes.length === 0) ? (
                    <p>{tCreation('unavailable')}</p>
                  ) : !capabilityReady ? (
                    <p>{tCreation('loading')}</p>
                  ) : readOnlyCurrency ? (
                    <p>{tCreation('onlyTwd', { currency: selectedText })}</p>
                  ) : null}
                  {(capabilities.isError || (capabilityReady && codes.length === 0)) && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-12 px-0 text-sm"
                      disabled={!online || submitting || capabilities.isFetching}
                      onClick={() => void capabilities.refetch()}
                    >
                      {tCommon('retry')}
                    </Button>
                  )}
                </div>
                {invalidCurrency && (
                  <p id="trip-base-error" role="alert" className="text-sm text-destructive">
                    {tCreation('notAllowed', { currency: baseCurrency })}
                  </p>
                )}
              </div>
              {/* 旅遊時間區間 */}
              <div className="paired-fields">
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="start_date">{t('create.startDate')}</Label>
                  <Input
                    id="start_date"
                    type="date"
                    value={formData.start_date}
                    onChange={(e) => {
                      if (!inFlight.current)
                        setFormData({ ...formData, start_date: e.target.value });
                    }}
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="end_date">{t('create.endDate')}</Label>
                  <Input
                    id="end_date"
                    type="date"
                    value={formData.end_date}
                    onChange={(e) => {
                      if (!inFlight.current && !confirmation.frozen)
                        setFormData({ ...formData, end_date: e.target.value });
                    }}
                    min={formData.start_date}
                  />
                </div>
              </div>

              <LocationAutocomplete
                value={destinationLocation}
                onChange={(value) => {
                  if (!inFlight.current && !confirmation.frozen) setDestinationLocation(value);
                }}
                disabled={locked || pickerOpen}
                label={t('create.destination')}
                placeholder={t('create.destinationPlaceholder')}
                helperText={t('create.destinationHelp')}
              />

              <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto min-h-12 w-full justify-between px-2 whitespace-normal text-muted-foreground"
                  >
                    <span>{t('create.moreDetails')}</span>
                    <ChevronDown
                      className={cn('h-4 w-4 transition-transform', detailsOpen && 'rotate-180')}
                    />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-4 pt-4">
                  <div className="space-y-2">
                    <Label htmlFor="description">{t('create.description')}</Label>
                    <Textarea
                      id="description"
                      maxLength={2000}
                      value={formData.description}
                      placeholder={t('create.descriptionPlaceholder')}
                      onChange={(e) => {
                        if (!inFlight.current)
                          setFormData({ ...formData, description: e.target.value });
                      }}
                      rows={2}
                    />
                  </div>

                  {/* 從好友挑選一起加入（有好友時才顯示） */}
                  {open && detailsOpen && <QueryStatus query={friendsQuery} />}
                  {friends.length > 0 && (
                    <div className="space-y-2 pb-6">
                      <Label>{t('create.inviteFriends')}</Label>
                      <div className="space-y-1 rounded-lg border p-2">
                        {friends.map((f) => (
                          <label
                            key={f.user.id}
                            className="flex min-h-12 scroll-my-2 cursor-pointer items-center gap-3 rounded-md p-2 transition-colors hover:bg-accent has-[[data-state=checked]]:bg-primary/10"
                          >
                            <Checkbox
                              className="size-6 rounded-md"
                              checked={selectedFriends.has(f.user.id)}
                              onCheckedChange={() => toggleFriend(f.user.id)}
                            />
                            <Avatar aria-hidden className="h-8 w-8">
                              <AvatarImage src={f.user.avatar_url ?? ''} alt="" />
                              <AvatarFallback className="bg-primary text-xs font-medium text-primary-foreground">
                                {f.user.display_name.charAt(0).toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                              {f.user.display_name}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </CollapsibleContent>
              </Collapsible>
            </fieldset>
          </form>
        </>
      )}
    </ResponsiveFormSheet>
  );
}
