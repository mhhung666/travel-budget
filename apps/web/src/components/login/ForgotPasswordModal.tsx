'use client';

import { useState } from 'react';
import { NewPasswordHint, PasswordInput } from '@/components/PasswordInput';
import { NEW_PASSWORD_MIN_LENGTH, newPasswordSchema } from '@travel-budget/contracts';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { requestPasswordReset, resetPassword } from '@/actions';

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
import { Alert, AlertDescription } from '@/components/ui/alert';

interface ForgotPasswordModalProps {
  open: boolean;
  onClose: () => void;
}

type Step = 'request' | 'reset' | 'finished';

// action 回傳的穩定 error token → forgotPassword i18n key（其餘退回 generic error）。
const ERROR_TOKEN_KEYS: Record<string, string> = {
  INVALID_CODE: 'invalidCode',
  CODE_EXPIRED: 'codeExpired',
  TOO_MANY_ATTEMPTS: 'tooManyAttempts',
};

export default function ForgotPasswordModal({ open, onClose }: ForgotPasswordModalProps) {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const locale = useLocale();

  const [step, setStep] = useState<Step>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const reset = () => {
    setStep('request');
    setEmail('');
    setCode('');
    setNewPassword('');
    setError('');
    setSuccess('');
    setLoading(false);
  };

  const handleClose = (openState: boolean) => {
    if (!openState) {
      reset();
      onClose();
    }
  };

  // token / 訊息字串 → 顯示文字（已知 token 對應本地化訊息，否則退回 generic）。
  const messageFor = (token: string, seconds = 60) =>
    token === 'RATE_LIMITED'
      ? t('forgotPassword.rateLimited', { seconds })
      : Object.hasOwn(ERROR_TOKEN_KEYS, token)
        ? t(`forgotPassword.${ERROR_TOKEN_KEYS[token]}`)
        : t('forgotPassword.error');

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !email.trim()) return;
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const result = await requestPasswordReset({
        email,
        locale: locale as 'en' | 'zh' | 'zh-CN' | 'jp',
      });
      if (!result.success) {
        setError(messageFor(result.error, result.retryAfter));
        return;
      }
      setSuccess(t('forgotPassword.codeSent'));
      setStep('reset');
    } catch {
      setError(t('forgotPassword.error'));
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || step !== 'reset' || code.length !== 6 || !newPassword) return;
    setError('');
    setSuccess('');
    if (!newPasswordSchema.safeParse(newPassword).success) {
      setError(t('register.passwordHelp'));
      return;
    }
    setLoading(true);
    try {
      const result = await resetPassword({ email, code, new_password: newPassword });
      if (!result.success && result.code !== 'INTERNAL_ERROR') {
        setError(messageFor(result.error, result.retryAfter));
        return;
      }
      if (result.success) setSuccess(t('forgotPassword.success'));
      else setError(t('forgotPassword.unknown'));
      finish();
    } catch {
      // The server may have consumed the code. Reconcile by logging in once.
      setError(t('forgotPassword.unknown'));
      finish();
    } finally {
      setLoading(false);
    }
  };

  const finish = () => {
    setCode('');
    setNewPassword('');
    setStep('finished');
  };

  const handleResend = async () => {
    if (loading) return;
    setSuccess('');
    setError('');
    setLoading(true);
    try {
      const result = await requestPasswordReset({
        email,
        locale: locale as 'en' | 'zh' | 'zh-CN' | 'jp',
      });
      if (!result.success) {
        setError(messageFor(result.error, result.retryAfter));
        return;
      }
      setSuccess(t('forgotPassword.codeSent'));
    } catch {
      setError(t('forgotPassword.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t('forgotPassword.title')}</DialogTitle>
          <DialogDescription>
            {step === 'finished'
              ? t('forgotPassword.loginHint')
              : step === 'request'
                ? t('forgotPassword.step1Description')
                : t('forgotPassword.step2Description', { email })}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {success && (
          <Alert variant="success">
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>{success}</AlertDescription>
          </Alert>
        )}

        {step === 'finished' ? (
          <Button type="button" onClick={() => handleClose(false)}>
            {t('forgotPassword.returnLogin')}
          </Button>
        ) : step === 'request' ? (
          <form onSubmit={handleRequest} className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="reset-email">{t('forgotPassword.email')}</Label>
              <Input
                id="reset-email"
                disabled={loading}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleClose(false)}>
                {tCommon('cancel')}
              </Button>
              <Button type="submit" disabled={loading || !email.trim()}>
                {loading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                    <span>{t('submitting')}</span>
                  </>
                ) : (
                  t('forgotPassword.sendCode')
                )}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form onSubmit={handleReset} className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="reset-code">{t('forgotPassword.code')}</Label>
              <Input
                id="reset-code"
                disabled={loading}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                maxLength={6}
              />
              <p className="text-[0.8rem] text-muted-foreground">{t('forgotPassword.codeHelp')}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="reset-password">{t('forgotPassword.newPassword')}</Label>
              <PasswordInput
                label={t('forgotPassword.newPassword')}
                aria-describedby="reset-password-help"
                id="reset-password"
                autoComplete="new-password"
                disabled={loading}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={NEW_PASSWORD_MIN_LENGTH}
              />
              <NewPasswordHint id="reset-password-help" value={newPassword} />
            </div>

            <DialogFooter className="gap-2 sm:justify-between">
              <Button type="button" variant="ghost" onClick={handleResend} disabled={loading}>
                {t('forgotPassword.resend')}
              </Button>
              <Button type="submit" disabled={loading || code.length !== 6 || !newPassword}>
                {loading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                    <span>{t('submitting')}</span>
                  </>
                ) : (
                  t('forgotPassword.submit')
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
