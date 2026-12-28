'use client';

import { checkTabAccount } from '@/lib/sessionChange';
import { useEffect, useRef, useState } from 'react';
import { emailChangeRequestInput } from '@travel-budget/contracts';
import { useLocale, useTranslations } from 'next-intl';
import {
  requestEmailChange,
  confirmEmailChange,
  cancelEmailChange,
  getCurrentUser,
} from '@/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function EmailChangeSection({
  currentEmail,
  accountId,
  onCurrent,
}: {
  currentEmail: string;
  accountId: string;
  onCurrent: (email: string) => void;
}) {
  const t = useTranslations('settings'),
    locale = useLocale();
  const [email, setEmail] = useState(''),
    [code, setCode] = useState('');
  const [stage, setStage] = useState(false),
    [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false);
  const target = email.trim().toLowerCase();
  const validTarget =
    target !== currentEmail.toLowerCase() &&
    emailChangeRequestInput.safeParse({ new_email: target }).success;
  const [message, setMessage] = useState(''),
    [sendUntil, setSendUntil] = useState(0),
    [verifyUntil, setVerifyUntil] = useState(0),
    [now, setNow] = useState(Date.now);
  const lock = useRef(false),
    active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const deadline = Math.max(sendUntil, verifyUntil);
  useEffect(() => {
    if (deadline <= Date.now()) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= deadline) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  async function operate(kind: 'send' | 'confirm' | 'cancel' | 'read') {
    if (
      lock.current ||
      (unknown && kind !== 'read') ||
      (kind === 'send' && (!validTarget || Date.now() < sendUntil)) ||
      (kind === 'confirm' && (!stage || code.length !== 6 || Date.now() < verifyUntil))
    )
      return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (kind === 'read') {
        const result = await getCurrentUser(accountId).then(checkTabAccount);
        if (!active.current) return;
        if (!result.success || !result.data || result.data.id !== accountId) {
          setMessage(t('email.error'));
          return;
        }
        onCurrent(result.data.email);
        setUnknown(false);
        // A profile read can establish the current address, never the outcome of an individual send.
        const pending = !!target && result.data.email.toLowerCase() !== target;
        setEmail(pending ? target : '');
        setStage(pending);
        setMessage(t('email.currentRead'));
        return;
      }
      const result =
        kind === 'send'
          ? await requestEmailChange({ new_email: email, locale }, accountId).then(checkTabAccount)
          : kind === 'confirm'
            ? await confirmEmailChange({ new_email: email, code }, accountId).then(checkTabAccount)
            : await cancelEmailChange(accountId).then(checkTabAccount);
      if (!active.current) return;
      if (!result.success) {
        const errors: Record<string, string> = {
          INVALID_CODE: 'invalidCode',
          CODE_EXPIRED: 'codeExpired',
          TOO_MANY_ATTEMPTS: 'tooManyAttempts',
          CONFLICT: 'conflict',
          SAME_EMAIL: 'sameEmail',
          RESOURCE_CHANGED: 'stale',
          EMAIL_APPROVAL_REQUIRED: 'approvalRequired',
          VALIDATION_ERROR: 'invalidAddress',
          EMAIL_DELIVERY_FAILED: 'deliveryFailed',
          RATE_LIMITED: 'rateLimited',
        };
        if (result.code === 'RATE_LIMITED') {
          const until = Date.now() + Math.max(1, result.retryAfter ?? 60) * 1000;
          if (kind === 'send') setSendUntil((old) => Math.max(old, until));
          if (kind === 'confirm') setVerifyUntil((old) => Math.max(old, until));
        }
        if (result.code === 'INTERNAL_ERROR' || result.code === 'UNAUTHORIZED') {
          setUnknown(true);
          setMessage(t('email.unknown'));
        } else {
          if (result.code === 'RESOURCE_CHANGED') setUnknown(true);
          setMessage(t('email.' + (errors[result.error] ?? 'error')));
        }
        return;
      }
      if (kind === 'send') {
        setEmail(target);
        setStage(true);
        setSendUntil(Date.now() + 60000);
        setMessage(t('email.codeSent', { email: target }));
      } else {
        if (kind === 'confirm' && 'email' in result.data && typeof result.data.email === 'string')
          onCurrent(result.data.email);
        setStage(false);
        setEmail('');
        setMessage(t(kind === 'confirm' ? 'email.updateSuccess' : 'email.cancelled'));
      }
    } catch {
      if (active.current) {
        if (kind !== 'read') setUnknown(true);
        setMessage(t(kind === 'read' ? 'email.error' : 'email.unknown'));
      }
    } finally {
      if (active.current) {
        setBusy(false);
        setNow(Date.now());
        setCode('');
      }
      lock.current = false;
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!unknown) void operate(stage ? 'confirm' : 'send');
      }}
      className="mt-6 space-y-3 border-t border-border pt-6 [overflow-wrap:anywhere]"
    >
      <h2 className="font-semibold">{t('email.heading')}</h2>
      <p className="text-sm">{t('email.current', { email: currentEmail })}</p>
      <p id="emailHelp" className="text-sm text-muted-foreground">
        {t('email.currentHelp')}
      </p>
      <div className="space-y-2">
        <Label htmlFor="email">{t('email.title')}</Label>
        <Input
          id="email"
          aria-describedby="emailHelp"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          type="email"
          required
          onBlur={() => {
            if (!busy && !stage && !unknown && target && !validTarget)
              setMessage(
                t(
                  target === currentEmail.toLowerCase() ? 'email.sameEmail' : 'email.invalidAddress'
                )
              );
          }}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setMessage('');
          }}
          disabled={busy || unknown || stage}
        />
      </div>
      {message && (
        <p className="text-sm font-medium" role="status">
          {message}
        </p>
      )}
      {stage && (
        <div className="space-y-2">
          <Label htmlFor="emailCode">{t('email.code')}</Label>
          <Input
            id="emailCode"
            aria-describedby="emailCodeHelp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            disabled={busy || unknown}
          />
          <p id="emailCodeHelp" className="text-sm text-muted-foreground">
            {t('email.codeHelp')}
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal">
        {unknown ? (
          <Button type="button" disabled={busy} onClick={() => void operate('read')}>
            {t('email.readCurrent')}
          </Button>
        ) : (
          <>
            {stage && (
              <Button type="submit" disabled={busy || code.length !== 6 || now < verifyUntil}>
                {t('email.verifyButton')}
              </Button>
            )}
            <Button
              type={stage ? 'button' : 'submit'}
              variant={stage ? 'outline' : 'default'}
              disabled={busy || !validTarget || now < sendUntil}
              onClick={stage ? () => void operate('send') : undefined}
            >
              {t(stage ? 'email.resend' : 'email.sendCode')}
            </Button>
            {!stage && validTarget && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setEmail(target);
                  setMessage('');
                  setStage(true);
                }}
              >
                {t('email.haveCode')}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => void operate('cancel')}
            >
              {t('email.cancel')}
            </Button>
          </>
        )}
      </div>
      {!unknown && now < sendUntil && validTarget && (
        <p className="text-sm text-muted-foreground">
          {t('email.resendWait', { seconds: Math.ceil((sendUntil - now) / 1000) })}
        </p>
      )}
      {!unknown && stage && now < verifyUntil && (
        <p className="text-sm text-muted-foreground">
          {t('email.verifyWait', { seconds: Math.ceil((verifyUntil - now) / 1000) })}
        </p>
      )}
    </form>
  );
}
