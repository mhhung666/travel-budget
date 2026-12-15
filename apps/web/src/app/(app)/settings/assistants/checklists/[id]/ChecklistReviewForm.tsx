'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  assigneeChange,
  MAX_CHECKLIST_ITEM_TEXT,
  MAX_CHECKLIST_TITLE,
  type ChecklistProposal,
} from '@/lib/mcp/checklistProposal';

export type ReviewFeedback = 'missingDraft' | 'unknown' | 'checklist.invalid' | null;

type BeforeItem = {
  id: string;
  text: string;
  done: boolean;
  doneCount: number;
  assigneeId: string | null;
  assigneeName: string | null;
};

type BeforeChecklist = {
  id: string;
  title: string;
  items: BeforeItem[];
};

export function ChecklistReviewForm({
  proposal,
  before,
  kind,
  memberNames,
  decide,
}: {
  proposal: ChecklistProposal;
  before: BeforeChecklist | null;
  kind: 'todo' | 'packing' | 'shopping';
  memberNames: Record<string, string>;
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const [feedback, submit, pending] = useActionState(decide, null);
  const isUpdate = 'checklistId' in proposal;

  const [title, setTitle] = useState(!isUpdate ? proposal.title : (proposal.title ?? ''));
  const [createItems, setCreateItems] = useState<string[]>(!isUpdate ? proposal.items : []);
  const [addItems, setAddItems] = useState<string[]>(
    isUpdate ? (proposal.addItems ?? []).map((i) => i.text) : []
  );
  const editableUpdates = isUpdate
    ? (proposal.updateItems ?? []).filter((u) => u.text !== undefined)
    : [];
  const [updateTexts, setUpdateTexts] = useState<string[]>(editableUpdates.map((u) => u.text!));

  const prevById = new Map((before?.items ?? []).map((item) => [item.id, item]));

  if (feedback === 'missingDraft' || feedback === 'unknown')
    return (
      <div className="mt-4 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );

  const serializedProposal = !isUpdate
    ? { title, items: createItems }
    : {
        ...(proposal.title !== undefined ? { title } : {}),
        ...(proposal.addItems ? { addItems } : {}),
        ...(editableUpdates.length > 0
          ? {
              updateItems: editableUpdates.map((u, idx) => ({
                itemId: u.itemId,
                text: updateTexts[idx],
              })),
            }
          : {}),
      };

  return (
    <form action={submit} className="mt-5 space-y-4 text-sm">
      <input name="proposal" type="hidden" value={JSON.stringify(serializedProposal)} />
      <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        {t('checklist.kinds.' + kind)} ·{' '}
        {t(kind === 'packing' ? 'checklist.packingNote' : 'checklist.sharedNote')}
      </p>

      {isUpdate && before && (
        <div className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
          {t('checklist.target', { title: before.title })}
        </div>
      )}

      <fieldset disabled={pending} className="min-w-0 space-y-4">
        {(!isUpdate || proposal.title !== undefined) && (
          <label className="block space-y-1">
            <span className="font-medium">{t('checklist.titleLabel')}</span>
            <Input
              className="h-11 text-base"
              required
              maxLength={MAX_CHECKLIST_TITLE}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}

        {!isUpdate && createItems.length > 0 && (
          <div className="space-y-2">
            <p className="font-medium">{t('checklist.itemsLabel')}</p>
            {createItems.map((item, idx) => (
              <Input
                key={idx}
                className="h-11 text-base"
                required
                maxLength={MAX_CHECKLIST_ITEM_TEXT}
                value={item}
                onChange={(e) => {
                  const next = [...createItems];
                  next[idx] = e.target.value;
                  setCreateItems(next);
                }}
              />
            ))}
          </div>
        )}

        {isUpdate && (proposal.updateItems?.length ?? 0) > 0 && (
          <div className="space-y-2">
            <p className="font-medium">{t('checklist.updateItemsLabel')}</p>
            {proposal.updateItems!.map((patch) => {
              const prev = prevById.get(patch.itemId);
              const assignment =
                patch.assigneeId === undefined
                  ? null
                  : assigneeChange(prev, patch.assigneeId, memberNames);
              const editIdx = editableUpdates.findIndex((u) => u.itemId === patch.itemId);
              return (
                <div key={patch.itemId} className="space-y-1.5 rounded-xl border p-3">
                  {editIdx >= 0 ? (
                    <Input
                      className="h-11 text-base"
                      required
                      maxLength={MAX_CHECKLIST_ITEM_TEXT}
                      value={updateTexts[editIdx]}
                      onChange={(e) => {
                        const next = [...updateTexts];
                        next[editIdx] = e.target.value;
                        setUpdateTexts(next);
                      }}
                    />
                  ) : (
                    <p className="font-medium">{prev?.text ?? patch.itemId.slice(-6)}</p>
                  )}
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    {patch.done !== undefined && (
                      <span>{t(patch.done ? 'checklist.markDone' : 'checklist.markUndone')}</span>
                    )}
                    {assignment && (
                      <span>
                        {assignment.before && assignment.before + ' → '}
                        {assignment.after
                          ? t('checklist.assignTo', { name: assignment.after })
                          : t('checklist.clearAssignee')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {isUpdate && addItems.length > 0 && (
          <div className="space-y-2">
            <p className="font-medium">{t('checklist.addItemsLabel')}</p>
            {proposal.addItems!.map((addition, idx) => (
              <div key={idx} className="space-y-1 rounded-xl border p-3">
                <Input
                  className="h-11 text-base"
                  required
                  maxLength={MAX_CHECKLIST_ITEM_TEXT}
                  value={addItems[idx]}
                  onChange={(e) => {
                    const next = [...addItems];
                    next[idx] = e.target.value;
                    setAddItems(next);
                  }}
                />
                {addition.assigneeId && (
                  <p className="text-xs text-muted-foreground">
                    {t('checklist.assignTo', {
                      name: memberNames[addition.assigneeId] ?? addition.assigneeId.slice(-6),
                    })}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </fieldset>

      {feedback && (
        <p role="alert" className="text-destructive">
          {t(feedback)}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="submit"
          variant="outline"
          name="decision"
          value="discard"
          formNoValidate
          disabled={pending}
        >
          {t('discard')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={pending}>
          {t(isUpdate ? 'checklist.applyUpdate' : 'checklist.applyCreate')}
        </Button>
      </div>
    </form>
  );
}
