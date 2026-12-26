import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TicketUploader } from '@/components/trips/detail/ReceiptAttachments';
import ActivityFormDialog from '@/components/trips/detail/itinerary/ActivityFormDialog';
import { MAX_ITINERARY_ATTACHMENTS, MAX_ITINERARY_BYTES } from '@/lib/attachmentLimits';

const actions = vi.hoisted(() => ({
  createItineraryUploadUrl: vi.fn(),
  getItineraryAttachmentUrl: vi.fn(),
}));
vi.mock('@/actions', () => actions);
vi.mock('@/components/location/LocationAutocomplete', () => ({ default: () => null }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('@/lib/imageCompress', () => ({ compressImage: async (file: File) => file }));

const file = new File(['%PDF-1.7'], 'ticket.pdf', { type: 'application/pdf' });
const uploaded = { key: 'booking.pdf', content_type: file.type, size: file.size };
function selectFiles(...files: File[]) {
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files } });
}

beforeEach(() => {
  actions.createItineraryUploadUrl.mockResolvedValue({
    success: true,
    data: { key: uploaded.key, uploadUrl: '/put' },
  });
  actions.getItineraryAttachmentUrl.mockResolvedValue({ success: true, data: { url: '/read' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('member ticket attachments', () => {
  it('offers the next day without expanding options and keeps collapsed booking data', async () => {
    const submit = vi.fn().mockResolvedValue(undefined);
    render(<ActivityFormDialog open onClose={vi.fn()} onSubmit={submit} tripId="trip" />);
    expect(screen.queryByRole('combobox', { name: 'endsOn' })).toBeNull();
    fireEvent.change(screen.getByLabelText('activityTitle'), { target: { value: 'Red eye' } });
    fireEvent.change(screen.getByLabelText('startTime'), { target: { value: '23:55' } });
    fireEvent.change(screen.getByLabelText('endTime'), { target: { value: '02:15' } });
    fireEvent.click(screen.getByRole('button', { name: 'suggestNextDay' }));
    const more = screen.getByRole('button', { name: 'moreOptions' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    fireEvent.change(screen.getByLabelText('confirmationCode'), { target: { value: 'RES-123' } });
    fireEvent.click(more);
    expect(screen.getByLabelText('confirmationCode')).not.toBeVisible();
    expect(screen.getByRole('combobox', { name: 'endsOn' })).toHaveTextContent('nextDay');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Red eye',
          time: '23:55',
          end_time: '02:15',
          end_day_offset: 1,
          confirmation_code: 'RES-123',
        })
      )
    );
  });

  it('waits for the upload and keeps the latest title when saving the activity', async () => {
    const put = Promise.withResolvers<Response>();
    const fetch = vi.fn(() => put.promise);
    vi.stubGlobal('fetch', fetch);
    const submit = vi.fn().mockResolvedValue(undefined);
    render(<ActivityFormDialog open onClose={vi.fn()} onSubmit={submit} tripId="trip" />);
    const title = screen.getByLabelText('activityTitle');
    fireEvent.change(title, { target: { value: 'Flight' } });
    expect(screen.queryByRole('button', { name: 'ticketAdd' })).toBeNull();
    const more = screen.getByRole('button', { name: 'moreOptions' });
    fireEvent.click(more);
    const add = screen.getByRole('button', { name: 'ticketAdd' });
    expect(add).toHaveAccessibleDescription('ticketLimits');
    expect(add).toHaveTextContent('ticketAdd');
    expect(document.querySelector('input[type=file]')).toHaveAttribute(
      'accept',
      'image/jpeg,image/png,image/webp,application/pdf'
    );
    selectFiles(file);
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/put',
        expect.objectContaining({ method: 'PUT', body: file })
      )
    );
    expect(actions.createItineraryUploadUrl).toHaveBeenCalledWith('trip', file.type, file.size);
    const busy = screen.getAllByRole('button', { name: 'ticketUploading' });
    expect(busy).toHaveLength(2);
    expect(more).toBeDisabled();
    for (const button of busy) expect(button).toBeDisabled();
    fireEvent.change(title, { target: { value: 'BR198' } });
    expect(submit).not.toHaveBeenCalled();
    await act(async () => put.resolve(new Response(null, { status: 200 })));
    expect(await screen.findByRole('button', { name: 'ticketRemove' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'BR198', attachments: [uploaded] })
      )
    );
  });

  it('requests a new member-only PDF preview on retry and uses ticket labels for removal', async () => {
    actions.getItineraryAttachmentUrl.mockRejectedValueOnce(new Error('offline'));
    const change = vi.fn();
    render(<TicketUploader tripId="trip" value={[uploaded]} onChange={change} />);
    expect(actions.getItineraryAttachmentUrl).not.toHaveBeenCalled();
    const view = screen.getByRole('button', { name: 'ticketView' });
    fireEvent.click(view);
    expect(await screen.findByRole('alert')).toHaveTextContent('openFailed');
    fireEvent.click(view);
    expect(await screen.findByTitle('tickets')).toHaveAttribute('src', '/read');
    expect(actions.getItineraryAttachmentUrl).toHaveBeenLastCalledWith('trip', uploaded.key);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'ticketRemove' }));
    expect(change).toHaveBeenCalledWith([]);
  });

  it('rejects invalid types, oversized PDFs and too many files before requesting upload URLs', () => {
    const change = vi.fn();
    render(<TicketUploader tripId="trip" value={[]} onChange={change} />);
    const large = new File(['pdf'], 'too-large.pdf', { type: file.type });
    Object.defineProperty(large, 'size', { value: MAX_ITINERARY_BYTES + 1 });
    for (const files of [
      [new File(['txt'], 'a.txt', { type: 'text/plain' })],
      [large],
      Array(MAX_ITINERARY_ATTACHMENTS + 1).fill(file),
    ]) {
      selectFiles(...files);
      expect(screen.getByRole('alert')).toHaveTextContent('ticketLimitError');
    }
    expect(actions.createItineraryUploadUrl).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it('reports a failed upload, releases the pending state and ignores a late result after cancellation', async () => {
    const put = Promise.withResolvers<Response>();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockReturnValueOnce(put.promise);
    vi.stubGlobal('fetch', fetch);
    const change = vi.fn();
    const pending = vi.fn();
    const { unmount } = render(
      <TicketUploader tripId="trip" value={[]} onChange={change} onUploadingChange={pending} />
    );
    selectFiles(file);
    expect(await screen.findByRole('alert')).toHaveTextContent('ticketUploadError');
    expect(pending).toHaveBeenLastCalledWith(false);
    selectFiles(file);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(pending).toHaveBeenLastCalledWith(true);
    unmount();
    expect(pending).toHaveBeenLastCalledWith(false);
    await act(async () => put.resolve(new Response(null, { status: 200 })));
    expect(change).not.toHaveBeenCalled();
  });
});
