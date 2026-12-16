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
import { requiresAcknowledgement, scopeLabels, tripScopes, type TripScope } from '@/lib/mcp/access';
import {
  presets,
  presetScopes,
  selectionSummary,
  type PermissionGroup,
} from '@/lib/mcp/permissions';

const icons = { presetRead: Eye, presetDraft: ListChecks, presetFull: ShieldCheck };

export function PermissionPresets({
  groups,
  apply,
  restore,
}: {
  groups: PermissionGroup[];
  apply: (values: TripScope[][]) => void;
  restore?: () => void;
}) {
  const t = useTranslations('assistants.permissions');
  const labels = useTranslations('assistants');
  const [confirming, setConfirming] = useState(false);
  const [checked, setChecked] = useState<TripScope[]>([]);
  const summary = selectionSummary(groups);
  const full = groups.map((g) => presetScopes('presetFull', g.allowed));
  const confirmations = tripScopes
    .filter(requiresAcknowledgement)
    .map((scope) => ({
      scope,
      targets: groups.filter(
        (g, i) => full[i].includes(scope) && !(g.acknowledged ?? g.scopes).includes(scope)
      ),
    }))
    .filter((c) => c.targets.length);
  const history = groups.filter((g) => g.scopes.includes('expenses:read'));
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-3">
        {presets.map((preset) => {
          const Icon = icons[preset];
          const selected = summary === preset;
          const values = groups.map((g) => presetScopes(preset, g.allowed));
          const available = values.some((row) =>
            row.some((s) =>
              preset === 'presetFull'
                ? requiresAcknowledgement(s)
                : s.endsWith(preset === 'presetRead' ? ':read' : ':draft')
            )
          );
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={selected}
              disabled={!available}
              className="flex items-start gap-3 rounded-xl border bg-background p-3 text-left transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary sm:flex-col sm:gap-2"
              onClick={() => {
                if (preset === 'presetFull' && confirmations.length) {
                  setChecked([]);
                  setConfirming(true);
                } else apply(values);
              }}
            >
              <span className="flex shrink-0 items-center justify-between text-primary sm:w-full">
                <Icon className="size-5" aria-hidden />
                {selected && <Check className="hidden size-4 sm:block" aria-hidden />}
              </span>
              <span>
                <span className="block text-sm font-semibold">{t(preset)}</span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  {t(available ? preset + 'Hint' : 'unavailable')}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
        <span aria-live="polite" className="font-medium">
          {t(summary)} · {t(history.length ? 'withHistory' : 'noHistory')}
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
            onClick={() => apply(groups.map(() => []))}
          >
            {t('clear')}
          </button>
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{t('basicHint')}</p>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto]">
          <DialogHeader>
            <DialogTitle>{t('presetFull')}</DialogTitle>
            <DialogDescription>{t('confirmHint')}</DialogDescription>
          </DialogHeader>
          <div className="divide-y overflow-y-auto text-sm">
            {confirmations.map(({ scope, targets }) => (
              <label className="flex min-h-11 items-start gap-3 py-3" key={scope}>
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0 accent-primary"
                  checked={checked.includes(scope)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked ? [...checked, scope] : checked.filter((s) => s !== scope)
                    )
                  }
                />
                <span className="break-words">
                  {labels(scopeLabels[scope])}
                  <span className="block text-xs text-muted-foreground">
                    {targets.map((g) => g.name).join(' · ')}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              disabled={!confirmations.every((c) => checked.includes(c.scope))}
              onClick={() => {
                apply(full);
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
