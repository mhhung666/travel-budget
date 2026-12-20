import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ticketFieldsFor, type Ticket, type TicketSuggestion } from '@travel-budget/contracts';
import { TicketSummary } from '@/components/trips/TicketSummary';
import { TicketFieldsEditor } from '@/components/trips/TicketFields';
import { TicketReview } from '@/app/(app)/settings/assistants/itinerary/[id]/TicketReview';
import { manualTicket, mergeTicketSuggestion } from '@/lib/ticketDetails';
import { draftsToPayload, makeEmptyActivity } from '@/lib/activityDraft';
import en from '@/i18n/messages/en.json';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import jp from '@/i18n/messages/jp.json';
vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    (zh.ticketDetails[key as keyof typeof zh.ticketDetails] ?? key).replace(
      /\{(\w+)\}/g,
      (_, name) => values?.[name] ?? ''
    ),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const tripId = 'b'.repeat(24);
const date = '2026-12-20';
const source = { url: 'https://air.example/flight', checkedAt: '2026-12-20T09:29:00+08:00' };
const suggestion: TicketSuggestion = {
  kind: 'flight',
  fields: { gate: 'B4', fromTerminal: 'T2' },
  source,
};
const booking: Ticket = {
  activityId: 'a'.repeat(24),
  date,
  dayNumber: 1,
  title: 'CX489 TPE-HKG',
  time: '10:45',
  endTime: '13:00',
  endDayOffset: 0,
  type: 'flight',
  files: [],
  confirmationCode: 'PRIVATE-CODE',
};

