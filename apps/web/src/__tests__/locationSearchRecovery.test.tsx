import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocationAutocomplete from '@/components/location/LocationAutocomplete';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const place = (name: string) => ({
  display_name: name,
  address: { city: name },
  lat: '35',
  lon: '139',
});
it('distinguishes network failure from no matches, retains the query and retries', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ok: true, json: async () => [place('Tokyo')] });
  vi.stubGlobal('fetch', fetchMock);
  render(<LocationAutocomplete value={null} onChange={vi.fn()} label="Destination" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Destination' }));
  const input = screen.getByPlaceholderText('searchPlaceholder');
  fireEvent.change(input, { target: { value: 'Tokyo' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('searchFailed');
  expect(screen.queryByText('noResults')).toBeNull();
  expect(input).toHaveValue('Tokyo');
  await user.click(screen.getByRole('button', { name: 'retry' }));
  await waitFor(() => expect(screen.getByRole('option')).toHaveTextContent('Tokyo'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not let an older response replace results for the latest query', async () => {
  let resolveOld!: (value: unknown) => void;
  const fetchMock = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    )
    .mockResolvedValue({ ok: true, json: async () => [place('Osaka')] });
  vi.stubGlobal('fetch', fetchMock);
  render(<LocationAutocomplete value={null} onChange={vi.fn()} label="Destination" />);
  fireEvent.click(screen.getByRole('combobox', { name: 'Destination' }));
  const input = screen.getByPlaceholderText('searchPlaceholder');
  fireEvent.change(input, { target: { value: 'Tokyo' } });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  fireEvent.change(input, { target: { value: 'Osaka' } });
  await waitFor(() => expect(screen.getByRole('option')).toHaveTextContent('Osaka'));
  resolveOld({ ok: true, json: async () => [place('Tokyo')] });
  await waitFor(() => expect(input).toHaveValue('Osaka'));
  expect(screen.getByRole('option')).toHaveTextContent('Osaka');
});

it('keeps the selected airport identity instead of assigning the enclosing city name', async () => {
  const change = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        {
          ...place('Centrair, Tokoname, Aichi'),
          osm_type: 'way',
          osm_id: 412,
          place_id: 9,
          type: 'aerodrome',
          category: 'aeroway',
          address: {
            city: 'Tokoname',
            country_code: 'jp',
            state: 'Aichi',
            'ISO3166-2-lvl4': 'JP-23',
          },
          namedetails: { 'name:zh-Hant': '中部國際機場', name: '中部国際空港' },
        },
      ],
    })
  );
  render(<LocationAutocomplete value={null} onChange={change} label="Airport" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Airport' }));
  fireEvent.change(screen.getByPlaceholderText('searchPlaceholder'), { target: { value: 'NGO' } });
  await user.click(await screen.findByRole('option'));
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({
      name: expect.not.stringMatching(/^Tokoname$/),
      country_code: 'JP',
      picker: expect.objectContaining({
        osm: 'way:412',
        kind: 'aerodrome',
        regionCode: 'JP-23',
        original: '中部国際空港',
        city: 'Tokoname',
      }),
    })
  );
});

it('can explicitly clear a saved day area without submitting the editor', async () => {
  const onChange = vi.fn();
  const onSubmit = vi.fn((event) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <LocationAutocomplete
        value={{ name: '曼谷', display_name: '曼谷', lat: 13.71, lon: 100.5 }}
        onChange={onChange}
        label="Area"
      />
    </form>
  );
  await userEvent.click(screen.getByRole('button', { name: 'clearSelection' }));
  expect(onChange).toHaveBeenCalledWith(null);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.getByRole('combobox', { name: 'Area' })).toHaveFocus();
});
