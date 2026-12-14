import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/client-s3', async (original) => ({
  ...(await original<typeof import('@aws-sdk/client-s3')>()),
  S3Client: class {
    send = mocks.send;
  },
}));
vi.mock('@/lib/env', () => ({
  getR2Config: () => ({
    endpoint: 'https://storage.invalid',
    receiptsBucket: 'private',
    avatarsBucket: 'public',
    accessKeyId: 'dummy',
    secretAccessKey: 'dummy',
  }),
}));
import { deleteObjects, deletePrefixPage, headObject, putObjectBytes } from '@/lib/storage';

describe('durable cleanup storage boundary', () => {
  beforeEach(() => mocks.send.mockReset());
  it('strict upload verification distinguishes a missing object from a storage outage', async () => {
    mocks.send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } });
    expect(await headObject('receipts', 'photo', { strict: true })).toBeNull();
    const outage = { $metadata: { httpStatusCode: 503 } };
    mocks.send.mockRejectedValueOnce(outage);
    await expect(headObject('receipts', 'photo', { strict: true })).rejects.toEqual(outage);
  });
  it('rejects partial S3 deletion errors even when HTTP succeeded', async () => {
    mocks.send.mockResolvedValue({ Errors: [{ Key: 'x', Code: 'AccessDenied' }] });
    await expect(deleteObjects('receipts', ['x'])).rejects.toThrow('incomplete');
  });
  it('deletes one page and reports more work instead of looping without a bound', async () => {
    mocks.send
      .mockResolvedValueOnce({ Contents: [{ Key: 'photos/trip/a' }], IsTruncated: true })
      .mockResolvedValueOnce({});
    expect(await deletePrefixPage('receipts', 'photos/trip/')).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[0][0].input).toMatchObject({
      Bucket: 'private',
      Prefix: 'photos/trip/',
      MaxKeys: 1000,
    });
    expect(mocks.send.mock.calls[1][0].input.Delete.Objects).toEqual([{ Key: 'photos/trip/a' }]);
  });
  it('treats an empty prefix as complete without issuing a delete', async () => {
    mocks.send.mockResolvedValueOnce({ Contents: [], IsTruncated: false });
    expect(await deletePrefixPage('receipts', 'photos/trip/')).toBe(true);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});

it('uses immutable, time-bounded PUTs for native attachments without changing photo writes', async () => {
  mocks.send.mockReset().mockResolvedValue({});
  const bytes = Buffer.from('sample');
  await putObjectBytes('receipts', 'receipts/key.jpg', 'image/jpeg', bytes, { immutable: true });
  const [command, options] = mocks.send.mock.calls[0];
  expect(command.input).toMatchObject({
    Bucket: 'private',
    Key: 'receipts/key.jpg',
    ContentType: 'image/jpeg',
    IfNoneMatch: '*',
    Body: bytes,
  });
  expect(options.abortSignal).toBeDefined();
  await putObjectBytes('receipts', 'photo.jpg', 'image/jpeg', bytes);
  expect(mocks.send.mock.calls[1][0].input).not.toHaveProperty('IfNoneMatch');
});
