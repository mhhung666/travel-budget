'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { NEW_PASSWORD_MIN_LENGTH, newPasswordSchema } from '@travel-budget/contracts';
import { Input } from '@/components/ui/input';

type PasswordProps = Omit<ComponentProps<typeof Input>, 'type' | 'className'> & {
  id: string;
  label: string;
  value: string;
};

export function PasswordInput({ label, ...input }: PasswordProps) {
  const t = useTranslations('settings.password');
  const [revealed, setRevealed] = useState(false);
  const visible = revealed && !!input.value && !input.disabled;
  const Icon = visible ? EyeOff : Eye;

  useEffect(() => {
    if (!visible) return;
    const hide = () => setRevealed(false);
    document.addEventListener('visibilitychange', hide);
    document.addEventListener('submit', hide, true);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      document.removeEventListener('submit', hide, true);
    };
  }, [visible]);

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false);
      }}
    >
      <Input
        {...input}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        type={visible ? 'text' : 'password'}
        className="pr-12"
        onChange={(event) => {
          if (!event.target.value) setRevealed(false);
          input.onChange?.(event);
        }}
      />
      <button
        type="button"
        aria-label={t(visible ? 'hide' : 'show', { label })}
        aria-controls={input.id}
        className="absolute inset-y-0 right-0 grid min-w-11 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        disabled={input.disabled || !input.value}
        onMouseDown={(event) => {
          if (document.activeElement?.id === input.id) event.preventDefault();
        }}
        onClick={(event) => {
          // Safari may not focus a tapped button. Keep blur-to-hide reliable.
          if (document.activeElement?.id !== input.id) event.currentTarget.focus();
          setRevealed(!visible);
        }}
      >
        <Icon aria-hidden className="size-5" />
      </button>
    </div>
  );
}

export function NewPasswordHint({ id, value }: { id: string; value: string }) {
  const t = useTranslations('settings.password');
  const remaining =
    NEW_PASSWORD_MIN_LENGTH - Array.from(value.slice(0, NEW_PASSWORD_MIN_LENGTH * 2)).length;
  const tooLong = remaining <= 0 && !newPasswordSchema.safeParse(value).success;
  // A short repeated pattern can meet the length requirement. Offer local
  // guidance without scoring the password or changing what the server accepts.
  const repeated = remaining <= 0 && !tooLong && /^(.{1,6})\1+$/u.test(value);
  return (
    <p id={id} className={tooLong ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
      {tooLong
        ? t('tooLong')
        : !value
          ? t('hint')
          : remaining > 0
            ? t('remaining', { count: remaining })
            : t('lengthMet')}
      {repeated && <span className="block font-medium text-foreground">{t('repeated')}</span>}
    </p>
  );
}
