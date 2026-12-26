'use client';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Copy, Loader2, Luggage } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { CHECKLIST_TEMPLATES } from '@/constants/checklistTemplates';
import { useCopyableChecklists } from '@/hooks/queries';
import { ResponsiveFormSheet, EmptyState } from '@/components/common';
import type { ChecklistKind } from '@/types';

export interface NewChecklistSheetProps {
  tripId: string;
  open: boolean;
  pending: boolean;
  /**
   * 建立一份清單（title + 類型 + 項目文字，空陣列＝空白清單）。呼叫端負責 mutation + 關閉。
   * 空白清單自選類型。「從其他旅程複製」仍以 'todo' 建立，只搬項目文字。
   */
  onCreate: (title: string, kind: ChecklistKind, items: string[]) => void;
  onOpenChange: (open: boolean) => void;
}

function BlankChecklist({
  pending,
  onCreate,
}: Pick<NewChecklistSheetProps, 'pending' | 'onCreate'>) {
  const t = useTranslations('checklist');
  const id = useId();
  const [name, setName] = useState('');
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={id}>{t('blankListName')}</Label>
        <Input
          id={id}
          name="title"
          placeholder={t('listTitlePlaceholder')}
          disabled={pending}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <fieldset
        className="checklist-kinds min-w-0 space-y-1.5"
        aria-describedby={id + '-hint'}
        disabled={pending}
      >
        <legend className="text-sm font-medium">{t('blankListKind')}</legend>
        <div className="grid auto-rows-fr grid-cols-3 gap-2">
          {(['todo', 'packing', 'shopping'] as const).map((kind) => (
            <Button
              type="button"
              key={kind}
              className="h-auto min-h-11 min-w-0 whitespace-normal rounded-xl px-1 text-center text-sm [overflow-wrap:anywhere]"
              onClick={() => onCreate(name.trim() || t('kinds.' + kind), kind, [])}
            >
              {t('kinds.' + kind)}
            </Button>
          ))}
        </div>
        <p id={id + '-hint'} className="text-sm text-muted-foreground">
          {t('quickKindHint')}
        </p>
      </fieldset>
    </div>
  );
}

/**
 * 新增清單面板：解「冷啟動空白」。第一層是範本選擇（行前待辦 / 行李打包 / 購物 / 藥品證件）
 * 加空白清單與「從其他旅程複製」；第二層列出使用者其他旅程的既有清單，一鍵把項目搬過來。
 * 範本文字全走 i18n（`checklist.templates.*`），複製只搬項目文字（不搬指派 / 勾選狀態）。
 */
export function NewChecklistSheet({
  tripId,
  open,
  pending,
  onCreate,
  onOpenChange,
}: NewChecklistSheetProps) {
  const t = useTranslations('checklist');
  const [mode, setMode] = useState<'menu' | 'copy'>('menu');
  const query = useCopyableChecklists(tripId, open && mode === 'copy');
  const { data: sources = [], isLoading } = query;

  const create: NewChecklistSheetProps['onCreate'] = (title, kind, items) => {
    if (!open || pending) return;
    setMode('menu');
    onCreate(title, kind, items);
  };

  // 關閉時重置回第一層，下次開啟從範本選單開始。
  const handleOpenChange = (o: boolean) => {
    if (!o) setMode('menu');
    onOpenChange(o);
  };

  const rowClass =
    'flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors hover:bg-accent disabled:opacity-50';

  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={handleOpenChange}
      title={mode === 'menu' ? t('newListTitle') : t('copyFromTripTitle')}
      description={mode === 'menu' ? t('newListTitle') : t('copyFromTripTitle')}
    >
      <div hidden={mode !== 'menu'} className="mb-3">
        <BlankChecklist pending={pending} onCreate={create} />
      </div>
      {mode === 'menu' ? (
        <div className="flex flex-col gap-2">
          <h3 className="mt-2 text-sm font-semibold">{t('useTemplate')}</h3>
          <div className="flex snap-x gap-2 overflow-x-auto p-1 [scrollbar-width:thin] md:grid md:grid-cols-2">
            {CHECKLIST_TEMPLATES.map((tpl) => {
              const items = t.raw(`templates.${tpl.id}.items`) as string[];
              return (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={pending}
                  onClick={() => create(t(`templates.${tpl.id}.title`), tpl.kind, items)}
                  className="flex min-h-11 w-[min(85%,17rem)] shrink-0 snap-start flex-col items-start gap-1 rounded-xl border p-3 text-left hover:bg-muted disabled:opacity-50 md:w-auto [overflow-wrap:anywhere]"
                >
                  <span aria-hidden className="shrink-0 text-xl leading-none">
                    {tpl.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t(`templates.${tpl.id}.title`)}</span>
                    <span className="block text-sm text-muted-foreground">
                      {items.slice(0, 4).join('、')}
                      {items.length > 4 ? '…' : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {t('itemCount', { count: items.length })}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={pending}
            onClick={() => setMode('copy')}
            className={rowClass}
          >
            <Copy className="h-5 w-5 shrink-0 text-muted-foreground" />
            <span className="flex-1 font-medium">{t('copyFromTrip')}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setMode('menu')}
            className="flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
            {t('back')}
          </button>

          {query.data !== undefined && <QueryStatus query={query} />}
          {query.data === undefined && !isLoading ? (
            <QueryStatus query={query} />
          ) : isLoading ? (
            <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('loadingCopySources')}
            </p>
          ) : sources.length === 0 ? (
            <EmptyState
              icon={Luggage}
              title={t('noCopySources')}
              description={t('noCopySourcesHint')}
            />
          ) : (
            sources.map((src) => (
              <div key={src.trip_id} className="flex flex-col gap-2">
                <p className="px-1 text-xs font-medium text-muted-foreground">{src.trip_name}</p>
                {src.lists.map((list, i) => (
                  <button
                    key={`${src.trip_id}-${i}`}
                    type="button"
                    disabled={pending}
                    onClick={() => create(list.title, 'todo', list.items)}
                    className={rowClass}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{list.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {list.items.slice(0, 4).join('、')}
                        {list.items.length > 4 ? '…' : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {t('itemCount', { count: list.items.length })}
                    </span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </ResponsiveFormSheet>
  );
}
