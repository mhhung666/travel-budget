import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type Svg from 'react-native-svg';
import { exportPostcard } from './exportPostcard';

const mock = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  available: vi.fn(),
  share: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: mock.platform }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: mock.available, shareAsync: mock.share }));
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    exists = true;
    uri: string;
    delete = mock.remove;
    write = mock.write;
    constructor(root: string, name: string) {
      this.uri = root + '/' + name;
    }
  },
}));

const draw = vi.fn((callback: (png: string) => void) => callback('iVBORw0KGgo='));
const svg = { toDataURL: draw } as unknown as Svg;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mock.available.mockResolvedValue(true);
  mock.platform.OS = 'ios';
});
afterEach(() => {
  vi.useRealTimers();
});

it('exports only the rendered PNG at native view bounds on iOS', async () => {
  await exportPostcard(svg, '<svg/>', 2025, 'Postcard');
  expect(draw).toHaveBeenCalledWith(expect.any(Function), undefined);
  expect(mock.write).toHaveBeenCalledWith('iVBORw0KGgo=', { encoding: 'base64' });
  expect(mock.share).toHaveBeenCalledWith(
    expect.stringMatching(/^file:\/\/\/cache\/travel-budget-2025-\d+\.png$/),
    {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle: 'Postcard',
    }
  );
  expect(mock.remove).toHaveBeenCalledTimes(1);
});
it('keeps an Android file readable after chooser handoff, then removes it', async () => {
  mock.platform.OS = 'android';
  await exportPostcard(svg, '<svg/>', 2025, 'Postcard');
  expect(draw).toHaveBeenCalledWith(expect.any(Function), { width: 1200, height: 1400 });
  expect(mock.remove).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(mock.remove).toHaveBeenCalledTimes(1);
});
it('cleans up failed shares and does not hand off invalid or missing artwork', async () => {
  mock.share.mockRejectedValueOnce(new Error('Canceled'));
  await expect(exportPostcard(svg, '', 2025, 'Postcard')).rejects.toThrow('Canceled');
  expect(mock.remove).toHaveBeenCalledTimes(1);
  draw.mockImplementationOnce((cb) => cb(''));
  await expect(exportPostcard(svg, '', 2025, 'Postcard')).rejects.toThrow('Missing PNG');
  mock.available.mockResolvedValue(false);
  await expect(exportPostcard(svg, '', 2025, 'Postcard')).rejects.toThrow('No file sheet');
  expect(mock.share).toHaveBeenCalledTimes(1);
});
it('allows a retry if the native renderer never calls back', async () => {
  draw.mockImplementationOnce(() => {});
  const rejected = expect(exportPostcard(svg, '', 2025, 'Postcard')).rejects.toThrow('timeout');
  await vi.advanceTimersByTimeAsync(10_000);
  await rejected;
  expect(mock.write).not.toHaveBeenCalled();
});
