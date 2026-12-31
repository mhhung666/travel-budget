'use client';
import { usePageLoading } from '@/hooks/usePageLoading';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ListChecks, Plus } from 'lucide-react';
import { ChecklistCard } from '@/components/trips/detail/checklist';
import { NewChecklistSheet } from '@/components/trips/DeferredDialogs';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import type { Checklist, ChecklistKind } from '@/types';
import { useChecklists, useTripMembership, useChecklistMutations } from '@/hooks/queries';
import { ChecklistsSkeleton } from '@/components/skeletons';
import { tripColumns } from '@/components/trips/space/tripLayout';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';

export default function ChecklistsPage() {
  const params = useParams();
  const tripId = params.id as string;
  const t = useTranslations('checklist');
  const tCommon = useTranslations('common');
  const { toast } = useToast();

  const query = useChecklists(tripId);
  const { data: checklists = [] } = query;
  const loading = usePageLoading(query);
  const membership = useTripMembership(tripId);
  const { currentUser, members, isMember } = membership;
  const { openAddExpense } = useTripSpaceActions();
  const m = useChecklistMutations(tripId);

  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [deletingList, setDeletingList] = useState<Checklist | null>(null);

  const canEdit = isMember;

  /** Fire a mutation and surface any failure as a destructive toast. */
  const guard = async (p: Promise<unknown>) => {
    try {
      await p;
      return true;
    } catch {
      toast({
        title: tCommon('errorTitle'),
        description: t('changeFailed'),
        variant: 'destructive',
      });
      return false;
    }
  };

  const handleCreateList = (title: string, kind: ChecklistKind, items: string[]) => {
    setNewSheetOpen(false);
    guard(m.createListWithItems.mutateAsync({ title, kind, items }));
  };

  const confirmDeleteList = () => {
    if (!deletingList) return;
    const id = deletingList.id;
    setDeletingList(null);
    guard(m.removeList.mutateAsync(id));
  };

  if (loading) {
    return <ChecklistsSkeleton />;
  }

  if (query.data === undefined) return <QueryStatus query={query} />;

  // 頁首由行程空間殼提供（分頁列已標示所在位置）
  return (
    <div className={`${tripColumns.checklists} py-4`}>
      <QueryStatus query={query} />
      <QueryStatus query={membership.query} />
      {/* Add new list */}
      {canEdit && checklists.length > 0 && (
        <div className="mb-6 flex justify-end">
          <Button onClick={() => setNewSheetOpen(true)} className="gap-2">
            <Plus className="h-4 w-4" />
            {t('addList')}
          </Button>
        </div>
      )}

      {checklists.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title={t('emptyState')}
          description={t(canEdit ? 'emptyStateHint' : 'emptyStateHintReadOnly')}
          action={
            canEdit ? (
              <Button onClick={() => setNewSheetOpen(true)} className="gap-2">
                <Plus className="h-4 w-4" />
                {t('addList')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          {checklists.map((list) => (
            <ChecklistCard
              key={list.id}
              checklist={list}
              members={members}
              currentUserId={currentUser?.id ?? null}
              // Optimistic create IDs are not valid MongoDB ObjectIds. Keep
              // the new list visible immediately, but wait for its real ID
              // before exposing rename/delete/item actions.
              canEdit={canEdit && !list.id.startsWith('optimistic-')}
              busy={list.id.startsWith('optimistic-')}
              pendingItemIds={m.pendingItemIds}
              onAddItem={(text) =>
                guard(m.addItem.mutateAsync({ checklistId: list.id, data: { text } }))
              }
              onToggleItem={(itemId, dn) =>
                guard(
                  m.updateItem.mutateAsync({ checklistId: list.id, itemId, data: { done: dn } })
                )
              }
              onAssignItem={(itemId, assignee_id) =>
                guard(
                  m.updateItem.mutateAsync({
                    checklistId: list.id,
                    itemId,
                    data: { assignee_id },
                  })
                )
              }
              onRemoveItem={(itemId) =>
                guard(m.removeItem.mutateAsync({ checklistId: list.id, itemId }))
              }
              onRename={(title) => guard(m.renameList.mutateAsync({ checklistId: list.id, title }))}
              onDelete={() => setDeletingList(list)}
              onLogExpense={(text) => openAddExpense({ description: text })}
            />
          ))}
        </div>
      )}

      {/* New checklist (template picker / copy from another trip) */}
      {canEdit && (
        <NewChecklistSheet
          tripId={tripId}
          open={newSheetOpen}
          pending={m.createListWithItems.isPending}
          onCreate={handleCreateList}
          onOpenChange={setNewSheetOpen}
        />
      )}

      {/* Delete list confirmation */}
      <AlertDialog open={!!deletingList} onOpenChange={(open) => !open && setDeletingList(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteListConfirm')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteListMessage')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteList}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {tCommon('confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
