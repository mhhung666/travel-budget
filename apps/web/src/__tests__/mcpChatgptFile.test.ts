// @vitest-environment node
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { downloadChatgptFile } from '@/lib/mcp/chatgptFile';
import { MAX_ATTACHMENT_BYTES } from '@/lib/mcp/attachmentSchemas';

const mocks = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }));
vi.mock('node:https', () => ({ get: mocks.get }));
vi.mock('node:dns', () => ({ lookup: mocks.lookup }));
const url = 'https://files.oaiusercontent.com/data/a?sig=secret';
beforeEach(() => vi.resetAllMocks());

function respond(
  chunks: Buffer[],
  headers: Record<string, string> = {},
  statusCode = 200,
  complete = true
) {
  const response = Object.assign(Readable.from(chunks), { statusCode, headers, complete });
  mocks.get.mockImplementationOnce((_url, _options, resolve) => {
    resolve(response);
    return new EventEmitter();
  });
  return response;
}

it.each([
  'http://files.oaiusercontent.com/a',
  'https://files.oaiusercontent.com.other.example/a',
  'https://oaiusercontent.com/a',
  'https://notoaiusercontent.com/a',
  'https://files.oaiusercontent.com:8443/a',
  'https://user:password@files.oaiusercontent.com/a',
  'https://files.oaiusercontent.com@localhost/a',
  'https://files.oaiusercontent.com/a#fragment',
  'https://files.oaiusercontent.com\\@other.example/a',
  'https://127.0.0.1/a',
  'https://[::1]/a',
])('rejects %s before any outbound request', async (raw) => {
  expect(await downloadChatgptFile(raw)).toEqual({ error: 'INVALID_ARGUMENTS' });
  expect(mocks.get).not.toHaveBeenCalled();
});
it('pins the checked public IPv4 for TLS, sends no authorization and requires a complete response', async () => {
  const first = Buffer.from('123');
  const second = Buffer.from('45');
  respond([first, second], { 'content-type': 'application/pdf', 'content-length': '5' });
  expect(await downloadChatgptFile(url)).toEqual({
    bytes: Buffer.concat([first, second]),
    mime: 'application/pdf',
  });
  const [target, options] = mocks.get.mock.calls[0];
  expect(target.href).toBe(url);
  expect(options.agent).toBe(false);
  expect(options.family).toBe(4);
  expect(options.headers).toEqual({ 'Accept-Encoding': 'identity' });
  expect(options.signal).toBeInstanceOf(AbortSignal);
  for (const address of [
    '127.0.0.1',
    '10.0.0.2',
    '100.64.0.1',
    '169.254.169.254',
    '172.18.0.1',
    '192.168.1.1',
    '::ffff:127.0.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '8.8.8.8',
  ]) {
    mocks.lookup.mockImplementationOnce((_name, _args, done) => done(null, address));
    const cb = vi.fn();
    options.lookup(target.hostname, {}, cb);
    if (address === '8.8.8.8') expect(cb).toHaveBeenCalledWith(null, address, 4);
    else expect(cb).toHaveBeenCalledWith(expect.any(Error), '', 4);
  }
});
it('never follows redirects or exposes the signed URL on failures', async () => {
  const redirect = respond([], { location: 'https://files.oaiusercontent.com/b' }, 302);
  expect(await downloadChatgptFile(url)).toEqual({ error: 'FILE_DOWNLOAD_FAILED' });
  expect(redirect.destroyed).toBe(true);
  expect(mocks.get).toHaveBeenCalledTimes(1);
  mocks.get.mockImplementationOnce(() => {
    throw new Error(url);
  });
  expect(await downloadChatgptFile(url)).toEqual({ error: 'FILE_DOWNLOAD_FAILED' });
});
it('enforces the byte limit before and during streaming, including chunked files', async () => {
  const large = respond([], { 'content-length': String(MAX_ATTACHMENT_BYTES + 1) });
  expect(await downloadChatgptFile(url)).toEqual({ error: 'INVALID_ATTACHMENT' });
  expect(large.destroyed).toBe(true);
  const chunked = respond([Buffer.alloc(MAX_ATTACHMENT_BYTES), Buffer.from('!')]);
  expect(await downloadChatgptFile(url)).toEqual({ error: 'INVALID_ATTACHMENT' });
  expect(chunked.destroyed).toBe(true);
});
it('rejects partial, compressed or truncated bodies', async () => {
  for (const headers of [
    { 'content-length': '10' },
    { 'content-encoding': 'gzip' },
    { 'content-range': 'bytes 0-2/10' },
  ] as Record<string, string>[]) {
    respond([Buffer.from('abc')], headers);
    expect(await downloadChatgptFile(url)).toEqual({ error: 'FILE_DOWNLOAD_FAILED' });
  }
  respond([Buffer.from('abc')], {}, 200, false);
  expect(await downloadChatgptFile(url)).toEqual({ error: 'FILE_DOWNLOAD_FAILED' });
});
