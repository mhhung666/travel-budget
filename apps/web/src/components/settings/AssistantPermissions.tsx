'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { tripScopes, prerequisites, scopeLabels, type TripScope } from '@/lib/mcp/access';
import { PermissionPresets } from './PermissionPresets';
import {
  selectionSummary,
  enabledScopes,
  changeLevel,
  features,
  levelFor,
  type Level,
} from '@/lib/mcp/permissions';

export function PermissionFields({
  allowed,
  initial = [],
  onSelection,
  current = [],
  editing = false,
}: {
  editing?: boolean;
  onSelection?: (next: TripScope[], confirmed: TripScope[]) => void;
  current?: TripScope[];
  allowed: string[];
  initial?: TripScope[];
}) {
  const t = useTranslations('assistants.permissions');
  const [scopes, setLocal] = useState<TripScope[]>(initial);
  const labels = useTranslations('assistants');
  const [ack, setAck] = useState(current);
  const [cascade, setCascade] = useState<TripScope[]>([]);
  function setScopes(value: TripScope[], confirmed = ack, changed?: string) {
    const next = confirmed.filter((s) => value.includes(s));
    setAck(next);
    setCascade(
      changed
        ? scopes.filter((s) => !value.includes(s) && s !== changed && !s.startsWith(changed + ':'))
        : []
    );
    setLocal(value);
    onSelection?.(value, next);
  }
  const levels: Level[] = ['off', 'read', 'draft', 'direct'];
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold">{t('title')}</legend>
      <input type="hidden" name="permissions" value={JSON.stringify(scopes)} />
      <PermissionPresets
        groups={[{ name: t('all'), allowed, scopes, acknowledged: ack }]}
        apply={([values]) => setScopes(values, values)}
        restore={editing ? () => setScopes(initial, current) : undefined}
      />
      <details
        onInvalidCapture={(e) => {
          e.currentTarget.open = true;
        }}
      >
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
          {t('customize')} · {scopes.length}
        </summary>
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
                      if (next)
                        setScopes(
                          next,
                          ack,
                          feature.read?.split(':')[0] ?? feature.draft?.split(':')[0]
                        );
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
                  {!available
                    ? t('unavailable')
                    : (feature.name === 'expenses' || feature.name === 'settlement') &&
                        !scopes.includes('members:read')
                      ? t('needsMembers')
                      : feature.name === 'repayment' && !scopes.includes('settlement:read')
                        ? t('needsSettlement')
                        : t('hints.' + feature.name)}
                </p>
                {value === 'direct' && feature.direct && (
                  <label className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/30 p-3 text-sm font-medium">
                    <input
                      required
                      checked={ack.includes(feature.direct)}
                      onChange={(e) =>
                        setScopes(
                          scopes,
                          e.target.checked
                            ? [...ack, feature.direct!]
                            : ack.filter((s) => s !== feature.direct)
                        )
                      }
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
                              : enabledScopes(scopes.filter((s) => s !== 'expenses:read')),
                            ack,
                            'expenses:read'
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
                      'itinerary:attach',
                      'expenses:edit',
                      'expenses:delete',
                      'expenses:attach',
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
                                : enabledScopes(scopes.filter((s) => s !== scope)),
                              e.target.checked ? [...ack, scope] : ack,
                              scope
                            )
                          }
                        />
                        <span
                          className={scope.endsWith(':delete') ? 'text-destructive' : undefined}
                        >
                          {t(scopeLabels[scope].slice('permissions.'.length))}
                        </span>
                      </label>
                    );
                  })}
              </div>
            );
          })}
        </div>
      </details>
      {cascade.length > 0 && (
        <p role="status" className="text-sm">
          {t('alsoRemoved')} {cascade.map((s) => labels(scopeLabels[s])).join(' · ')}
        </p>
      )}
      {!editing && <p className="text-xs leading-5 text-muted-foreground">{t('draftHint')}</p>}
    </fieldset>
  );
}

export type EditResult =
  'saved' | 'failed' | 'password' | 'limited' | 'reauthorize' | 'canceled' | null;
