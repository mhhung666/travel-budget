'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { ChevronDown } from 'lucide-react';
import { ScrollEndHint, useScrollEndHint } from './ScrollEndHint';

// Retire passive save messages when the user starts another form. Keep errors
// and notices that need an action, regardless of the active language.
function DismissSaveNotices() {
  const { toasts } = useToast();
  useEffect(() => {
    for (const notice of toasts ?? []) {
      if (
        notice.open &&
        notice.type === 'background' &&
        notice.variant !== 'destructive' &&
        !notice.action
      )
        notice.onOpenChange?.(false);
    }
  }, [toasts]);
  return null;
}

export interface ResponsiveFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  /** 無障礙描述（畫面上隱藏）。 */
  description?: string;
  /**
   * 底部動作列（通常是送出鍵）。表單本體與 footer 分屬不同容器，
   * 送出鍵請用 `<Button form="表單 id" type="submit">` 綁回表單。
   */
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** 桌機 Dialog 寬度覆寫（預設 sm:max-w-[600px]）。 */
  desktopClassName?: string;
  /** Replaces the view inside the same modal; keeps the underlying form and scroll position. */
  subview?: { title: React.ReactNode; content: React.ReactNode };
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * 表單容器的響應式雙形態（UI/UX 重設計 5.3）：
 * - 桌機（md+）為置中 Dialog，行動端為全螢幕 Sheet。
 * - 內容區獨立捲動。大字級或鍵盤使可視區太短時，整張表單也可捲到送出鍵。
 */
export function ResponsiveFormSheet({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  desktopClassName,
  subview,
  onOpenAutoFocus,
  onCloseAutoFocus,
}: ResponsiveFormSheetProps) {
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const body = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const { more, sentinel } = useScrollEndHint();
  const showingSubview = !!subview;
  useLayoutEffect(() => {
    if (!showingSubview && body.current) body.current.scrollTop = scrollTop.current;
  }, [showingSubview, isDesktop, open]);
  const content = (
    <>
      {open && <DismissSaveNotices />}
      <div
        ref={body}
        hidden={showingSubview}
        inert={showingSubview || undefined}
        aria-hidden={showingSubview || undefined}
        className={cn(
          'relative min-w-0 flex-1 scroll-pt-4 scroll-pb-12 overflow-y-auto py-4',
          // Leave room for a focused input when large text wraps both action rows.
          // On a short viewport the whole sheet can scroll to reveal the footer.
          footer ? 'min-h-[min(7rem,50dvh)]' : 'min-h-0',
          isDesktop ? 'px-6' : 'px-[min(1rem,5vw)]'
        )}
        onScroll={(event) => {
          if (!showingSubview) scrollTop.current = event.currentTarget.scrollTop;
        }}
      >
        {children}
        {!showingSubview && (footer ? sentinel : <ScrollEndHint />)}
      </div>
      {/* Reserve the top padding of the action bar for the hint. Never dim a focused field. */}
      {!showingSubview && footer && more && (
        <div aria-hidden className="pointer-events-none relative flex h-0 shrink-0 justify-center">
          <ChevronDown className="absolute top-px size-4 text-muted-foreground" />
        </div>
      )}
      {subview && (
        <div className="min-h-0 flex-1 overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          {subview.content}
        </div>
      )}
    </>
  );

  if (isDesktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
          className={cn(
            'flex max-h-[90dvh] flex-col gap-0 overflow-y-auto p-0 sm:max-w-[600px]',
            showingSubview && '[&>button]:hidden',
            desktopClassName
          )}
        >
          <DialogHeader className={showingSubview ? 'sr-only' : 'border-b px-6 py-4 pr-14'}>
            <DialogTitle>{subview?.title ?? title}</DialogTitle>
            {description && (
              <DialogDescription className="sr-only">{description}</DialogDescription>
            )}
          </DialogHeader>
          {content}
          {!showingSubview && footer && (
            <DialogFooter className="shrink-0 gap-2 border-t px-6 py-4 sm:gap-0">
              {footer}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        side="bottom"
        className={cn(
          'flex h-[100dvh] flex-col gap-0 overflow-y-auto rounded-none border-t-0 p-0 [overflow-wrap:anywhere] [&>button]:min-h-[44px] [&>button]:min-w-[44px]',
          showingSubview && '[&>button]:hidden'
        )}
      >
        <SheetHeader
          className={
            showingSubview
              ? 'sr-only'
              : 'border-b pl-4 pr-[min(3.5rem,80px)] pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-left'
          }
        >
          <SheetTitle>{subview?.title ?? title}</SheetTitle>
          {description && <SheetDescription className="sr-only">{description}</SheetDescription>}
        </SheetHeader>
        {content}
        {!showingSubview && footer && (
          <div className="shrink-0 border-t px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4">
            {footer}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
