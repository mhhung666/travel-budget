// Hermes does not consistently implement Intl.DisplayNames. Bundle the same region names
// as the Web client. Run under the workspace's Node version when refreshing the ICU data.
import { writeFile } from 'node:fs/promises';
import { format } from 'prettier';

const labels = {};
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const localizations = ['zh-TW', 'zh-CN', 'en-US', 'ja-JP'].map(
  (locale) => new Intl.DisplayNames(locale, { type: 'region', fallback: 'none' })
);
for (const a of alphabet) {
  for (const b of alphabet) {
    const code = a + b;
    const names = localizations.map((language) => language.of(code));
    if (names.every(Boolean) && !['XA', 'XB', 'ZZ'].includes(code)) labels[code] = names;
  }
}
await writeFile(
  new URL('../src/i18n/mapRegions.json', import.meta.url),
  await format(JSON.stringify(labels), { parser: 'json', printWidth: 100 })
);
