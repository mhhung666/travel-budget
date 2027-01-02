import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocationAutocomplete from '@/components/location/LocationAutocomplete';
import {
  ActivityCard,
  makeEmptyActivity,
} from '@/components/trips/detail/itinerary/ActivityListEditor';

vi.mock('@/components/trips/detail/ReceiptAttachments', () => ({ TicketUploader: () => null }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock('@/actions/placeSearch.actions', () => ({ searchLocations: lookup }));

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
  lookup.mockReset();
  vi.unstubAllGlobals();
});

const place = (name: string) => ({ name, display_name: name, lat: 35, lon: 139 });
const result = (name: string) => ({ success: true, data: { places: [place(name)] } });

it('selects a directory airport by code without showing provider attribution or a stale country', async () => {
  const airport = {
    ...place('香港國際機場'),
    display_name: '香港國際機場 (HKG), Hong Kong, HK',
    country: '中國',
    country_code: 'CN',
    place: {
      name: '香港國際機場',
      type: 'airport',
      id: 'iata:HKG',
      countryCode: 'HK',
      city: { name: '香港' },
    },
  };
  lookup.mockResolvedValueOnce({ success: true, data: { source: 'airports', places: [airport] } });
  const onChange = vi.fn();
  render(<LocationAutocomplete value={null} onChange={onChange} label="Arrival" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Arrival' }));
  await user.keyboard('HKG{Enter}');
  const option = await screen.findByRole('option');
  expect(option).toHaveTextContent('HKG');
  expect(option).not.toHaveTextContent('中國');
  expect(screen.getByText('airportDirectory')).toBeVisible();
  expect(screen.queryByText(/OpenStreetMap/)).toBeNull();
  await user.click(option);
  expect(onChange).toHaveBeenCalledWith(airport);
});

it('offers verified areas only in day settings and accepts an explicit keyboard selection', async () => {
  const option = {
    ...place('東港鎮'),
    lat: 22.465,
    lon: 120.4383,
    place: {
      id: 'tw:10013030',
      type: 'town',
      name: '東港鎮',
      countryCode: 'TW',
      admin1: { name: '屏東縣' },
    },
  };
  lookup.mockResolvedValueOnce({ success: true, data: { places: [option] } });
  const change = vi.fn();
  render(<LocationAutocomplete dayArea value={null} onChange={change} label="Day" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Day' }));
  const input = screen.getByRole('textbox', { name: 'searchLocation' });
  expect(input).toHaveAttribute('placeholder', 'areaExample');
  expect(input).toHaveFocus();
  expect(screen.getByRole('button', { name: 'areaCatalogue' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(screen.queryByRole('textbox', { name: 'cityFilter' })).toBeNull();
  expect(screen.getByText('catalogueHint')).toBeInTheDocument();
  await user.keyboard('東港');
  expect(lookup).not.toHaveBeenCalled();
  await user.keyboard('{Enter}');
  expect(lookup).toHaveBeenCalledWith({
    query: '東港',
    locale: expect.any(String),
    catalogue: true,
  });
  const row = await screen.findByRole('option');
  expect(row).toHaveTextContent('東港鎮');
  expect(row).toHaveTextContent('屏東縣 · TW');
  expect(change).not.toHaveBeenCalled();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(change).toHaveBeenCalledWith(option);
  expect(screen.queryByRole('option')).toBeNull();
});

it('retains a district as a searchable result but disallows it as an overnight municipality', async () => {
  const district = {
    ...place('灣仔'),
    place: { id: 'hk:wan-chai', type: 'district', name: '灣仔' },
  };
  lookup.mockResolvedValueOnce({ success: true, data: { places: [district] } });
  const change = vi.fn();
  render(<LocationAutocomplete dayArea value={null} onChange={change} label="Day" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Day' }));
  await user.keyboard('灣仔{Enter}');
  const row = await screen.findByRole('option');
  expect(row).toHaveAttribute('aria-disabled', 'true');
  expect(row).toHaveTextContent('stayAreaOnly');
  await user.click(row);
  await user.keyboard('{Enter}');
  expect(change).not.toHaveBeenCalled();
});
it('keeps the query across directory and map modes without leaking it or accepting stale results', async () => {
  let finish!: (v: unknown) => void;
  lookup
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValueOnce(result('地圖選點'));
  render(<LocationAutocomplete dayArea value={null} onChange={vi.fn()} label="Day" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Day' }));
  await user.keyboard('大鵬灣{Enter}');
  await user.click(screen.getByRole('button', { name: 'mapSearch' }));
  expect(screen.getByRole('textbox', { name: 'searchLocation' })).toHaveValue('大鵬灣');
  expect(screen.getByRole('textbox', { name: 'cityFilter' })).toBeInTheDocument();
  expect(lookup).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(lookup).toHaveBeenLastCalledWith({ query: '大鵬灣', locale: expect.any(String) });
  expect(await screen.findByRole('option')).toHaveTextContent('地圖選點');
  finish(result('已過期的目錄選點'));
  await waitFor(() => expect(screen.getByRole('option')).toHaveTextContent('地圖選點'));
  await user.click(screen.getByRole('button', { name: 'areaCatalogue' }));
  expect(screen.queryByRole('option')).toBeNull();
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('requires an explicit search, never submits the activity and retries without losing the city', async () => {
  lookup.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result('Chengdu'));
  const submit = vi.fn((e) => e.preventDefault());
  const change = vi.fn();
  render(
    <form onSubmit={submit}>
      <LocationAutocomplete value={null} onChange={change} label="Destination" />
    </form>
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Destination' }));
  expect(screen.queryByRole('button', { name: 'areaCatalogue' })).toBeNull();
  const input = screen.getByRole('textbox', { name: 'searchLocation' });
  const city = screen.getByRole('textbox', { name: 'cityFilter' });
  expect(city).toHaveAttribute('placeholder', 'cityExample');
  expect(input).toHaveAttribute('placeholder', 'searchPlaceholder');
  await user.type(input, '华尔道夫酒店');
  await user.type(city, '成都');
  expect(lookup).not.toHaveBeenCalled();
  fireEvent.keyDown(city, { key: 'Enter', isComposing: true });
  expect(lookup).not.toHaveBeenCalled();
  await user.keyboard('{Enter}');
  expect(lookup).toHaveBeenCalledWith({
    query: '华尔道夫酒店',
    city: '成都',
    locale: expect.any(String),
  });
  expect(await screen.findByRole('alert')).toHaveTextContent('searchFailed');
  expect(screen.queryByText('noResults')).toBeNull();
  expect(input).toHaveValue('华尔道夫酒店');
  expect(city).toHaveValue('成都');
  await user.click(screen.getByRole('button', { name: 'retry' }));
  expect(await screen.findByRole('option')).toHaveTextContent('Chengdu');
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('clears old matches immediately and drops responses after a city change or close', async () => {
  let resolveOld!: (v: unknown) => void;
  lookup
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    )
    .mockResolvedValueOnce({ success: true, data: { places: [], city: '成都' } });
  render(<LocationAutocomplete value={null} onChange={vi.fn()} label="Destination" />);
  const user = userEvent.setup();
  const open = screen.getByRole('combobox', { name: 'Destination' });
  await user.click(open);
  const input = screen.getByRole('textbox', { name: 'searchLocation' });
  await user.type(input, '华尔道夫酒店{Enter}');
  await user.type(screen.getByRole('textbox', { name: 'cityFilter' }), '成都{Enter}');
  expect(await screen.findByText('noCityResults')).toBeInTheDocument();
  resolveOld(result('北京'));
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
  expect(screen.getByText('noCityResults')).toBeInTheDocument();
  await user.clear(input);
  expect(screen.queryByText('noCityResults')).toBeNull();
  lookup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  await user.type(input, 'Hotel{Enter}{Escape}');
  resolveOld(result('北京'));
  await user.click(open);
  expect(screen.queryByRole('option')).toBeNull();
});

it('shows the untruncated address and city before selection, including on the saved selection', async () => {
  const change = vi.fn();
  const airport = {
    ...place('中部國際機場'),
    display_name: 'Centrair, Tokoname, Aichi',
    country_code: 'JP',
    picker: {
      osm: 'way:412',
      kind: 'aerodrome',
      regionCode: 'JP-23',
      original: '中部国際空港',
      city: 'Tokoname',
    },
  };
  lookup.mockResolvedValue({ success: true, data: { places: [airport, place('second')] } });
  const { rerender } = render(
    <LocationAutocomplete value={null} onChange={change} label="Airport" />
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Airport' }));
  await user.type(screen.getByRole('textbox', { name: 'searchLocation' }), 'NGO{Enter}');
  expect(screen.getByText('Tokoname')).toBeVisible();
  expect(screen.getByText(airport.display_name)).not.toHaveClass('truncate');
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Enter}');
  expect(change).toHaveBeenCalledWith(airport);
  expect(screen.queryByRole('option')).toBeNull();
  rerender(<LocationAutocomplete value={airport} onChange={change} label="Airport" />);
  expect(screen.getByRole('combobox', { name: 'Airport' })).toHaveTextContent('Tokoname');
});

it('displays a throttled search separately from no matches without automatic retries', async () => {
  lookup
    .mockResolvedValueOnce({ success: false, code: 'RATE_LIMITED' })
    .mockResolvedValueOnce({ success: true, data: { places: [] } });
  render(<LocationAutocomplete value={null} onChange={vi.fn()} label="Place" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox'));
  await user.type(screen.getByRole('textbox', { name: 'searchLocation' }), 'coffee');
  await user.click(screen.getByRole('button', { name: 'search' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('rateLimited');
  expect(lookup).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: 'retry' }));
  expect(await screen.findByText('noResults')).toBeInTheDocument();
});

it('replaces earlier text only when a user explicitly picks or clears an activity location', async () => {
  const change = vi.fn();
  const activity = { ...makeEmptyActivity(), title: 'Dinner', locationName: 'Beijing' };
  const { rerender } = render(<ActivityCard tripId="trip" activity={activity} onChange={change} />);
  fireEvent.change(screen.getByLabelText('activityTitle'), { target: { value: 'Lunch' } });
  expect(change).toHaveBeenLastCalledWith({ title: 'Lunch' });
  fireEvent.change(screen.getByLabelText('startTime'), { target: { value: '12:00' } });
  expect(change.mock.calls.at(-1)?.[0]).not.toHaveProperty('locationName');
  lookup.mockResolvedValueOnce(result('Chengdu'));
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'locationLabel' }));
  await user.type(screen.getByRole('textbox', { name: 'searchLocation' }), 'Hotel{Enter}');
  await user.click(await screen.findByRole('option', { name: /Chengdu/ }));
  expect(change).toHaveBeenLastCalledWith({ location: place('Chengdu'), locationName: '' });
  rerender(
    <ActivityCard
      tripId="trip"
      activity={{ ...activity, location: place('Chengdu') }}
      onChange={change}
    />
  );
  await user.click(screen.getByRole('button', { name: 'clearSelection' }));
  expect(change).toHaveBeenLastCalledWith({ location: null, locationName: '' });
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
