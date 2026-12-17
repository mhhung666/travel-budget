import { useId, useState, useSyncExternalStore } from 'react';
import { Keyboard, View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { focusManager, useQuery } from '@tanstack/react-query';
import { spendingPreset, spendingQuery, type SpendingQuery } from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import { FormPage } from '@/components/screen';
import { Action, Card, Chip, Copy, Notice, TextField, usePalette } from '@/components/ui';
import { iosKeyboardAccessory } from '@/components/keyboardAccessory';
import { goBack } from '@/components/navigation';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/features/auth/errorMessage';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { localDate } from '@/i18n/format';
import { spendingMessages } from '@/i18n/spendingMessages';
import { currencyMessages } from '@/i18n/currencyMessages';
import { useOnline } from '@/providers/useOnline';
import { useLocalClock } from '@/providers/useLocalClock';
import { spacing } from '@/theme/tokens';
import { dateInput, spendingOptions, type SpendingSource } from './queries';
import { SpendingSummaryCard } from './SpendingSummaryCard';
import { Breakdown } from './Breakdown';

type Range = 'month' | 'year' | 'all' | 'custom';

export function SpendingScreen() {
  const { manager, status, user } = useAuth();
  if (status !== 'signedIn' || !user) return null;
  return (
    <ReportScreen
      key={manager.api.environment + ':' + user.id + ':' + manager.getSignInVersion()}
      source={{ manager, actor: user.id }}
    />
  );
}

function DateField({
  label,
  testID,
  value,
  onChange,
}: {
  label: string;
  testID: string;
  value: string;
  onChange: (value: string) => void;
}) {
  // Each iOS number pad needs its own toolbar when focus moves between dates.
  const nativeID = `${testID}-${useId()}`;
  const palette = usePalette();
  const { done } = useMessages();
  return (
    <>
      <TextField
        label={label}
        testID={testID}
        value={value}
        placeholder="YYYY-MM-DD"
        keyboardType="number-pad"
        returnKeyType="done"
        onSubmitEditing={Keyboard.dismiss}
        inputAccessoryViewID={nativeID}
        onChangeText={(text) => onChange(dateInput(text))}
      />
      {iosKeyboardAccessory({ nativeID, testID: testID + '-done', label: done, palette })}
    </>
  );
}

function ReportScreen({ source }: { source: SpendingSource }) {
  const focused = useIsFocused();
  const active = useSyncExternalStore(focusManager.subscribe, () => focusManager.isFocused());
  const online = useOnline();
  const locale = useAppLocale();
  const t = spendingMessages[locale],
    common = useMessages();
  const [choice, choose] = useState<Range>('month');
  const today = useLocalClock(localDate);
  const [custom, setCustom] = useState(() => spendingPreset('month', today));
  const [range, setRange] = useState(custom);
  const [editing, edit] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [revision, setRevision] = useState(0);
  const { startDate, endDate } = choice === 'custom' ? range : spendingPreset(choice, today);
  const query: SpendingQuery = {
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    offsetMinutes: -new Date().getTimezoneOffset(),
  };
  const apply = () => {
    Keyboard.dismiss();
    const valid = !!custom.startDate && !!custom.endDate && spendingQuery.safeParse(custom).success;
    setInvalid(!valid);
    if (!valid) return;
    setRange(custom);
    choose('custom');
    edit(false);
  };
  if (!focused || !active) return null;
  return (
    <FormPage
      title={t.title}
      backLabel={common.backShort}
      onBack={() => goBack('/me')}
      backTestID="stats-back"
    >
      {!online ? (
        <Notice tone="warning">{t.offline}</Notice>
      ) : (
        <>
          <Copy>{t.scope}</Copy>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
            {(['month', 'year', 'all', 'custom'] as const).map((value) => (
              <Chip
                key={value}
                testID={'stats-' + value}
                label={t[value]}
                selected={choice === value}
                onPress={() => {
                  setInvalid(false);
                  if (value === 'custom') {
                    edit(!editing);
                    return;
                  }
                  edit(false);
                  choose(value);
                }}
              />
            ))}
          </View>
          {editing && (
            <Card>
              <DateField
                label={t.start}
                value={custom.startDate}
                testID="stats-start"
                onChange={(startDate) => {
                  setCustom({ ...custom, startDate });
                  setInvalid(false);
                }}
              />
              <DateField
                label={t.end}
                value={custom.endDate}
                testID="stats-end"
                onChange={(endDate) => {
                  setCustom({ ...custom, endDate });
                  setInvalid(false);
                }}
              />
              {invalid && <Notice tone="danger">{t.invalid}</Notice>}
              <Action label={t.apply} testID="stats-apply" onPress={apply} />
            </Card>
          )}
          <LiveReport
            key={[today, startDate, endDate, query.offsetMinutes, revision].join(':')}
            range={query}
            source={source}
            refresh={() => setRevision((value) => value + 1)}
          />
          <Action
            variant="ghost"
            label={currencyMessages[locale].display.title}
            testID="stats-currency"
            onPress={() => router.push('/display-currency')}
          />
        </>
      )}
    </FormPage>
  );
}

function LiveReport({
  source,
  range,
  refresh,
}: {
  source: SpendingSource;
  range: SpendingQuery;
  refresh: () => void;
}) {
  const common = useMessages(),
    t = spendingMessages[useAppLocale()];
  const [invalid, invalidate] = useState(false);
  const report = useQuery(spendingOptions(source, range));
  if (report.isFetching || report.isPending) return <Notice role="status">{common.loading}</Notice>;
  const changed = invalid || (report.error instanceof ApiError && report.error.status === 409);
  if (changed || report.isError || !report.data)
    return (
      <>
        <Notice tone="warning">{changed ? t.changed : errorMessage(report.error, common)}</Notice>
        <Action label={common.retry} testID="stats-retry" onPress={refresh} />
      </>
    );
  const data = report.data;
  return (
    <>
      <SpendingSummaryCard summary={data} range={range} />
      {!data.totalExpenses && <Notice>{t.empty}</Notice>}
      <Action secondary label={common.refresh} testID="stats-refresh" onPress={refresh} />
      {data.totalExpenses > 0 && (
        <Breakdown
          source={source}
          summary={data}
          range={range}
          invalidate={() => invalidate(true)}
        />
      )}
    </>
  );
}
