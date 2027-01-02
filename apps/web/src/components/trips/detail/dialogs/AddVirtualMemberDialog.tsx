'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useVirtualMemberName } from '@/components/trips/useVirtualMemberName';

interface AddVirtualMemberDialogProps {
  open: boolean;
  existingNames: string[];
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  onSubmit: (name: string) => Promise<void>;
}

export default function AddVirtualMemberDialog({
  open,
  existingNames,
  onClose,
  onCloseAutoFocus,
  onSubmit,
}: AddVirtualMemberDialogProps) {
  const tMember = useTranslations('member');
  const tCommon = useTranslations('common');

  const [isAdding, setIsAdding] = useState(false);
  const { name, setName, valid, blocked, descriptionId, warning } = useVirtualMemberName(
    '',
    existingNames,
    isAdding
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 開啟對話框時重設表單，為刻意的同步
      setFailed(false);
      setName('');
    }
  }, [open, setName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!open || isAdding || !valid || blocked) return;
    setIsAdding(true);
    setFailed(false);

    try {
      await onSubmit(name.trim());
    } catch {
      setFailed(true);
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && !isAdding && onClose()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto p-[min(1.5rem,5vw)] [overflow-wrap:anywhere] sm:max-w-[425px]"
      >
        <DialogHeader>
          <DialogTitle className="mx-auto px-10 sm:mx-0 sm:pl-0">
            {tMember('addVirtualMember')}
          </DialogTitle>
          <DialogDescription>{tMember('addVirtualMemberHint')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {failed && (
            <Alert variant="destructive">
              <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
              <AlertDescription>{tMember('addVirtualFailed')}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="virtual-name">{tMember('virtualMemberName')}</Label>
            <Input
              id="virtual-name"
              maxLength={200}
              disabled={isAdding}
              aria-describedby={descriptionId}
              value={name}
              onChange={(e) => {
                setFailed(false);
                setName(e.target.value);
              }}
              required
              autoFocus
            />
            {warning}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
              disabled={isAdding}
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="submit"
              className="min-h-11"
              disabled={isAdding || !valid || blocked}
              aria-describedby={descriptionId}
            >
              {isAdding && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {tCommon('add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
