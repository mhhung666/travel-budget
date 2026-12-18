import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PublicMapView from '@/components/map/PublicMapView';
import type { PublicFootprints } from '@/lib/publicFootprints';

vi.mock('next/dynamic', () => ({
  default:
    () =>
    ({ mode }: { mode: string }) => <div data-testid="canvas">{mode}</div>,
}));
vi.mock('@/components/layout/LanguageSwitcher', () => ({ default: () => null }));

const point = { lat: 35.5, lon: 139.5 };
const data: PublicFootprints = {
  regional: true,
  years: [2025],
  destinations: [{ id: 'r0', years: [2025], point: { ...point, name: '', countryCode: 'JP' } }],
  heat: [{ ...point, weight: 2, year: 2025 }],
  totals: [{ ...point, weight: 2, year: null }],
  tripCounts: { total: 1, byYear: { 2025: 1 } },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('displays the link year, loads the coastline first and keeps private actions out', async () => {
  const request = vi.fn().mockResolvedValue(Response.json(data));
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();
  render(<PublicMapView code="sharing1" />);
  expect(await screen.findByTestId('canvas')).toHaveTextContent('footprints');
  expect(request).toHaveBeenCalledWith(
    expect.stringMatching(/^\/api\/public\/map\/sharing1\?_fresh=.+/),
    {
      cache: 'no-store',
      signal: expect.anything(),
    }
  );
  expect(screen.getByRole('heading')).toHaveTextContent('2025');
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.getByText('public.regional')).toBeInTheDocument();
  expect(screen.getByText(/share.cardTrips/)).toHaveTextContent('share.cardRegions');
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button')).toHaveLength(3);
  await user.click(screen.getByRole('button', { name: 'modeHeat' }));
  expect(screen.getByTestId('canvas')).toHaveTextContent('heat');
  await user.click(screen.getByRole('button', { name: 'modeCountries' }));
  expect(screen.getByTestId('canvas')).toHaveTextContent('countries');
});

it('lets the visitor retry a transient failure, then forgets the old map when the code changes', async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();
  const { rerender } = render(<PublicMapView code="sharing1" />);
  await user.click(await screen.findByRole('button', { name: 'retry' }));
  expect(await screen.findByTestId('canvas')).toBeInTheDocument();
  expect(request.mock.calls[0][0]).not.toBe(request.mock.calls[1][0]);
  rerender(<PublicMapView code="invalid2" />);
  expect(screen.queryByTestId('canvas')).not.toBeInTheDocument();
  expect(await screen.findByText('notFound')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'retry' })).not.toBeInTheDocument();
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
});

it('retains year filtering for legacy links and avoids country controls without country data', async () => {
  const request = vi
    .fn()
    .mockResolvedValue(Response.json({ ...data, destinations: [], regional: false }));
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();
  render(<PublicMapView code="legacy99" />);
  await screen.findByTestId('canvas');
  expect(screen.getByRole('button', { name: 'public.overview' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'modeCountries' })).not.toBeInTheDocument();
  expect(screen.queryByText('public.regional')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox'), '2025');
  expect(screen.getByRole('button', { name: 'modeHeat' })).toBeEnabled();
});
