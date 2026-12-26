'use client';
import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { useVirtualMemberName } from '@/components/trips/useVirtualMemberName';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export type ReviewFeedback = 'unknown' | 'missingDraft' | 'invalidMember' | null;

export function MemberReviewForm({
  memberId,
  previousName,
  displayName,
  existingNames,
  decide,
}: {
  memberId: string | null;
  previousName: string | null;
  displayName: string;
  existingNames: string[];
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const [feedback, submit, pending] = useActionState(decide, null);
  const {
    name,
    setName,
    valid: validName,
    blocked,
    descriptionId,
    warning,
  } = useVirtualMemberName(displayName, existingNames, pending);
  const valid = validName && name.trim() !== previousName;
  if (feedback === 'unknown' || feedback === 'missingDraft')
    return (
      <div className="mt-5 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form action={submit} className="mt-5 space-y-4">
      {memberId && (
        <div className="rounded-xl bg-muted p-3">
          <p className="text-sm text-muted-foreground">{t('currentVirtual')}</p>
          <p className="break-words font-semibold">
            <bdi>{previousName}</bdi>
          </p>
          <code className="break-all text-xs">{memberId}</code>
        </div>
      )}
      <label className="block space-y-2 text-sm font-medium">
        <span>{t('memberName')}</span>
        <Input
          name="displayName"
          aria-describedby={descriptionId}
          autoComplete="off"
          maxLength={200}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
          }}
          disabled={pending}
        />
      </label>
      {warning}
      {(!valid || feedback === 'invalidMember') && (
        <p role="alert" className="text-sm text-destructive">
          {t('invalidMember')}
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
        <Button
          type="submit"
          name="decision"
          value="apply"
          disabled={pending || !valid || blocked}
          aria-describedby={descriptionId}
        >
          {t(memberId ? 'applyRename' : 'applyVirtual')}
        </Button>
      </div>
    </form>
  );
}
