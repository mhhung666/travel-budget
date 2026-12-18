import { Fragment } from 'react';
import { Document, Page, Text, View, Link, StyleSheet } from '@react-pdf/renderer';
import type { ItineraryPdfModel, PdfActivity, PdfDay } from '@/lib/exporters/itineraryPdfModel';
import type { PdfBlock } from '@/lib/exporters/itineraryPdfMarkdown';
import { pdfText } from '@/lib/exporters/pdfText';
import { RouteSymbol } from './ItineraryPdfIcons';

const ink = '#142f39';
const teal = '#086860';
const muted = '#48616c';
const hairline = '#d7e3e2';
const inset = 40;
const rail = 56;

// Keep relative lineHeight off Page: inherited values compound on repeated dynamic footers.
const styles = StyleSheet.create({
  page: {
    fontFamily: 'TravelCJK',
    fontSize: 9,
    paddingTop: 60,
    paddingBottom: 55,
    paddingHorizontal: inset,
    color: ink,
  },
  masthead: {
    position: 'absolute',
    left: inset,
    right: inset,
    top: 26,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 0.9,
    borderBottomColor: teal,
    paddingBottom: 8,
  },
  brand: { fontFamily: 'Helvetica-Bold', letterSpacing: 1.35, fontSize: 9.5, color: teal },
  imprint: {
    fontSize: 8.5,
    marginLeft: 9,
    borderLeftColor: hairline,
    borderLeftWidth: 0.7,
    paddingLeft: 9,
    color: muted,
  },
  dates: { fontSize: 8.5, color: muted, flex: 1, textAlign: 'right' },
  titleRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2, marginBottom: 3 },
  title: { fontSize: 24, flex: 1, paddingRight: 10 },
  summary: { fontSize: 10, color: teal },
  day: {
    marginTop: 13,
    marginBottom: 2,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#eaf3f2',
  },
  dayLabel: {
    width: rail,
    textAlign: 'center',
    color: '#fff',
    fontSize: 10,
    backgroundColor: teal,
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  dayTitle: { flex: 1, paddingHorizontal: 10, fontSize: 12.5, paddingVertical: 3 },
  dayDate: { color: '#285356', paddingRight: 10, fontSize: 9 },
  dayLocation: { fontSize: 9, color: muted, marginTop: 4, marginBottom: 3 },
  activity: { flexDirection: 'row', paddingVertical: 8, borderTopColor: hairline },
  times: { width: rail, alignItems: 'center', paddingTop: 2 },
  clock: { fontFamily: 'Helvetica-Bold', fontSize: 12.5, color: ink },
  timeText: { color: muted, fontSize: 8, textAlign: 'center' },
  finish: { marginTop: 3, fontFamily: 'Helvetica', color: muted, fontSize: 10 },
  marker: { width: 30, alignItems: 'center', paddingTop: 1 },
  body: { flex: 1, paddingLeft: 3, paddingRight: 3 },
  activityTitle: { fontSize: 11, flex: 1, paddingRight: 5 },
  activityType: { fontSize: 8.5, color: teal, paddingTop: 1.5 },
  detail: { marginTop: 2, fontSize: 9, color: muted },
  travel: { marginTop: 2, fontSize: 9, color: teal },
  note: { marginTop: 2, fontSize: 9, color: '#324d5c', lineHeight: 1.45 },
  reference: { color: teal, fontSize: 9.5, marginTop: 3 },
  paragraph: { marginBottom: 4, color: '#334e5b' },
  footer: {
    position: 'absolute',
    left: inset,
    right: inset,
    bottom: 23,
    borderTopColor: hairline,
    borderTopWidth: 0.65,
    paddingTop: 8,
    fontSize: 7.5,
    color: muted,
    flexDirection: 'row',
    alignItems: 'center',
  },
  pageNumber: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9.5,
    textAlign: 'right',
    width: 63,
    color: teal,
  },
});

function Markdown({ content }: { content: PdfBlock[] }) {
  return content.map((block, index) => {
    if (block.kind === 'rule')
      return (
        <View
          key={index}
          style={{ borderBottomWidth: 0.5, borderBottomColor: '#aaa', marginVertical: 4 }}
        />
      );
    return (
      <Text
        key={index}
        orphans={2}
        widows={2}
        minPresenceAhead={block.kind === 'heading' ? 24 : 0}
        style={[
          styles.paragraph,
          block.kind === 'heading'
            ? {
                fontSize: 11.5 - Math.min(block.depth ?? 1, 4) * 0.5,
                marginTop: 4,
                color: '#163f51',
              }
            : {},
          block.kind === 'quote' ? { paddingLeft: 10, color: '#526172' } : {},
          block.kind === 'code' ? { backgroundColor: '#f0f3f5', padding: 4, fontSize: 8 } : {},
        ]}
      >
        {block.content.map((part, i) => {
          // The static CJK face has no italic/bold face: underline/color provide emphasis.
          const style = {
            textDecoration: part.strike
              ? ('line-through' as const)
              : part.bold || part.emphasis
                ? ('underline' as const)
                : ('none' as const),
            color: part.url ? '#12628b' : undefined,
            backgroundColor: part.code ? '#eef1f3' : undefined,
          };
          return part.url ? (
            <Link key={i} src={part.url} style={style}>
              {pdfText(part.text)}
            </Link>
          ) : (
            <Text key={i} style={style}>
              {pdfText(part.text)}
            </Text>
          );
        })}
      </Text>
    );
  });
}

