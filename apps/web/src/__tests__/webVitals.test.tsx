import { usePathname } from 'next/navigation';
import { render } from '@testing-library/react';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { beforeEach, expect, it, vi } from 'vitest';
import { WebVitals } from '@/components/WebVitals';

vi.mock('next/navigation', () => ({ usePathname: vi.fn(() => '/') }));
vi.mock('@vercel/speed-insights/next', () => ({ SpeedInsights: vi.fn(() => null) }));
vi.mock('@vercel/analytics/next', () => ({ Analytics: vi.fn(() => null) }));

beforeEach(() => {
  vi.mocked(SpeedInsights).mockClear();
  vi.mocked(Analytics).mockClear();
});

it.each(['/email-change', '/friend-invite'])('leaves monitoring scripts off %s', (pathname) => {
  vi.mocked(usePathname).mockReturnValueOnce(pathname);
  render(<WebVitals />);
  expect(Analytics).not.toHaveBeenCalled();
  expect(SpeedInsights).not.toHaveBeenCalled();
});

it('protects page views and custom events sent by the other monitoring script', () => {
  render(<WebVitals />);
  expect(Analytics).toHaveBeenCalledOnce();
  const { beforeSend } = vi.mocked(Analytics).mock.calls[0][0];
  const origin = 'https://example.test';
  for (const type of ['pageview', 'event'] as const) {
    const event = { type, url: origin + '/join/private-invite?redirect=private#hash' };
    expect(beforeSend?.(event)).toEqual({ type, url: origin + '/join' });
    expect(beforeSend?.({ type, url: origin + '/settings/account?redirect=secret' })).toEqual({
      type,
      url: origin + '/settings/account',
    });
    expect(beforeSend?.({ type, url: origin + '/unknown-token' })).toBeNull();
  }
});

it('preserves mobile vitals and route templates without sending login parameters or trip IDs', () => {
  render(<WebVitals />);
  expect(SpeedInsights).toHaveBeenCalledOnce();
  const { beforeSend } = vi.mocked(SpeedInsights).mock.calls[0][0];
  const origin = 'https://example.test';
  for (const [path, route, expected] of [
    ['/login?redirect=%2Foauth%2Fauthorize%3Fstate%3Dsecret#code', '/login', '/login'],
    ['/trips/123/expenses?member=42', '/trips/[id]/expenses', '/trips/[id]/expenses'],
    ['/map/share/private', '/map/share/[code]', '/map/share/[code]'],
    ['/settings?token=secret#email', undefined, '/settings'],
    ['/trips/123/expenses?member=42', undefined, '/trips'],
    ['/join/private-invite', undefined, '/join'],
    ['/?redirect=%2Ftrips%2F123', undefined, '/'],
  ]) {
    const event = { type: 'vital' as const, url: origin + path, route };
    expect(beforeSend?.(event)).toEqual({ ...event, url: origin + expected });
  }
});

it('redacts both fields when the SDK returns a raw or partly resolved path', () => {
  render(<WebVitals />);
  const { beforeSend } = vi.mocked(SpeedInsights).mock.lastCall![0];
  const origin = 'https://example.test';
  for (const [path, route, expected] of [
    ['/join/invite', '/join/invite', '/join'],
    ['/album/share/private', '/album/share/private', '/album'],
    ['/link-virtual/123/alice', '/link-virtual/[tripId]/alice', '/link-virtual'],
    ['/trips/123/expenses', '/trips/123/expenses', '/trips'],
    ['/settings/assistants/notes/private', '/settings/assistants/notes/private', '/settings'],
    ['/oauth/authorize?state=secret', '/oauth/authorize?state=secret', '/oauth/authorize'],
    ['/wrapped/share/private/2026', '/wrapped/share/[code]/[year]', '/wrapped/share/[code]/[year]'],
    [
      '/settings/assistants/activity/x/123',
      '/settings/assistants/activity/[source]/[id]',
      '/settings/assistants/activity/[source]/[id]',
    ],
  ]) {
    const event = { type: 'vital' as const, url: origin + path, route };
    expect(beforeSend?.(event)).toEqual({ ...event, route: expected, url: origin + expected });
  }
  for (const url of [origin + '/unknown-token', 'invalid-url', 'data:text/plain,private']) {
    expect(beforeSend?.({ type: 'vital', url })).toBeNull();
  }
});
