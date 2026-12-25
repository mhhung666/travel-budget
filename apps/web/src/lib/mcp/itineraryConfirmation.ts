import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { getEnv } from '@/lib/env';
import type { ItineraryEdits } from './itineraryEdits';
import type { ItineraryProposal } from './itineraryProposal';

type Proposal = ItineraryEdits | ItineraryProposal;

function activities(input: Proposal) {
  if ('edits' in input)
    return input.edits.flatMap((d) => d.changes.filter((c) => c.kind !== 'delete'));
  return input.days.flatMap((d) => (d.kind === 'append' ? d.activities : []));
}

// Only reject clearly labelled codes. Do not guess which flight numbers,
// seats, or other plain text should be moved, or alter historical notes.
export function hasMisplacedCode(input: Proposal) {
  const label =
    /(?:\bPNR\b|booking (?:reference|code)|confirmation (?:number|code)|redemption code|訂位代碼|訂位編號|確認碼|兌換碼|订位代码|订位编号|订票代码|确认码|兑换码|予約番号|引換コード)\s*[:：=#]\s*[A-Za-z0-9][A-Za-z0-9-]{3,}/i;
  const titles =
    'edits' in input
      ? input.edits.map((d) => d.dayTitle)
      : input.days.map((d) => (d.kind === 'append' ? d.dayTitle : undefined));
  return (
    titles.some((t) => t && label.test(t)) ||
    activities(input).some((a) =>
      [
        a.title,
        a.locationName,
        'note' in a ? a.note : undefined,
        ...('ticketDetails' in a && a.ticketDetails ? Object.values(a.ticketDetails.fields) : []),
      ].some((text) => text && label.test(text))
    )
  );
}

// Keep a reversible value only for the review and identical-request check.
// Scope the authenticated ciphertext to the draft and its immutable proposal order.
export function transformDraftCodes<T extends Proposal>(
  input: T,
  draftId: string,
  mode: 'seal' | 'open'
): T {
  if (!activities(input).some((a) => a.confirmationCode !== undefined)) return input;
  const result = structuredClone(input);
  const key = createHmac('sha256', getEnv().JWT_SECRET)
    .update('mcp-itinerary-confirmation-v1')
    .digest();
  for (const [index, item] of activities(result).entries()) {
    if (item.confirmationCode === undefined) continue;
    const aad = Buffer.from(JSON.stringify([draftId, index]));
    if (mode === 'seal') {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad);
      const bytes = Buffer.concat([cipher.update(item.confirmationCode, 'utf8'), cipher.final()]);
      item.confirmationCode = Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64url');
    } else {
      const blob = Buffer.from(item.confirmationCode, 'base64url');
      const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
      cipher.setAAD(aad);
      cipher.setAuthTag(blob.subarray(12, 28));
      item.confirmationCode = Buffer.concat([
        cipher.update(blob.subarray(28)),
        cipher.final(),
      ]).toString('utf8');
    }
  }
  return result;
}
