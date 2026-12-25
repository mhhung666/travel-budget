import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { Ticket } from '@travel-budget/contracts';
import { ticketCard, type TicketPoint } from '@travel-budget/companion';
import { Text } from '@/components/Text';
import { Action, Badge, Copy, Icon, usePalette } from '@/components/ui';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { formatIcuMessage } from '@/i18n/icu';
import { ticketDetailsMessages } from '@/i18n/ticketDetailsMessages';
import { sizing, spacing, typography } from '@/theme/tokens';

const icons = {
  flight: 'plane',
  hotel: 'bed',
  car: 'car',
  rail: 'train',
  attraction: 'map-pin',
  restaurant: 'utensils',
  other: 'ticket',
} as const;

function Endpoint({
  point,
  right,
  showDate,
  stacked,
}: {
  point: TicketPoint;
  right?: boolean;
  showDate: boolean;
  stacked: boolean;
}) {
  const p = usePalette();
  const { locale } = useDisplayFormat();
  const t = ticketDetailsMessages[locale];
  const textAlign = right && !stacked ? 'right' : 'left';
  return (
    <View style={{ flex: stacked ? undefined : 1, gap: spacing.tiny }}>
      <Text style={[typography.body, { color: p.ticket, fontWeight: '700', textAlign }]}>
        {point.label}
      </Text>
      {!!point.time && (
        <Text
          style={[
            typography.page,
            {
              textAlign,
              color: point.original ? p.danger : p.text,
              fontWeight: '700',
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {point.time}
        </Text>
      )}
      {!!point.original && (
        <Text
          accessibilityLabel={t.scheduled + ' ' + point.original}
          style={[
            typography.label,
            { textAlign, color: p.muted, textDecorationLine: 'line-through' },
          ]}
        >
          {point.original}
        </Text>
      )}
      {point.estimated && (
        <Text style={[typography.meta, { textAlign, color: p.muted }]}>{t.estimated}</Text>
      )}
      {showDate && !!point.date && (
        <Text
          style={[typography.label, { textAlign, color: p.muted, fontVariant: ['tabular-nums'] }]}
        >
          {point.date}
        </Text>
      )}
      {!!point.terminal && (
        <Text
          accessibilityLabel={
            (right ? t.field_toTerminal : t.field_fromTerminal) + ' ' + point.terminal
          }
          style={[typography.label, { textAlign, color: p.text }]}
        >
          {point.terminal}
        </Text>
      )}
    </View>
  );
}

function MuseRequest({ ticket, tripId, kind }: { ticket: Ticket; tripId: string; kind: string }) {
  const { locale } = useDisplayFormat();
  const p = usePalette();
  const t = ticketDetailsMessages[locale];
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState('copyPrompt');
  const request = formatIcuMessage(locale, t.prompt, {
    tripId,
    date: ticket.date!,
    activityId: ticket.activityId,
    kind: t[kind],
    lookup: t['lookup_' + kind],
  });
  return (
    <View style={{ gap: spacing.small }}>
      <Action
        variant="ghost"
        label={t.muse}
        icon="sparkles"
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <>
          <Copy>{t.museHelp}</Copy>
          <Text
            selectable
            style={[
              typography.label,
              { color: p.text, backgroundColor: p.selected, padding: spacing.compact },
            ]}
          >
            {request}
          </Text>
          <Action
            variant="secondary"
            icon="copy"
            label={t[status]}
            onPress={async () => {
              try {
                setStatus(
                  (await Clipboard.setStringAsync(request)) ? 'promptCopied' : 'copyManually'
                );
              } catch {
                setStatus('copyManually');
              }
            }}
          />
        </>
      )}
    </View>
  );
}

export function TicketSummary({
  ticket,
  dayLabel,
  tripId,
  canSuggest,
}: {
  ticket: Ticket;
  dayLabel: string;
  tripId: string;
  canSuggest?: boolean;
}) {
  const p = usePalette();
  const { locale, instant } = useDisplayFormat();
  const t = ticketDetailsMessages[locale];
  const view = ticketCard(ticket, (key, values) => formatIcuMessage(locale, t[key], values ?? {}));
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - spacing.medium * 4) / fontScale < 270;
  const icon = icons[view.kind];
  const transport = view.kind === 'flight' || view.kind === 'rail';
  const asOf = (value: string) =>
    formatIcuMessage(locale, t.asOf, { time: instant(Date.parse(value)) });
  const line = { flex: 1, height: sizing.border, backgroundColor: p.border };
  return (
    <>
      <View style={{ gap: spacing.small }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: spacing.small,
          }}
        >
          <Text style={[typography.label, { color: p.muted }]}>
            {[dayLabel, view.headerTime].filter(Boolean).join(' · ')}
          </Text>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.tiny, flexShrink: 1 }}
          >
            <Icon name={icon} color={p.ticket} />
            <Text style={[typography.label, { flexShrink: 1, color: p.ticket, fontWeight: '600' }]}>
              {view.owner || t[view.kind]}
            </Text>
          </View>
        </View>
        <Text
          accessibilityRole="header"
          style={[typography.section, { color: p.text, fontWeight: '700' }]}
        >
          {view.heading}
        </Text>
        {!!view.badge && <Badge label={view.badge} tone={view.warning ? 'danger' : 'info'} />}
      </View>
      {view.reservation && (
        <View
          style={{
            borderLeftWidth: 2,
            borderLeftColor: p.ticket,
            paddingLeft: spacing.compact,
            gap: spacing.tiny,
          }}
        >
          <Text style={[typography.label, { color: p.ticket, fontWeight: '600' }]}>
            {view.reservation.label}
          </Text>
          <Text
            selectable
            style={[
              typography.section,
              { color: p.text, fontWeight: '700', fontVariant: ['tabular-nums'] },
            ]}
          >
            {view.reservation.value}
          </Text>
        </View>
      )}
      {!!(view.left || view.right) && (
        <View
          style={{
            flexDirection: stacked ? 'column' : 'row',
            gap: spacing.small,
            paddingVertical: spacing.small,
          }}
        >
          {view.left && (
            <Endpoint
              point={view.left}
              stacked={stacked}
              showDate={!transport || view.left.date !== ticket.date}
            />
          )}
          {view.left && view.right && (
            <View style={{ width: stacked ? '100%' : '29%', gap: spacing.tiny }}>
              {!!view.middle && (
                <Text style={[typography.meta, { color: p.muted, textAlign: 'center' }]}>
                  {view.middle}
                </Text>
              )}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.tiny,
                  paddingTop: !stacked && !view.middle ? spacing.large : 0,
                }}
              >
                <View style={line} />
                <Icon name={icon} color={p.primary} />
                <View style={line} />
              </View>
            </View>
          )}
          {view.right && (
            <Endpoint
              point={view.right}
              right
              stacked={stacked}
              showDate={!transport || view.right.date !== ticket.date}
            />
          )}
        </View>
      )}
      {view.kind === 'flight' && !!(view.left?.time || view.right?.time) && (
        <Text style={[typography.meta, { color: p.muted, textAlign: 'center' }]}>
          {t.localTimes}
        </Text>
      )}
      {view.facts.map(({ label, value }) => (
        <View
          key={label}
          style={{
            flexDirection: stacked ? 'column' : 'row',
            justifyContent: 'space-between',
            gap: spacing.small,
          }}
        >
          <Text style={[typography.label, { color: p.muted, maxWidth: stacked ? '100%' : '42%' }]}>
            {label}
          </Text>
          <Text
            selectable
            style={[
              typography.label,
              {
                color: p.text,
                flexShrink: 1,
                textAlign: stacked ? 'left' : 'right',
                fontWeight: '600',
              },
            ]}
          >
            {value}
          </Text>
        </View>
      ))}
      {!!view.checkedAt && (
        <>
          <Action
            variant="ghost"
            label={asOf(view.checkedAt)}
            expanded={sourcesOpen}
            onPress={() => setSourcesOpen(!sourcesOpen)}
          />
          {sourcesOpen && (
            <>
              <Copy>{t.source}</Copy>
              {view.sources.map((item, i) => (
                <View key={i} style={{ gap: spacing.tiny }}>
                  <Text selectable style={[typography.label, { color: p.text }]}>
                    {item.url}
                  </Text>
                  <Text style={[typography.meta, { color: p.muted }]}>
                    {asOf(item.checkedAt)} ·{' '}
                    {item.fields.map((key) => t['field_' + key]).join(' · ')}
                  </Text>
                </View>
              ))}
            </>
          )}
        </>
      )}
      {canSuggest && !!ticket.date && (
        <MuseRequest ticket={ticket} tripId={tripId} kind={view.kind} />
      )}
    </>
  );
}
