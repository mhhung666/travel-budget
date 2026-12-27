'use client';

import { useTranslations } from 'next-intl';
import { SwUpdateToast } from '@/components/pwa/SwUpdateToast';
import { useToast } from '@/hooks/use-toast';
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from '@/components/ui/toast';

export function Toaster() {
  const { toasts } = useToast();
  const t = useTranslations('notifications');

  return (
    <ToastProvider label={t('title')}>
      <SwUpdateToast paused={toasts.length > 0} />
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          // Radix announces a toast on mount. When an in-flight status resolves,
          // announce the result too, with a full reading interval.
          <Toast
            key={`${id}-${props.variant ?? 'default'}`}
            duration={action ? 8000 : props.variant === 'destructive' ? 6500 : 2600}
            {...props}
          >
            <div className="grid min-w-0 flex-[1_1_10rem] gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
            </div>
            {action}
            <ToastClose />
          </Toast>
        );
      })}
      <ToastViewport />
    </ToastProvider>
  );
}
