'use client';

import type { UpgradeOffer } from '@/lib/mcp/oauth/grants';
import { requiresAcknowledgement, scopeLabels, type TripScope } from '@/lib/mcp/access';
import { selectionSummary } from '@/lib/mcp/permissions';
import { PermissionSelectAll } from '@/components/settings/PermissionSelectAll';
import { PermissionFields } from '@/components/settings/AssistantPermissions';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

function Decisions({ summary }: { summary: string }) {
  const { pending } = useFormStatus();
  const t = useTranslations('assistants');
  return (
    <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <span className="mr-auto text-sm font-medium">{t('permissions.' + summary)}</span>
      <Button
        type="submit"
        name="decision"
        formNoValidate
        value="deny"
        variant="outline"
        disabled={pending}
      >
        {t('deny')}
      </Button>
      <Button type="submit" name="decision" value="allow" disabled={pending}>
        {t('permissions.allowAll')}
      </Button>
    </div>
  );
}

export function ConsentForm({
  offer,
  requested,
  decide,
}: {
  offer?: UpgradeOffer | null;
  requested: string[];
  decide: (data: FormData) => Promise<void>;
}) {
  const t = useTranslations('assistants');
  const [scopes, setScopes] = useState<TripScope[]>([]);
  const [confirmed, setConfirmed] = useState<TripScope[]>([]);
  const [separate, setSeparate] = useState(false);
  if (offer && !separate) {
    const operations = offer.scopes.filter(requiresAcknowledgement);
    const missing = offer.scopes.filter((scope) => !requested.includes(scope));
    return (
      <form action={decide} className="space-y-4">
        <h2 className="text-lg font-semibold">
          {t('permissions.complete')} · <span className="font-mono">#{offer.id.slice(-8)}</span>
        </h2>
        <p className="text-sm">{t('permissions.switchHint')}</p>
        {missing.length > 0 ? (
          <div role="alert" className="rounded-lg border p-3 text-sm">
            <p>{t('permissions.missing')}</p>
            <code className="break-all">{missing.join(' ')}</code>
          </div>
        ) : (
          <>
            <input type="hidden" name="permissions" value={JSON.stringify(offer.scopes)} />
            <PermissionSelectAll scopes={operations} checked={confirmed} onChange={setConfirmed} />
            <ul className="divide-y rounded-lg border px-3 text-sm">
              {offer.scopes.map((s) => (
                <li key={s} className="py-2">
                  {requiresAcknowledgement(s) ? (
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        required
                        className="size-5 shrink-0 accent-primary"
                        type="checkbox"
                        name={'ack:' + s}
                        checked={confirmed.includes(s)}
                        onChange={(e) =>
                          setConfirmed(
                            e.target.checked
                              ? [...confirmed, s]
                              : confirmed.filter((scope) => scope !== s)
                          )
                        }
                      />
                      <span
                        className={
                          s.endsWith(':delete') || s.endsWith(':remove')
                            ? 'font-medium text-warning'
                            : undefined
                        }
                      >
                        {t(scopeLabels[s])}
                      </span>
                    </label>
                  ) : (
                    t(scopeLabels[s])
                  )}
                </li>
              ))}
            </ul>
            <label className="flex gap-2 text-sm font-medium">
              <input required className="size-4 shrink-0" type="checkbox" name="allTrips" />
              {t('permissions.acceptUpgrade')}
            </label>
            {offer.offline && !requested.includes('offline_access') && (
              <p className="text-sm text-destructive">{t('permissions.noRefresh')}</p>
            )}
            {offer.offline && requested.includes('offline_access') && (
              <label className="flex gap-2 text-sm">
                <input className="size-4 shrink-0" type="checkbox" name="offline_access" />
                {t('offline')}
              </label>
            )}
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="submit" name="decision" value="deny" variant="outline" formNoValidate>
            {t('deny')}
          </Button>
          {!missing.length && (
            <Button type="submit" name="decision" value="upgrade">
              {t('permissions.complete')}
            </Button>
          )}
        </div>
        <button
          type="button"
          className="min-h-11 text-sm text-primary underline"
          onClick={() => setSeparate(true)}
        >
          {t('permissions.separate')}
        </button>
      </form>
    );
  }
  return (
    <form action={decide}>
      <div className="mb-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
        <h2 className="font-semibold">{t('permissions.all')}</h2>
        <p className="mt-1 text-sm leading-6">{t('permissions.allHint')}</p>
      </div>
      <input type="hidden" name="allTrips" value="on" />
      <PermissionFields allowed={requested} onSelection={setScopes} />
      <div className="mt-4 border-t pt-4 text-sm">
        <p className="font-medium">{t('short')}</p>
        {requested.includes('offline_access') && (
          <label className="mt-1 flex min-h-11 cursor-pointer items-start gap-3 py-2 leading-6">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-primary"
              name="offline_access"
            />
            {t('offline')}
          </label>
        )}
      </div>
      <Decisions summary={selectionSummary(scopes, requested)} />
    </form>
  );
}
