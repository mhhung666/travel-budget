'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ticketFieldsFor,
  type TicketFields,
  type TicketSuggestion,
} from '@travel-budget/contracts';
import { AssistantTime } from '@/components/settings/AssistantTime';
import { TicketFieldInput } from '@/components/trips/TicketFields';

export function TicketReview({
  suggestion,
  previous,
  suffix,
  pending,
}: {
  suggestion: TicketSuggestion;
  previous?: TicketFields;
  suffix: string;
  pending: boolean;
}) {
  const t = useTranslations('ticketDetails');
  const { kind, source } = suggestion;
  const [values, setValues] = useState<TicketFields>(suggestion.fields);
  const [omit, setOmit] = useState<Partial<Record<keyof TicketFields, boolean>>>({});
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold text-primary">
        {t('details')} · {t(kind)}
      </legend>
      <div className="text-xs text-muted-foreground">
        {t('source')} · <AssistantTime value={source.checkedAt} />
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="block min-h-11 py-2 text-sm text-primary underline [overflow-wrap:anywhere]"
        >
          {source.url}
        </a>
        {t('reviewHelp')}
      </div>
      {ticketFieldsFor(kind)
        .filter((key) => Object.hasOwn(suggestion.fields, key))
        .map((key) => {
          const before = previous?.[key];
          const id = suffix + ':' + key;
          return (
            <div key={key} className="min-w-0 rounded-lg border bg-background px-3 pb-3">
              <label className="flex min-h-11 items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  name={'takeTicket' + id}
                  checked={!omit[key]}
                  disabled={pending}
                  className="size-4 shrink-0"
                  onChange={(e) => setOmit({ ...omit, [key]: !e.target.checked })}
                />
                {t('field_' + key)}
              </label>
              <p className="mb-1 break-words text-xs text-muted-foreground">
                {t('previous', {
                  value: before ? (key === 'status' ? t('status_' + before) : before) : t('blank'),
                })}
              </p>
              <TicketFieldInput
                kind={kind}
                field={key}
                value={values[key] ?? ''}
                disabled={!!omit[key] || pending}
                name={'ticketValue' + id}
                onChange={(value) => setValues({ ...values, [key]: value })}
              />
            </div>
          );
        })}
    </fieldset>
  );
}
