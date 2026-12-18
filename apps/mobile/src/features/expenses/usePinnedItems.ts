import { useEffect, useState } from 'react';
import type { ShortcutId } from '@travel-budget/companion';
import type { PendingScope } from '@/storage/pendingExpenses';
import { openExpensePins } from '@/storage/expensePins';

export function usePinnedItems(scope: PendingScope | null | undefined) {
  const [pins, setPins] = useState<ShortcutId[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const { accountId, environment } = scope ?? {};
  useEffect(() => {
    if (!accountId || !environment) return;
    let active = true;
    void openExpensePins()
      .then((store) => store.read({ accountId, environment }))
      .then((value) => {
        if (active) setPins(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [accountId, environment]);
  async function save(next: ShortcutId[]) {
    if (!scope || saving || !ready) return;
    setSaving(true);
    try {
      await (await openExpensePins()).write(scope, next);
      setPins(next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return { pins, save, failed, busy: saving || !ready };
}
