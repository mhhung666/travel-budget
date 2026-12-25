'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function TripNameField({
  value,
  onChange,
}: {
  value: string;
  onChange: (name: string) => void;
}) {
  const t = useTranslations('trips.create');
  const [invalid, setInvalid] = useState(false);
  const error = invalid && !value.trim();
  return (
    <div className="space-y-2">
      <Label htmlFor="name">{t('name')}</Label>
      <Input
        id="name"
        required
        pattern=".*\S.*"
        maxLength={100}
        value={value}
        placeholder={t('namePlaceholder')}
        aria-invalid={error || undefined}
        aria-describedby={error ? 'trip-name-error' : undefined}
        className={
          error
            ? 'scroll-mt-5 border-destructive-text focus-visible:ring-destructive-text'
            : 'scroll-mt-5'
        }
        onInvalid={(event) => {
          event.preventDefault();
          setInvalid(true);
          event.currentTarget.focus();
        }}
        onChange={(event) => {
          if (event.target.value.trim()) setInvalid(false);
          onChange(event.target.value);
        }}
      />
      {error && (
        <p id="trip-name-error" role="alert" className="text-sm text-destructive-text">
          {t('nameRequired')}
        </p>
      )}
    </div>
  );
}
