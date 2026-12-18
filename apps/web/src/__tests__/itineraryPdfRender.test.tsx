// @vitest-environment node
import messages from '@/i18n/messages/en.json';
import { expect, it } from 'vitest';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildItineraryPdf } from '@/lib/exporters/itineraryPdf';
import type { ItineraryPdfModel } from '@/lib/exporters/itineraryPdfModel';

function tripModel(): ItineraryPdfModel {
  return {
    name: '臺灣旅行 東京 简体 English',
    dates: '',
    generated: '2026-09-18 GMT+8',
    locale: 'zh-TW',
    labels: {
      heading: 'Itinerary',
      generated: 'Generated',
      confirmation: 'Code',
      unconfirmed: messages.itinerary.timing.unconfirmed,
    },
    summary: '14 days',
    days: Array.from({ length: 14 }, (_, d) => ({
      heading: `Day ${d + 1}`,
      label: 'Day ' + (d + 1),
      title: 'Tokyo',
      date: '2026-09-' + (d + 1),
      location: '東京都',
      content: [{ kind: 'paragraph', content: [{ text: '繁體中文 简体 日本語 English' }] }],
      activities: Array.from({ length: 15 }, (_, a) => ({
        title: `ACTIVITY_${d + 1}_${a + 1}`,
        time: '09:00',
        start: '09:00',
        end: '',
        endDate: '',
        unconfirmed: false,
        kind: 'other',
        travel: '',
        type: 'Other',
        location: '臺北車站',
        note:
          d === 0 && a === 0
            ? 'LONG_START' + '長備註完整保留'.repeat(500) + 'LONG_END'
            : '保留備註文字',
        confirmation: '',
      })),
    })),
  };
}

async function renderDocument(model: ItineraryPdfModel) {
  const blob = await buildItineraryPdf(model, path.resolve('public/fonts/TravelCJK-Regular.ttf'));
  return getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    useSystemFonts: false,
    standardFontDataUrl: path.resolve('node_modules/pdfjs-dist/standard_fonts') + '/',
  });
}

it('keeps a short day and its first event together, with one bookmark per day', async () => {
  const model = tripModel();
  model.days = [6, 3, 1, 6, 3].map((count, index) => {
    const day = model.days[index];
    return {
      ...day,
      location: '',
      content: [],
      activities: day.activities.slice(0, count).map((a, i) => ({
        ...a,
        end: '10:15',
        note: i < 2 ? 'A short note' : '',
      })),
    };
  });
  model.summary = '5 days · 19 activities';
  const task = await renderDocument(model);
  const document = await task.promise;
  try {
    expect(document.numPages).toBe(2);
    const outline = await document.getOutline();
    expect(outline).toHaveLength(model.days.length);
    const content: string[] = [];
    for (let page = 1; page <= document.numPages; page++) {
      const pdfPage = await document.getPage(page);
      const items = (await pdfPage.getTextContent()).items;
      content.push(items.map((item) => ('str' in item ? item.str : '')).join(''));
    }
    for (const [index, entry] of outline.entries()) {
      if (!Array.isArray(entry.dest)) throw new Error('Expected an explicit day bookmark');
      const page = await document.getPageIndex(entry.dest[0]);
      expect(content[page]).toContain(model.days[index].label);
      expect(content[page]).toContain(model.days[index].activities[0].title);
    }
    expect(content.join('').match(/ACTIVITY_/g)).toHaveLength(19);
  } finally {
    await task.destroy();
  }
}, 30_000);

it('renders a long itinerary with fixed page numbers', async () => {
  const model = tripModel();
  const task = await renderDocument(model);
  const document = await task.promise;
  try {
    expect(document.numPages).toBeGreaterThan(10);
    const outline = await document.getOutline();
    expect(outline.map((entry) => entry.title)).toEqual(model.days.map((day) => day.heading));
    let text = '';
    let body = '';
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const items = (await page.getTextContent()).items.filter((item) => 'str' in item);
      const pageText = items.map((item) => item.str).join('');
      for (let i = 0; i < items.length; i++) {
        if (!items[i].str.startsWith('ACTIVITY_')) continue;
        const detail = items.slice(i + 1).find((item) => item.str.startsWith('臺北車站'));
        if (detail) expect(items[i].transform[5] - detail.transform[5]).toBeGreaterThan(7);
      }
      expect(pageText).toContain(`${number} / ${document.numPages}`);
      // The current date must still be identifiable on a loose continuation sheet.
      expect(pageText).toMatch(/Day \d+/);
      for (const match of pageText.matchAll(/ACTIVITY_(\d+)_(\d+)/g)) {
        expect(pageText).toContain(`Day ${match[1]}`);
      }
      const viewport = page.getViewport({ scale: 1 });
      for (const item of items) {
        expect(item.transform[4]).toBeGreaterThanOrEqual(35);
        expect(item.transform[4] + item.width).toBeLessThanOrEqual(viewport.width - 35);
        expect(item.transform[5]).toBeGreaterThanOrEqual(18);
        expect(item.transform[5]).toBeLessThanOrEqual(viewport.height - 30);
      }
      text += pageText;
      body += items
        .filter((item) => item.transform[5] > 45 && item.transform[5] < viewport.height - 50)
        .map((item) => item.str)
        .join('');
    }
    for (let d = 1; d <= 14; d++)
      for (let a = 1; a <= 15; a++) expect(text).toContain(`ACTIVITY_${d}_${a}`);
    expect(text).toContain('繁體中文 简体 日本語 English');
    expect(text).toContain('LONG_START');
    expect(text).toContain('LONG_END');
    // Ignore only the repeated running day title inside the long note.
    const note = body.split('LONG_START')[1].split('LONG_END')[0];
    expect(note.replaceAll(/Day 1\s*Tokyo\s*2026-09-1/g, '')).toBe('長備註完整保留'.repeat(500));
  } finally {
    await task.destroy();
  }
}, 30_000);
