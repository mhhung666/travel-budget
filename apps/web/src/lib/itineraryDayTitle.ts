/** The editable default is stored as plain text. Remove only a repeated
 * prefix when the view prints the same day. A date may be omitted only
 * when the view already shows that exact date. Never change the saved title. */
export function dayTitleDetail(
  label: string,
  title: string | null | undefined,
  date?: string | null
) {
  if (!title || title === label) return '';
  const prefix = label + ' · ';
  if (!title.startsWith(prefix)) return title;
  const detail = title.slice(prefix.length);
  return detail === date ? '' : detail;
}

export function dayHeading(label: string, title?: string | null, date?: string | null) {
  return [label, date, dayTitleDetail(label, title, date)].filter(Boolean).join(' · ');
}
