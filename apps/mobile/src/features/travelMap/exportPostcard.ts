import { Platform } from 'react-native';
import type Svg from 'react-native-svg';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

function render(node: Svg) {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Postcard render timeout')), 10000);
    node.toDataURL(
      (value) => {
        clearTimeout(timer);
        if (!value?.startsWith('iVBOR')) reject(new Error('Missing PNG'));
        else resolve(value);
      },
      // iOS draws at the native view bounds in points, regardless of the canvas override.
      Platform.OS === 'ios' ? undefined : { width: 1200, height: 1400 }
    );
  });
}

export async function exportPostcard(node: Svg | null, _xml: string, year: number, title: string) {
  if (!node || !(await Sharing.isAvailableAsync())) throw new Error('No file sheet');
  const base64 = await render(node);
  const file = new File(Paths.cache, 'travel-budget-' + year + '-' + Date.now() + '.png');
  let handedOff = false;
  try {
    await file.write(base64, { encoding: 'base64' });
    await Sharing.shareAsync(file.uri, {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle: title,
    });
    handedOff = true;
  } finally {
    const remove = () => {
      try {
        if (file.exists) file.delete();
      } catch {
        // A missing or evicted cache file must not turn a successful share into a failure.
      }
    };
    // Android can return as soon as a target is chosen, before it reads the FileProvider URI.
    if (handedOff && Platform.OS === 'android') setTimeout(remove, 5 * 60_000);
    else remove();
  }
}