export function PermissionEditor({
  allowed,
  initial,
  legacyDefaults,
  requestedUpgrade,
  draftRequirements = [],
  save,
}: {
  allowed: string[];
  initial?: TripScope[];
  legacyDefaults: TripScope[];
  draftRequirements?: TripScope[][];
  requestedUpgrade?: { scopes: TripScope[]; until: string };
  save: (previous: EditResult, data: FormData) => Promise<EditResult>;
}) {
  const t = useTranslations('assistants.permissions');
  const labels = useTranslations('assistants');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(initial ?? legacyDefaults);
  const removed = initial?.filter((s) => !selected.includes(s)) ?? [];
  const added = selected.filter((s) => !initial?.includes(s));
  const verify = initial === undefined || added.length > 0;
  const affected = draftRequirements.filter((required) =>
    required.some((s) => !selected.includes(s))
  ).length;
  const external = selected.some((s) => !allowed.includes(s));
  const [confirmed, setConfirmed] = useState(false);
  const [feedback, setFeedback] = useState<EditResult>(null);
  const [, submit, pending] = useActionState(async (previous: EditResult, data: FormData) => {
    const outcome = await save(previous, data).catch(() => 'failed' as const);
    setFeedback(outcome);
    if (outcome === 'saved' || outcome === 'reauthorize') {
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
            setSelected(initial ?? legacyDefaults);
            setOpen(true);
          }}
        >
          {t(legacy ? 'upgrade' : 'edit')}
        </Button>
        {requestedUpgrade && (
          <div
            role="status"
            className="w-full space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm"
          >
            <h3 className="font-semibold">{t('waiting')}</h3>
            <p>{t('next', { date: requestedUpgrade.until })}</p>
            <ul className="list-disc space-y-1 ps-5">
              {requestedUpgrade.scopes
                .filter((s) => !initial?.includes(s))
                .map((s) => (
                  <li key={s}>{labels(scopeLabels[s])}</li>
                ))}
            </ul>
            <details>
              <summary className="cursor-pointer py-2">{t('scopes')}</summary>
              <code className="block select-all break-words">
                {[
                  'trips:read',
                  ...requestedUpgrade.scopes,
                  ...(allowed.includes('offline_access') ? ['offline_access'] : []),
                ].join(' ')}
              </code>
            </details>
            <form action={submit} className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => window.location.reload()}
              >
                {t('refreshState')}
              </Button>
              <Button
                type="submit"
                variant="ghost"
                name="cancelUpgrade"
                value="on"
                disabled={pending}
              >
                {t('cancelUpgrade')}
              </Button>
            </form>
            {feedback === 'failed' && (
              <p role="alert" className="text-destructive">
                {t('failed')}
              </p>
            )}
          </div>
        )}
        {(feedback === 'saved' || feedback === 'canceled') && (
          <p role="status" className="text-sm text-primary">
            {t(feedback)}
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
        <PermissionFields
          editing
          allowed={[...tripScopes]}
          initial={initial ?? legacyDefaults}
          current={initial}
          onSelection={(value) => {
            setFeedback(null);
            setSelected(value);
          }}
        />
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
      {affected > 0 && (
        <p className="text-sm font-medium text-destructive">{t('affected', { count: affected })}</p>
      )}
      {removed.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t('removals')}</p>
          <p>{removed.map((s) => labels(scopeLabels[s])).join(' · ')}</p>
        </div>
      )}
      {!external && added.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t('additions')}</p>
          <p>{added.map((s) => labels(scopeLabels[s])).join(' · ')}</p>
        </div>
      )}
      {external && (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm"
        >
          <p className="font-semibold">{t('reauthTitle')}</p>
          <p>{t('reauthHint')}</p>
          <p className="font-medium">{t('additions')}</p>
          <ul className="list-disc space-y-1 ps-5">
            {selected
              .filter((s) => !initial?.includes(s))
              .map((s) => (
                <li key={s}>{labels(scopeLabels[s])}</li>
              ))}
          </ul>
          <input type="hidden" name="reauthorize" value="on" />
        </div>
      )}
      {verify && (
        <label className="block space-y-1 text-sm font-medium">
          {t('verify')}
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            maxLength={1024}
            className="block h-11 w-full rounded-lg border bg-background px-3 text-base"
          />
        </label>
      )}
      {(feedback === 'failed' || feedback === 'password' || feedback === 'limited') && (
        <p role="alert" className="text-sm text-destructive">
          {t(feedback)}
        </p>
      )}

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background p-2 shadow-sm md:bottom-3">
        <span className="mr-auto text-xs font-medium">
          {t('all')} · {t(selectionSummary([{ name: '', allowed: tripScopes, scopes: selected }]))}
        </span>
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
          {t(external ? 'start' : 'save')}
        </Button>
      </div>
    </form>
  );
}
