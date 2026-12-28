import { act } from '@testing-library/react';
import { vi } from 'vitest';

export function stubBuildChannels() {
  const channels: Channel[] = [];
  class Channel {
    port1 = { onmessage: null as ((event: { data: unknown }) => void) | null, close: vi.fn() };
    port2 = { close: vi.fn() };
    constructor() {
      channels.push(this);
    }
    reply(data: unknown) {
      act(() => this.port1.onmessage?.({ data }));
    }
  }
  vi.stubGlobal('MessageChannel', Channel);
  return channels;
}