// Keep a normal event together. Imported free text may itself be taller than a page.
function compact(...values: string[]) {
  const text = values.join('\n');
  return text.length <= 600 && text.split(/\r\n?|\n/).length <= 12;
}

function Stop({
  item,
  first,
  confirmation,
}: {
  item: PdfActivity;
  first: boolean;
  confirmation: string;
}) {
  const title = pdfText(item.title);
  const location = pdfText(item.location);
  const note = pdfText(item.note);
  const reference = pdfText(item.confirmation);
  const together = compact(title, note, location, reference);
  return (
    <View style={[styles.activity, { borderTopWidth: first ? 0 : 0.45 }]} wrap={!together}>
      <View style={styles.times}>
        <Text style={/^\d\d:\d\d$/.test(item.start) ? styles.clock : styles.timeText}>
          {pdfText(item.start)}
        </Text>
        {item.end && (
          <Text style={/^\d\d:\d\d$/.test(item.end) ? styles.finish : styles.timeText}>
            {pdfText(item.end)}
            {item.unconfirmed ? ' *' : ''}
          </Text>
        )}
        {item.endDate && <Text style={styles.timeText}>{pdfText(item.endDate)}</Text>}
      </View>
      <View style={styles.marker}>
        <RouteSymbol kind={item.kind} />
      </View>
      <View style={styles.body}>
        <View style={{ flexDirection: 'row' }}>
          <Text style={styles.activityTitle}>{title}</Text>
          <Text style={styles.activityType}>{pdfText(item.type)}</Text>
        </View>
        {item.location && <Text style={styles.detail}>{location}</Text>}
        {item.travel && <Text style={styles.travel}>{pdfText(item.travel)}</Text>}
        {item.note && (
          <Text style={styles.note} orphans={2} widows={2}>
            {note}
          </Text>
        )}
        {item.confirmation && (
          <Text style={styles.reference}>
            {pdfText(confirmation)} {reference}
          </Text>
        )}
      </View>
    </View>
  );
}

function DaySection({ day, confirmation }: { day: PdfDay; confirmation: string }) {
  // Reserve room at the end of a sheet before starting a new day. The fixed
  // heading repeats only within this day if it flows over multiple pages.
  const title = pdfText(day.title);
  // Imported titles may contain line breaks or hundreds of characters. A fixed
  // block must never grow taller than the printable area of a continuation page.
  const separateTitle = title.length > 60 || title.includes('\n');
  const rows = Math.min(3, day.activities.length);
  const section = {
    bookmark: day.heading,
    minPresenceAhead: 48 + (day.content.length || separateTitle ? 36 : rows * 48),
  };
  return (
    <Fragment>
      <View {...section} />
      <View>
        <View fixed style={styles.day}>
          <Text style={styles.dayLabel}>{pdfText(day.label)}</Text>
          <Text style={styles.dayTitle}>{separateTitle ? '' : title}</Text>
          {day.date && <Text style={styles.dayDate}>{pdfText(day.date)}</Text>}
        </View>
        {separateTitle && <Text style={{ fontSize: 12.5, marginVertical: 4 }}>{title}</Text>}
        {day.location && day.location !== day.title && (
          <Text style={styles.dayLocation}>{pdfText(day.location)}</Text>
        )}
        <Markdown content={day.content} />
        {day.activities.map((item, i) => (
          <Stop key={i} item={item} first={i === 0} confirmation={confirmation} />
        ))}
      </View>
    </Fragment>
  );
}

export default function ItineraryPdfDocument({ model }: { model: ItineraryPdfModel }) {
  const { labels } = model;
  const name = pdfText(model.name);
  const hasUnconfirmed = model.days.some((day) => day.activities.some((item) => item.unconfirmed));
  return (
    <Document title={model.name} language={model.locale}>
      <Page size="A4" style={styles.page}>
        <View fixed style={styles.masthead}>
          <Text style={styles.brand}>TRAVEL BUDGET</Text>
          <Text style={styles.imprint}>{pdfText(labels.heading)}</Text>
          <Text style={styles.dates}>{pdfText(model.dates)}</Text>
        </View>
        <View style={styles.titleRow} wrap={name.length > 220 || !compact(name)}>
          <Text style={styles.title}>{name}</Text>
          <Text style={styles.summary}>{pdfText(model.summary)}</Text>
        </View>
        {model.days.map((day, index) => (
          <DaySection key={index} day={day} confirmation={labels.confirmation} />
        ))}
        <View fixed style={styles.footer}>
          <Text style={{ flex: 1 }}>
            {pdfText(
              `${name.length <= 24 && !name.includes('\n') ? model.name + '   /   ' : ''}${labels.generated}  ${model.generated}`
            )}
          </Text>
          {hasUnconfirmed && <Text>{pdfText(`* ${labels.unconfirmed}`)}</Text>}
          <Text
            style={styles.pageNumber}
            render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
}
