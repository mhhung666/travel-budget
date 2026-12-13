'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { prerequisites, scopeLabels, type TripScope } from '@/lib/mcp/access';
import { enabledScopes, changeLevel, features, levelFor, type Level } from '@/lib/mcp/permissions';

export function PermissionFields({
  allowed,
  initial = [],
}: {
  allowed: string[];
  initial?: TripScope[];
}) {
  const t = useTranslations('assistants.permissions');
  const [scopes, setScopes] = useState<TripScope[]>(initial);
  const levels: Level[] = ['off', 'read', 'draft', 'direct'];
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold">{t('title')}</legend>
      <input type="hidden" name="permissions" value={JSON.stringify(scopes)} />
      <div className="divide-y rounded-xl border bg-background px-3">
        {features.map((feature) => {
          const available =
            (feature.read && allowed.includes(feature.read)) ||
            (feature.draft && allowed.includes(feature.draft));
          const value = levelFor(feature, scopes);
          return (
            <div key={feature.name} className="py-3">
              <label className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">{t('features.' + feature.name)}</span>
                <select
                  className="h-11 min-w-32 rounded-lg border bg-background px-2 text-base disabled:opacity-60"
                  value={value}
                  disabled={!available}
                  onChange={(e) => {
                    const next = changeLevel(scopes, allowed, feature, e.target.value as Level);
                    if (next) setScopes(next);
                  }}
                >
                  {levels
                    .filter((l) => l === 'off' || (l === 'read' ? feature.read : feature.draft))
                    .map((l) => (
                      <option
                        key={l}
                        value={l}
                        disabled={changeLevel(scopes, allowed, feature, l) === null}
                      >
                        {t('levels.' + l)}
                      </option>
                    ))}
                </select>
              </label>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {available ? t('hints.' + feature.name) : t('unavailable')}
              </p>
              {value === 'direct' && feature.direct && (
                <label className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/30 p-3 text-sm font-medium">
                  <input
                    required
                    name={'ack:' + feature.direct}
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                  />
                  {t('acknowledge', { feature: t('features.' + feature.name) })}
                </label>
              )}
              {feature.name === 'expenses' &&
                (value === 'draft' || value === 'direct') &&
                allowed.includes('expenses:read') && (
                  <label className="mt-1 flex min-h-11 items-center gap-2 text-sm">
                    <input
                      className="size-4 accent-primary"
                      type="checkbox"
                      checked={scopes.includes('expenses:read')}
                      onChange={(e) =>
                        setScopes(
                          e.target.checked
                            ? [...scopes, 'expenses:read']
                            : enabledScopes(scopes.filter((s) => s !== 'expenses:read'))
                        )
                      }
                    />
                    {t('history')}
                  </label>
                )}
              {(value === 'draft' || value === 'direct') &&
                (
                  [
                    'itinerary:edit',
                    'itinerary:delete',
                    'expenses:edit',
                    'expenses:delete',
                  ] as const
                ).map((scope) => {
                  if (
                    !allowed.includes(scope) ||
                    !scope.startsWith(feature.name + ':') ||
                    prerequisites[scope]?.some((s) => !scopes.includes(s))
                  )
                    return null;
                  return (
                    <label
                      key={scope}
                      className="mt-2 flex min-h-11 items-start gap-2 py-2 text-sm"
                    >
                      <input
                        name={'ack:' + scope}
                        type="checkbox"
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                        checked={scopes.includes(scope)}
                        onChange={(e) =>
                          setScopes(
                            e.target.checked
                              ? [...scopes, scope]
                              : enabledScopes(scopes.filter((s) => s !== scope))
                          )
                        }
                      />
                      <span className={scope.endsWith(':delete') ? 'text-destructive' : undefined}>
                        {t(scopeLabels[scope].slice('permissions.'.length))}
                      </span>
                    </label>
                  );
                })}
            </div>
          );
        })}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{t('draftHint')}</p>
    </fieldset>
  );
}

export type EditResult = 'saved' | 'failed' | null;
export function PermissionEditor({
  allowed,
  initial,
  legacyDefaults,
  save,
}: {
  allowed: string[];
  initial?: TripScope[];
  legacyDefaults: TripScope[];
  save: (previous: EditResult, data: FormData) => Promise<EditResult>;
}) {
  const t = useTranslations('assistants.permissions');
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [feedback, setFeedback] = useState<EditResult>(null);
  const [, submit, pending] = useActionState(async (previous: EditResult, data: FormData) => {
    const outcome = await save(previous, data);
    setFeedback(outcome);
    if (outcome === 'saved') {
      setOpen(false);
      setConfirmed(false);
    }
    return outcome;
  }, null);
  const legacy = initial === undefined;
  if (!open)
    return (
      <>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFeedback(null);
            setOpen(true);
          }}
        >
          {t(legacy ? 'upgrade' : 'edit')}
        </Button>
        {feedback === 'saved' && (
          <p role="status" className="text-sm text-primary">
            {t('saved')}
          </p>
        )}
      </>
    );
  return (
    <form className="w-full space-y-4 rounded-xl border bg-muted/30 p-4" action={submit}>
      <div>
        <h3 className="font-semibold">{t(legacy ? 'upgrade' : 'edit')}</h3>
        <p className="mt-1 text-sm leading-6">{t('allHint')}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('ceiling')}</p>
      </div>
      <fieldset disabled={pending} className="min-w-0">
        <PermissionFields allowed={allowed} initial={initial ?? legacyDefaults} />
      </fieldset>
      {legacy ? (
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            required
            name="allTrips"
            type="checkbox"
            className="mt-0.5 size-5 shrink-0 accent-primary"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {t('replace')}
        </label>
      ) : (
        <input name="allTrips" type="hidden" value="on" />
      )}
      {feedback === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          {t('failed')}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            setOpen(false);
            setConfirmed(false);
          }}
        >
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={pending || (legacy && !confirmed)}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
