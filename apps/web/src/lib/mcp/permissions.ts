import { prerequisites, tripScopes, type TripScope } from './access';

export type Level = 'off' | 'read' | 'draft' | 'direct';
type Feature = {
  name: string;
  read?: TripScope;
  draft?: TripScope;
};
export const features: Feature[] = [
  { name: 'itinerary', read: 'itinerary:read', draft: 'itinerary:draft' },
  { name: 'budget', read: 'budget:read', draft: 'budget:draft' },
  { name: 'members', read: 'members:read', draft: 'members:draft' },
  { name: 'expenses', read: 'expenses:read', draft: 'expenses:draft' },
  { name: 'settlement', read: 'settlement:read' },
  { name: 'repayment', draft: 'repayment:draft' },
];

export function levelFor(feature: Feature, scopes: TripScope[]): Level {
  if (feature.draft && scopes.includes(feature.draft)) return 'draft';
  if (feature.read && scopes.includes(feature.read)) return 'read';
  return 'off';
}

// Never silently add a prerequisite from another feature. In particular, a new
// expense proposal needs names, but does not grant access to expense history.
export function changeLevel(
  current: TripScope[],
  allowed: readonly string[],
  feature: Feature,
  level: Level
): TripScope[] | null {
  if (level === 'direct') return null;
  const next = current.filter((s) => s !== feature.read && s !== feature.draft);
  if (level !== 'off') {
    const scope = feature[level];
    if (!scope || !allowed.includes(scope)) return null;
    next.push(scope);
    const required = prerequisites[scope];
    if (required && required === feature.read && allowed.includes(required)) next.push(required);
    if (required && !next.includes(required)) return null;
    if (scope === 'expenses:draft' && current.includes('expenses:read')) next.push('expenses:read');
  }
  const enabled = (s: TripScope): boolean =>
    next.includes(s) && allowed.includes(s) && (!prerequisites[s] || enabled(prerequisites[s]));
  return tripScopes.filter(enabled);
}
