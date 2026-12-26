'use client';

import { useCallback, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { virtualMemberNameSchema } from '@travel-budget/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { memberNameKey } from '@/lib/memberNames';

/** The acknowledgement applies only to this spelling and this number of matches. */
export function useVirtualMemberName(initial: string, existingNames: string[], pending: boolean) {
  const t = useTranslations('member');
  const id = useId();
  const [{ name, accepted }, setValue] = useState({ name: initial, accepted: 0 });
  const setName = useCallback((name: string) => setValue({ name, accepted: 0 }), []);
  const valid = virtualMemberNameSchema.safeParse(name).success;
  const key = memberNameKey(name);
  const matches = valid ? existingNames.filter((other) => memberNameKey(other) === key).length : 0;
  const descriptionId = matches ? id + '-duplicate' : undefined;
  const blocked = matches > 0 && accepted !== matches;
  const warning = matches > 0 && (
    <div className="rounded-xl border bg-muted/50 px-3 pt-3 text-sm">
      <p role="status" id={descriptionId}>
        {t('duplicateName')}
      </p>
      <Label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-center gap-2 py-2 leading-snug"
      >
        <Checkbox
          id={id}
          checked={!blocked}
          disabled={pending}
          aria-describedby={descriptionId}
          className="size-5"
          onCheckedChange={(checked) =>
            setValue({ name, accepted: checked === true ? matches : 0 })
          }
        />
        {t('confirmDuplicate')}
      </Label>
    </div>
  );
  return { name, setName, valid, blocked, descriptionId, warning };
}
