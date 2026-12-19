'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Eye, ListChecks, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  prerequisites,
  requiresAcknowledgement,
  scopeLabels,
  type TripScope,
} from '@/lib/mcp/access';
import { PermissionSelectAll } from './PermissionSelectAll';
import { enabledScopes, presets, presetScopes, selectionSummary } from '@/lib/mcp/permissions';

const icons = { presetRead: Eye, presetDraft: ListChecks, presetFull: ShieldCheck };

export function PermissionPresets({
  scopes,
  allowed,
  acknowledged,
  apply,
  restore,
}: {
  scopes: TripScope[];
  allowed: string[];
  acknowledged: TripScope[];
  apply: (values: TripScope[]) => void;
  restore?: () => void;
}) {
  const t = useTranslations('assistants.permissions');
  const labels = useTranslations('assistants');
  const [confirming, setConfirming] = useState(false);
  const [checked, setChecked] = useState<TripScope[]>([]);
  const summary = selectionSummary(scopes, allowed);
  const full = presetScopes('presetFull', allowed);
  const confirmations = full.filter((s) => requiresAcknowledgement(s) && !acknowledged.includes(s));
  // Only add the operations explicitly confirmed in this dialog. Removing an
  // edit permission also removes the corresponding delete permission.
  const pendingScopes = enabledScopes(
    full.filter((s) => !confirmations.includes(s) || checked.includes(s))
  );
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:auto-cols-fr sm:grid-flow-col">
        {presets.map((preset) => {
          const Icon = icons[preset];
          const selected = summary === preset;
          const values = presetScopes(preset, allowed);
          const available = values.some((s) =>
            preset === 'presetFull'
              ? requiresAcknowledgement(s)
              : s.endsWith(preset === 'presetRead' ? ':read' : ':draft')
          );
          if (!available) return null;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={selected}
              className="flex items-start gap-3 rounded-xl border bg-background p-3 text-left transition-colors hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary sm:flex-col sm:gap-2"
              onClick={() => {
                if (preset === 'presetFull' && confirmations.length) {
                  setChecked([]);
                  setConfirming(true);
                } else apply(values);
              }}
            >
              <span className="flex shrink-0 items-center justify-between gap-1 text-primary sm:w-full">
                {selected ? (
                  <Check className="size-5" aria-hidden />
                ) : (
                  <Icon className="size-5" aria-hidden />
                )}
              </span>
              <span>
                <span className="block text-sm font-semibold">{t(preset)}</span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  {t(preset + 'Hint')}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
        <span aria-live="polite" className="font-medium">
          {t(summary)}
          {allowed.includes('expenses:read') && (
            <> · {t(scopes.includes('expenses:read') ? 'withHistory' : 'noHistory')}</>
          )}
        </span>
        <div className="flex gap-3">
          {restore && (
            <button type="button" className="min-h-11 text-primary" onClick={restore}>
              {t('restore')}
            </button>
          )}
          <button
            type="button"
            className="min-h-11 text-primary disabled:opacity-50"
            disabled={summary === 'basicOnly'}
            onClick={() => apply([])}
          >
            {t('clear')}
          </button>
        </div>
      </div>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-h-[94dvh] grid-rows-[auto_minmax(5rem,1fr)_auto] gap-3 overflow-y-auto p-4 sm:p-6">
          <DialogHeader className="text-start">
            <DialogTitle>{t('presetFull')}</DialogTitle>
            <DialogDescription className="pe-4">{t('confirmHint')}</DialogDescription>
            <PermissionSelectAll scopes={confirmations} checked={checked} onChange={setChecked} />
          </DialogHeader>
          <div className="min-h-0 divide-y overflow-y-auto overscroll-contain text-sm">
            {confirmations.map((scope) => (
              <label
                className="flex min-h-11 items-start gap-3 py-3 has-[:disabled]:opacity-60"
                key={scope}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0 accent-primary"
                  disabled={prerequisites[scope]?.some((s) => !pendingScopes.includes(s))}
                  checked={checked.includes(scope)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked
                        ? [...checked, scope]
                        : enabledScopes(pendingScopes.filter((s) => s !== scope)).filter((s) =>
                            confirmations.includes(s)
                          )
                    )
                  }
                />
                <span
                  className={
                    scope.endsWith(':delete') || scope.endsWith(':remove')
                      ? 'font-medium text-warning'
                      : undefined
                  }
                >
                  {labels(scopeLabels[scope])}
                </span>
              </label>
            ))}
          </div>
          <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              disabled={!checked.length}
              onClick={() => {
                apply(pendingScopes);
                setConfirming(false);
              }}
            >
              {t('applyPreset')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
