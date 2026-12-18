import { useMemo, useState, useEffect } from 'react';
import { Image, Modal, ScrollView, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { requireOptionalNativeModule } from 'expo';
import { fromByteArray } from 'base64-js';
import type { WalletSnapshot } from '@travel-budget/companion';
import { Action, Copy, Notice, usePalette } from '@/components/ui';
import { useAppLocale } from '@/i18n/useMessages';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { spacing } from '@/theme/tokens';

interface NativePdf {
  page(source: string, index: number): Promise<{ png: string; count: number }>;
}

export function TicketPreview({
  data,
  title,
  close,
}: {
  data: NonNullable<WalletSnapshot['preview']>;
  title: string;
  close: () => void;
}) {
  const p = usePalette();
  const t = ticketWalletMessages[useAppLocale()];
  const [large, zoom] = useState(false);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const pdf = data.file.contentType === 'application/pdf';
  const module = useMemo(
    () => (pdf ? requireOptionalNativeModule<NativePdf>('TravelCompanion') : null),
    [pdf]
  );
  const [page, show] = useState(0);
  const [result, set] = useState<{ index: number; png: string; count: number }>();
  const value = useMemo(() => fromByteArray(data.bytes), [data.bytes]);
  useEffect(() => {
    if (!module) return;
    let active = true;
    void module
      .page(value, page)
      .then((response) => {
        if (active) set({ ...response, index: page });
      })
      .catch(() => {
        if (active) set({ png: '', index: page, count: 0 });
      });
    return () => {
      active = false;
    };
  }, [module, value, page]);
  const uri = !pdf
    ? 'data:' + data.file.contentType + ';base64,' + value
    : result?.index === page && result.png
      ? 'data:image/png;base64,' + result.png
      : null;
  const factor = large ? 2 : 1;
  return (
    <Modal visible animationType="fade" onRequestClose={close}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: p.background, gap: spacing.small }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-around',
              flexWrap: 'wrap',
              paddingHorizontal: spacing.small,
            }}
          >
            {uri && <Action variant="ghost" label={t.zoom} onPress={() => zoom(!large)} />}
            <Action label={t.close} variant="secondary" onPress={close} testID="ticket-close" />
          </View>
          <View style={{ flex: 1 }} onLayout={(e) => setSize(e.nativeEvent.layout)}>
            {uri ? (
              <ScrollView
                horizontal
                key={page + '-' + factor}
                style={{ backgroundColor: p.onPrimary }}
              >
                <ScrollView style={{ width: size.width * factor }}>
                  <Image
                    source={{ uri, cache: 'reload' }}
                    accessibilityLabel={title}
                    resizeMode="contain"
                    style={{ width: size.width * factor, height: size.height * factor }}
                  />
                </ScrollView>
              </ScrollView>
            ) : !module ? (
              <Notice tone="warning">{t.pdfUnavailable}</Notice>
            ) : result?.index === page ? (
              <Notice tone="danger">{t.file}</Notice>
            ) : (
              <Copy>{t.loading}</Copy>
            )}
          </View>
          {pdf && result && result.count > 1 && (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-around',
              }}
            >
              <Action
                label={t.prevPage}
                variant="secondary"
                disabled={!page || !uri}
                onPress={() => show(page - 1)}
              />
              <Copy>
                {page + 1} / {result.count}
              </Copy>
              <Action
                label={t.nextPage}
                variant="secondary"
                disabled={page + 1 >= result.count || !uri}
                onPress={() => show(page + 1)}
              />
            </View>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
