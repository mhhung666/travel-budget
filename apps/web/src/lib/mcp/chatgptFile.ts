import { lookup } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIPv4, type LookupFunction } from 'node:net';
import { MAX_ATTACHMENT_BYTES } from './attachmentSchemas';

const excluded = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  excluded.addSubnet(network, prefix);

// Validate the address used by the socket itself. No second resolution, IPv6 fallback,
// shared agent, redirects, credentials, cookies, or automatic decompression.
const publicLookup: LookupFunction = (host, _options, callback) => {
  lookup(host, { family: 4 }, (error, address) => {
    if (error || !isIPv4(address) || excluded.check(address))
      return callback(new Error('File origin unavailable'), '', 4);
    callback(null, address, 4);
  });
};

export function chatgptFileUrl(raw: string): URL | null {
  if (
    /[\s\\#]/.test(raw) ||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+oaiusercontent\.com(?::443)?\//i.test(
      raw
    )
  )
    return null;
  const url = URL.parse(raw);
  return url && url.hostname.endsWith('.oaiusercontent.com') ? url : null;
}

export async function downloadChatgptFile(raw: string) {
  const url = chatgptFileUrl(raw);
  if (!url) return { error: 'INVALID_ARGUMENTS' } as const;
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(
        url,
        {
          agent: false,
          family: 4,
          lookup: publicLookup,
          signal: AbortSignal.timeout(12_000),
          headers: { 'Accept-Encoding': 'identity' },
        },
        resolve
      ).on('error', reject);
    });
    try {
      const { headers } = response;
      if (
        response.statusCode !== 200 ||
        (headers['content-encoding'] && headers['content-encoding'] !== 'identity') ||
        headers['content-range']
      )
        return { error: 'FILE_DOWNLOAD_FAILED' } as const;
      const length = headers['content-length'];
      if (
        length !== undefined &&
        (!/^\d+$/.test(length) || Number(length) > MAX_ATTACHMENT_BYTES || !Number(length))
      )
        return { error: 'INVALID_ATTACHMENT' } as const;
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of response) {
        size += chunk.length;
        if (size > MAX_ATTACHMENT_BYTES) return { error: 'INVALID_ATTACHMENT' } as const;
        chunks.push(chunk);
      }
      if (!response.complete || (length !== undefined && Number(length) !== size))
        return { error: 'FILE_DOWNLOAD_FAILED' } as const;
      return { bytes: Buffer.concat(chunks, size), mime: headers['content-type'] };
    } finally {
      response.destroy();
    }
  } catch {
    // Signed URLs and transport errors must never reach the tool response or logs.
    return { error: 'FILE_DOWNLOAD_FAILED' } as const;
  }
}
