import { useReducer, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  demoJourney,
  demoNext,
  demoReducer,
  demoSteps,
  initialDemo,
} from '@travel-budget/companion';
import { Action, Card, Chip, Copy, Icon, usePalette } from '@/components/ui';
import { Text, type TextHandle } from '@/components/Text';
import { useAppLocale } from '@/i18n/useMessages';
import { formatCurrency } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { journeyDemoMessages } from '@/i18n/journeyDemoMessages';
import { travelTimeMessages } from '@/i18n/travelTimeMessages';
import { radius, spacing, typography } from '@/theme/tokens';
import { TravelLeg } from '@/features/itinerary/TravelLeg';
import { TravelPass } from './TravelPass';

type Props = { member?: boolean; disabled?: boolean; onFinish: () => void };

export function JourneyDemo({ member, disabled, onFinish }: Props) {
  const copy = journeyDemoMessages[useAppLocale()];
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action
        testID="demo-start"
        icon="ticket"
        density={member ? 'list' : 'regular'}
        label={member ? copy.try : copy.start}
        variant="secondary"
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      {open && (
        <SampleTrip
          member={member}
          disabled={disabled}
          close={() => setOpen(false)}
          onFinish={() => {
            setOpen(false);
            onFinish();
          }}
        />
      )}
    </>
  );
}

function SampleTrip({ member, disabled, close, onFinish }: Props & { close: () => void }) {
  const locale = useAppLocale();
  const t = journeyDemoMessages[locale];
  const travel = travelTimeMessages[locale];
  const p = usePalette();
  const [state, dispatch] = useReducer(demoReducer, initialDemo);
  const { step } = state;
  const preview = demoJourney(state, t.from, t.title);
  const money = (value: number) => formatCurrency(value, 'JPY', locale);
  const heading = useRef<TextHandle>(null);
  const focus = () => {
    if (!heading.current) return;
    if (Platform.OS === 'web') heading.current.focus();
    else AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
  };
  const choice = (value: 'metro' | 'walk' | 'two' | 'solo') => {
    const transport = value === 'metro' || value === 'walk';
    return (
      <Chip
        key={value}
        testID={'demo-' + value}
        label={transport ? travel[value] : t[value]}
        selected={value === (transport ? state.mode : state.split)}
        onPress={() => dispatch(value)}
      />
    );
  };
  const row = (label: string, value: number) => (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: spacing.small,
      }}
    >
      <Text style={[typography.body, { color: p.muted }]}>{label}</Text>
      <Text
        style={[
          typography.section,
          { color: p.text, fontWeight: '600', fontVariant: ['tabular-nums'] },
        ]}
      >
        {money(value)}
      </Text>
    </View>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={close} onShow={focus}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: p.background }} accessibilityViewIsModal>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              paddingHorizontal: spacing.medium,
              gap: spacing.small,
            }}
          >
            <Text style={[typography.label, { fontWeight: '600', color: p.muted }]}>
              {formatIcuMessage(locale, t.sample, { step: step + 1 })}
            </Text>
            <Action variant="ghost" testID="demo-exit" label={t.exit} onPress={close} />
          </View>
          <ScrollView
            key={step}
            onLayout={focus}
            contentContainerStyle={{ padding: spacing.medium, gap: spacing.medium }}
          >
            <View style={{ flexDirection: 'row', gap: spacing.tiny }}>
              {demoSteps.map((name, i) => (
                <View
                  key={name}
                  style={{
                    flex: 1,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: i <= step ? p.ticket : p.border,
                  }}
                />
              ))}
            </View>
            <Text
              ref={heading}
              accessibilityRole="header"
              style={[typography.page, { color: p.text, fontWeight: '600' }]}
            >
              {t[demoSteps[step]]}
            </Text>
            {step === 0 && (
              <>
                <Copy>{t.tip}</Copy>
                <TravelPass
                  title={t.title}
                  value={preview.time}
                  label={t.label}
                  leg={
                    <View accessibilityLiveRegion="polite">
                      <TravelLeg pass connection={preview.connection} />
                    </View>
                  }
                >
                  {choice('metro')}
                  {choice('walk')}
                </TravelPass>
              </>
            )}
            {step === 1 && (
              <>
                <View
                  style={{
                    borderRadius: radius.card,
                    backgroundColor: p.surface,
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      backgroundColor: p.ticket,
                      alignItems: 'center',
                      padding: spacing.large,
                      gap: spacing.small,
                    }}
                  >
                    <Icon name="ticket" color={p.onTicket} />
                    <Text
                      style={[
                        typography.section,
                        { color: p.onTicket, fontWeight: '600', textAlign: 'center' },
                      ]}
                    >
                      {t.title}
                    </Text>
                    <Text style={[typography.body, { color: p.onTicket }]}>
                      {t.label} · {preview.time}
                    </Text>
                  </View>
                  <View
                    style={{
                      alignItems: 'center',
                      padding: spacing.large,
                      gap: spacing.small,
                      borderTopWidth: 2,
                      borderStyle: 'dashed',
                      borderColor: p.border,
                    }}
                  >
                    <Text
                      style={[
                        typography.metric,
                        { color: p.text, letterSpacing: 2, fontWeight: '600', textAlign: 'center' },
                      ]}
                    >
                      {preview.code}
                    </Text>
                    <Text style={[typography.label, { color: p.muted, textAlign: 'center' }]}>
                      {t.invalid}
                    </Text>
                  </View>
                </View>
                <Copy>{t.ticketTip}</Copy>
              </>
            )}
            {step === 2 && (
              <>
                {row(t.paid, preview.amount)}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.compact }}>
                  {choice('two')}
                  {choice('solo')}
                </View>
                <Card>
                  <View accessibilityLiveRegion="polite" style={{ gap: spacing.compact }}>
                    {row(t.share, preview.share)}
                    {row(t.remaining, preview.remaining)}
                  </View>
                </Card>
              </>
            )}
            {step === 3 && (
              <>
                <View
                  style={{
                    backgroundColor: p.ticket,
                    borderRadius: radius.card,
                    padding: spacing.large,
                    gap: spacing.small,
                  }}
                >
                  <Text style={[typography.body, { color: p.onTicket }]}>{t.daily}</Text>
                  <Text
                    style={{
                      fontSize: 34,
                      fontWeight: '600',
                      color: p.onTicket,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {money(preview.perDay)}
                  </Text>
                  <Text style={[typography.label, { color: p.onTicket }]}>
                    {formatIcuMessage(locale, t.before, { amount: money(preview.before) })}
                  </Text>
                </View>
                <Card>
                  {row(t.today, preview.today)}
                  {row(t.remaining, preview.remaining)}
                </Card>
                <Action
                  label={t.reset}
                  variant="secondary"
                  testID="demo-reset"
                  onPress={() => dispatch('reset')}
                />
              </>
            )}
            <Text style={[typography.label, { color: p.muted }]}>{t.notice}</Text>
            <Action
              label={step === 3 ? (member ? t.create : t.register) : t[demoNext[step]]}
              testID="demo-next"
              disabled={step === 3 && disabled}
              onPress={() => (step === 3 ? onFinish() : dispatch('next'))}
            />
            {step > 0 && (
              <Action
                label={t.back}
                testID="demo-back"
                variant="ghost"
                onPress={() => dispatch('back')}
              />
            )}
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
