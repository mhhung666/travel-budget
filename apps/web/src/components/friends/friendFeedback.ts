import { useLocale, useTranslations } from 'next-intl';
import { useToast } from '@/hooks/use-toast';
import { ActionQueryError } from '@/lib/actionQuery';

const messages = [
  'ALREADY_FRIENDS',
  'REQUEST_PENDING',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'ACCOUNT_CHANGED',
  'RATE_LIMITED',
  'INVITATION_INVALID',
  'CONFLICT',
] as const;

export function useFriendFeedback() {
  const t = useTranslations('friends');
  const { toast } = useToast();
  const locale = useLocale();
  const formatDate = (value: string | number, time = false) =>
    new Intl.DateTimeFormat(locale === 'jp' ? 'ja-JP' : locale === 'zh' ? 'zh-TW' : locale, {
      dateStyle: 'medium',
      ...(time && { timeStyle: 'short' }),
    }).format(new Date(value));
  const explain = (error: unknown) => {
    const key = error instanceof ActionQueryError && messages.find((key) => key === error.message);
    return t(`errors.${key || 'INTERNAL_ERROR'}`);
  };
  const onError = (error: unknown) => toast({ title: explain(error), variant: 'destructive' });
  return { t, toast, onError, explain, formatDate };
}
