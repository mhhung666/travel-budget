import {
  ticketDetailsSchema,
  ticketFieldsFor,
  type TicketDetails,
  type TicketFields,
  type TicketInput,
  type TicketSuggestion,
} from '@travel-budget/contracts';

function retainedSources(
  previous: TicketDetails | undefined,
  next: TicketInput,
  replaced: string[]
) {
  if (previous?.kind !== next.kind) return [];
  const before: TicketFields = previous.fields;
  const after: TicketFields = next.fields;
  const unchanged = ticketFieldsFor(next.kind).filter(
    (key) => !!before[key] && before[key] === after[key] && !replaced.includes(key)
  );
  return (previous.sources ?? []).flatMap((source) => {
    const fields = source.fields.filter((name) => unchanged.some((key) => key === name));
    return fields.length ? [{ ...source, fields }] : [];
  });
}

// Manual input never supplies source metadata. Omission is a legacy client,
// explicit null clears the details, and editing a value removes its attribution.
export function manualTicket(previous: TicketDetails | undefined, next?: TicketInput | null) {
  if (next === undefined) return previous;
  if (next === null) return undefined;
  const sources = retainedSources(previous, next, []);
  return sources.length ? { ...next, sources } : next;
}

export function mergeTicketSuggestion(
  previous: TicketDetails | undefined,
  update: TicketSuggestion,
  date: string,
  original: TicketSuggestion = update
): TicketDetails | null {
  if (previous && previous.kind !== update.kind) return null;
  const values: TicketFields = update.fields;
  const proposed: TicketFields = original.fields;
  const selected = ticketFieldsFor(update.kind).filter((key) => values[key] !== undefined);
  const attributed = selected.filter((key) => values[key] === proposed[key]);
  const next = ticketDetailsSchema.safeParse({
    kind: update.kind,
    fields: { ...previous?.fields, ...values },
  });
  if (!next.success) return null;
  const sources = retainedSources(previous, next.data, selected);
  if (attributed.length) sources.push({ ...original.source, fields: attributed, date });
  return sources.length ? { ...next.data, sources } : next.data;
}