it('merges selected fields without removing booking terms or attributing manual corrections', () => {
  const original = mergeTicketSuggestion(
    { kind: 'flight', fields: { seat: '12A', gate: 'A4' } },
    suggestion,
    date
  )!;
  expect(original.fields).toEqual({ seat: '12A', gate: 'B4', fromTerminal: 'T2' });
  const edit = mergeTicketSuggestion(
    original,
    { ...suggestion, fields: { gate: 'C2' } },
    date,
    suggestion
  )!;
  expect(edit.fields).toEqual({ seat: '12A', gate: 'C2', fromTerminal: 'T2' });
  expect(edit.sources).toEqual([{ ...source, date, fields: ['fromTerminal'] }]);
  expect(manualTicket(edit, undefined)).toEqual(edit);
  expect(manualTicket(edit, null)).toBeUndefined();
  expect(manualTicket(edit, { kind: 'flight', fields: { fromTerminal: 'T3' } })).toEqual({
    kind: 'flight',
    fields: { fromTerminal: 'T3' },
  });
  expect(
    mergeTicketSuggestion({ kind: 'hotel', fields: { hotelName: 'Booked' } }, suggestion, date)
  ).toBeNull();
});
it('previews a recognized flight only after explicit selection and clears details without deleting the PNR', () => {
  function Editor() {
    const [activity, set] = useState({
      ...makeEmptyActivity(),
      title: booking.title,
      confirmationCode: booking.confirmationCode,
    });
    return (
      <>
        <TicketFieldsEditor
          activity={activity}
          onChange={(patch) => set({ ...activity, ...patch })}
        />
        <output>{JSON.stringify(activity.ticketDetails)}</output>
      </>
    );
  }
  render(<Editor />);
  fireEvent.click(screen.getByText(zh.ticketDetails.details));
  const picker = screen.getByLabelText(zh.ticketDetails.kind);
  expect(screen.queryByLabelText(zh.ticketDetails.field_from)).toBeNull();
  fireEvent.change(picker, { target: { value: 'flight' } });
  expect(screen.getByLabelText(zh.ticketDetails.field_flightNumber)).toHaveValue('CX489');
  expect(screen.getByLabelText(zh.ticketDetails.field_from)).toHaveValue('TPE');
  fireEvent.change(screen.getByLabelText(zh.ticketDetails.field_from), { target: { value: 'AB' } });
  expect(screen.getByLabelText(zh.ticketDetails.field_from)).toHaveAttribute(
    'aria-invalid',
    'true'
  );
  fireEvent.change(picker, { target: { value: 'hotel' } });
  expect(screen.queryByLabelText(zh.ticketDetails.field_from)).toBeNull();
  fireEvent.change(screen.getByLabelText(zh.ticketDetails.field_room), {
    target: { value: 'Twin' },
  });
  expect(screen.getByRole('status')).toHaveTextContent('Twin');
  fireEvent.change(picker, { target: { value: '' } });
  expect(screen.getByRole('status')).toHaveTextContent('null');
  expect(
    draftsToPayload([
      {
        ...makeEmptyActivity(),
        title: booking.title,
        confirmationCode: 'PRIVATE-CODE',
        ticketDetails: null,
      },
    ])[0]
  ).toMatchObject({ ticket_details: null, confirmation_code: 'PRIVATE-CODE' });
});
it('presents local times, highlights revisions and copies only the minimum Muse request when authorized', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const ticket: Ticket = {
    ...booking,
    ticketDetails: {
      kind: 'flight',
      fields: {
        fromCity: '台北',
        toCity: '香港',
        status: 'delayed',
        estimatedDeparture: '2026-12-20T11:05',
        seat: 'PRIVATE-SEAT',
        durationMinutes: '135',
      },
    },
  };
  const props = { ticket, tripId, dayLabel: date };
  const { rerender } = render(<TicketSummary {...props} />);
  expect(screen.getByText('台北 → 香港')).toBeVisible();
  expect(screen.getByText('10:45').tagName).toBe('DEL');
  expect(screen.getByText('11:05')).toBeVisible();
  expect(screen.getByText('預計延誤 20 分')).toBeVisible();
  expect(screen.getByText('2 小時 15 分')).toBeVisible();
  expect(screen.queryByText(zh.ticketDetails.muse)).toBeNull();
  rerender(<TicketSummary {...props} canSuggest />);
  fireEvent.click(screen.getByText(zh.ticketDetails.muse));
  fireEvent.click(screen.getByText(zh.ticketDetails.copyPrompt));
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  const request = writeText.mock.calls[0][0];
  for (const key of [
    tripId,
    ticket.activityId,
    date,
    'get_itinerary',
    'propose_itinerary_edits',
    'update.ticketDetails',
  ])
    expect(request).toContain(key);
  expect(request).not.toMatch(/PRIVATE|CX489|TPE|HKG/);
  expect(request).toContain(zh.ticketDetails.lookup_flight);
  rerender(<TicketSummary {...props} ticket={{ ...ticket, date: null }} canSuggest />);
  expect(screen.queryByText(zh.ticketDetails.muse)).toBeNull();
});
it('compares the original and lets reviewers omit or correct individual fields without editing the source', () => {
  const { container } = render(
    <form>
      <TicketReview
        suggestion={suggestion}
        previous={{ gate: 'A2' }}
        suffix=":0:1"
        pending={false}
      />
    </form>
  );
  expect(screen.getByText(/A2/)).toBeVisible();
  expect(screen.getByRole('link')).toHaveAttribute('href', source.url);
  fireEvent.click(screen.getByRole('checkbox', { name: zh.ticketDetails.field_fromTerminal }));
  fireEvent.change(screen.getByRole('textbox', { name: zh.ticketDetails.field_gate }), {
    target: { value: 'D7' },
  });
  expect(Object.fromEntries(new FormData(container.querySelector('form')!))).toEqual({
    'takeTicket:0:1:gate': 'on',
    'ticketValue:0:1:gate': 'D7',
  });
});
it('has all editable field labels and status keys in all Web locales', () => {
  for (const { ticketDetails: messages } of [en, zh, cn, jp]) {
    expect(Object.keys(messages).sort()).toEqual(Object.keys(zh.ticketDetails).sort());
    for (const kind of ['flight', 'hotel', 'car'] as const)
      for (const field of ticketFieldsFor(kind)) expect(messages).toHaveProperty('field_' + field);
  }
});
