import { prerequisites, tripScopes, type TripScope } from './access';

export function enabledScopes(selected: TripScope[], allowed: readonly string[] = tripScopes) {
  const enabled = (s: TripScope): boolean =>
    selected.includes(s) && allowed.includes(s) && (prerequisites[s]?.every(enabled) ?? true);
  return tripScopes.filter(enabled);
}

export function ledgerLabels(
  kind: 'expenses' | 'repayment',
  requiredScope?: string | readonly string[]
) {
  if (kind === 'repayment')
    return { feature: 'repayment', review: 'reviewRepayment', hint: 'repaymentHint' };
  const scopes =
    typeof requiredScope === 'string'
      ? [requiredScope]
      : Array.isArray(requiredScope)
        ? requiredScope
        : [];
  if (scopes.includes('expenses:delete'))
    return { feature: 'expenseDelete', review: 'reviewExpenseDelete', hint: 'expenseDeleteHint' };
  if (scopes.includes('expenses:edit') && scopes.includes('expenses:attach'))
    return {
      feature: 'expenseReceipts',
      review: 'reviewExpenseReceipts',
      hint: 'expenseReceiptsHint',
    };
  if (scopes.includes('expenses:edit'))
    return { feature: 'expenseUpdate', review: 'reviewExpenseUpdate', hint: 'expenseUpdateHint' };
  return { feature: 'expenses', review: 'reviewExpense', hint: 'expenseHint' };
}

export type Level = 'off' | 'read' | 'draft' | 'direct';
type Feature = {
  name: string;
  read?: TripScope;
  draft?: TripScope;
  direct?: TripScope;
};
export const features: Feature[] = [
  {
    name: 'itinerary',
    read: 'itinerary:read',
    draft: 'itinerary:draft',
    direct: 'itinerary:write',
  },
  { name: 'budget', read: 'budget:read', draft: 'budget:draft', direct: 'budget:write' },
  { name: 'members', read: 'members:read', draft: 'members:draft', direct: 'members:write' },
  { name: 'expenses', read: 'expenses:read', draft: 'expenses:draft', direct: 'expenses:write' },
  { name: 'settlement', read: 'settlement:read' },
  { name: 'repayment', draft: 'repayment:draft', direct: 'repayment:write' },
  { name: 'tripCreate', draft: 'trip-create:draft', direct: 'trip-create:write' },
  {
    name: 'tripSettings',
    read: 'trip-settings:read',
    draft: 'trip-settings:draft',
    direct: 'trip-settings:write',
  },
  {
    name: 'checklists',
    read: 'checklists:read',
    draft: 'checklists:draft',
    direct: 'checklists:write',
  },
  {
    name: 'notes',
    read: 'notes:read',
    draft: 'notes:draft',
    direct: 'notes:write',
  },
];

export function levelFor(feature: Feature, scopes: TripScope[]): Level {
  if (feature.direct && scopes.includes(feature.direct)) return 'direct';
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
  const next = current.filter(
    (s) => s !== feature.read && s !== feature.draft && s !== feature.direct
  );
  if (level !== 'off') {
    const scope = feature[level];
    if (!scope || !allowed.includes(scope)) return null;
    next.push(scope);
    if (level === 'direct') {
      if (!feature.draft || !allowed.includes(feature.draft)) return null;
      next.push(feature.draft);
    }
    if (
      level !== 'read' &&
      feature.read &&
      (feature.read !== 'expenses:read' || current.includes(feature.read))
    )
      next.push(feature.read);
  }
  const result = enabledScopes(next, allowed);
  return levelFor(feature, result) === level ? result : null;
}

export const presets = ['presetRead', 'presetDraft', 'presetFull'] as const;
export type Preset = (typeof presets)[number];
export type PermissionGroup = {
  name: string;
  allowed: readonly string[];
  scopes: TripScope[];
  acknowledged?: TripScope[];
};

export function presetScopes(preset: Preset, allowed: readonly string[]) {
  return enabledScopes(
    tripScopes.filter(
      (scope) =>
        preset === 'presetFull' ||
        scope.endsWith(':read') ||
        (preset === 'presetDraft' && scope.endsWith(':draft'))
    ),
    allowed
  );
}

export function selectionSummary(groups: PermissionGroup[]) {
  if (!groups.some((g) => g.scopes.length)) return 'basicOnly';
  return (
    presets.find((preset) =>
      groups.every((g) => {
        const next = presetScopes(preset, g.allowed);
        return next.length === g.scopes.length && next.every((s) => g.scopes.includes(s));
      })
    ) ?? 'custom'
  );
}
