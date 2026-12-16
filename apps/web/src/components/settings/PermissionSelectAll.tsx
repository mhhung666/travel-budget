'use client';

import { useTranslations } from 'next-intl';
import type { TripScope } from '@/lib/mcp/access';

// This control has no form name. Only the individual acknowledgements are sent.
export function PermissionSelectAll({
  scopes,
  checked,
  onChange,
}: {
  scopes: TripScope[];
  checked: TripScope[];
  onChange: (next: TripScope[]) => void;
}) {
  const t = useTranslations('assistants.permissions');
  if (scopes.length < 2) return null;
  const count = scopes.filter((s) => checked.includes(s)).length;
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium">
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-primary"
        checked={count === scopes.length}
        ref={(input) => {
          if (input) input.indeterminate = count > 0 && count < scopes.length;
        }}
        onChange={(event) => onChange(event.target.checked ? scopes : [])}
      />
      {t('selectAll')}
      <span aria-live="polite" className="ms-auto shrink-0 tabular-nums">
        {count} / {scopes.length}
      </span>
    </label>
  );
}
