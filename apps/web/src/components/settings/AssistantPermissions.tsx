'use client';

import { useActionState, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { tripScopes, prerequisites, scopeLabels, type TripScope } from '@/lib/mcp/access';
import { AssistantTime } from './AssistantTime';
import { MusePrompt } from './MuseSetup';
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
  onSelection?: (next: TripScope[]) => void;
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
    onSelection?.(value);
  }
  const levels: Level[] = ['off', 'read', 'draft', 'direct'];
  const visible = features.filter(
    (f) => (f.read && allowed.includes(f.read)) || (f.draft && allowed.includes(f.draft))
  );
  const selected = visible.filter((f) => levelFor(f, scopes) !== 'off');
  if (!visible.length) return <input type="hidden" name="permissions" value="[]" />;
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-semibold">{t('title')}</legend>
      <input type="hidden" name="permissions" value={JSON.stringify(scopes)} />
      <PermissionPresets
        scopes={scopes}
        acknowledged={ack}
        allowed={allowed}
        apply={(values) => setScopes(values, values)}
        restore={editing ? () => setScopes(initial, current) : undefined}
      />
      <details
        open={editing || visible.length <= 3}
        className="rounded-xl border bg-card px-3"
        onInvalidCapture={(e) => {
          e.currentTarget.open = true;
        }}
      >
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
          {t('customize')} · {selected.length}/{visible.length}
        </summary>
        <p className="pb-3 text-xs leading-5 text-muted-foreground">{t('draftHint')}</p>
        <div className="divide-y border-t">
          {visible.map((feature) => {
            const value = levelFor(feature, scopes);
            return (
              <div key={feature.name} className="py-3">
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">{t('features.' + feature.name)}</span>
                  <select
                    className="h-11 max-w-full rounded-lg bg-muted px-2 text-base font-medium text-foreground focus-visible:outline-primary"
                    value={value}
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
                  {(feature.name === 'expenses' || feature.name === 'settlement') &&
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
                {value !== 'off' &&
                  (
                    [
                      'itinerary:edit',
                      'itinerary:delete',
                      'itinerary:attach',
                      'itinerary:places:read',
                      'itinerary:places:write',
                      'itinerary:attachments:read',
                      'itinerary:attachments:remove',
                      'itinerary:confirmation:write',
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
                          className={
                            scope.endsWith(':delete') || scope.endsWith(':remove')
                              ? 'text-destructive-text'
                              : undefined
                          }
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
    </fieldset>
  );
}

function UpgradeInstructions({ until, endpoint }: { until: string; endpoint?: string }) {
  const t = useTranslations('assistants.permissions');
  const router = useRouter();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    function onReturn() {
      if (document.visibilityState === 'visible') router.refresh();
    }
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [router]);
  useEffect(() => {
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(until) - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [until]);
  if (expired) return <p>{t('upgradeExpired')}</p>;
  return (
    <>
      <p>
        <AssistantTime value={until} label="permissions.next" />
      </p>
      <ol className="list-decimal space-y-3 ps-5 leading-6">
        <li>
          {t('upgradeConnector')}
          {endpoint && <MusePrompt upgrade endpoint={endpoint} />}
        </li>
        <li>{t('upgradeMatch')}</li>
      </ol>
      <p className="text-muted-foreground">{t('upgradeFallback')}</p>
    </>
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
  draftRequirements?: TripScope[][] | null;
  requestedUpgrade?: { scopes: TripScope[]; until: string; endpoint?: string };
  save: (previous: EditResult, data: FormData) => Promise<EditResult>;
}) {
  const t = useTranslations('assistants.permissions');
  const labels = useTranslations('assistants');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(initial ?? legacyDefaults);
  const removed = initial?.filter((s) => !selected.includes(s)) ?? [];
  const added = selected.filter((s) => !initial?.includes(s));
  const verify = initial === undefined || added.length > 0;
  const affected = (draftRequirements ?? []).filter((required) =>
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
            <UpgradeInstructions
              key={requestedUpgrade.until}
              until={requestedUpgrade.until}
              endpoint={requestedUpgrade.endpoint}
            />
            <details>
              <summary className="cursor-pointer py-2">{t('additions')}</summary>
              <ul className="list-disc space-y-1 ps-5">
                {requestedUpgrade.scopes
                  .filter((s) => !initial?.includes(s))
                  .map((s) => (
                    <li key={s}>{labels(scopeLabels[s])}</li>
                  ))}
              </ul>
            </details>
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
      {draftRequirements === null && (
        <p className="text-sm font-medium text-destructive-text">{labels('reviewUnavailable')}</p>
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
          {t('all')} · {t(selectionSummary(selected))}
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
