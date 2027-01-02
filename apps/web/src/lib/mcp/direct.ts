// Direct writes and drafts share the same immutable request key. Only a write tool
// may execute its own request, never a draft that is awaiting a person's decision.
export function directResult(
  row: { tripId: string | null; proposal: { requestId: string } },
  status: string
) {
  if (status === 'applied' && row.tripId)
    return { tripId: row.tripId, requestId: row.proposal.requestId, status: 'applied' as const };
  if (status === 'conflict') return { error: 'RESOURCE_CHANGED' };
  if (status === 'expired') return { error: 'REQUEST_EXPIRED' };
  if (status === 'overlap') return { error: 'ITINERARY_OVERLAP' };
  if (status === 'routeInvalid') return { error: 'TRANSPORT_DETAILS_REQUIRED' };
  if (status === 'invalid') return { error: 'INVALID_ARGUMENTS' };
  return { error: 'WRITE_FAILED' };
}
export function operationIdentity(row: {
  _id: string;
  actorId: string;
  tripId: string;
  operationId: string;
}) {
  return { id: row._id, actorId: row.actorId, tripId: row.tripId, operationId: row.operationId };
}
