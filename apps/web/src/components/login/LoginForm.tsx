'use client';

import { useState } from 'react';
import { NewPasswordHint, PasswordInput } from '@/components/PasswordInput';
import { NEW_PASSWORD_MIN_LENGTH, newPasswordSchema } from '@travel-budget/contracts';
import { JourneyDemo } from '@/components/trips/JourneyDemo';
import { Link } from '@/i18n/navigation';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { login, register } from '@/lib/webSession';
import ForgotPasswordModal from './ForgotPasswordModal';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { trackProductEvent } from '@/lib/productEvents';
import { clearSessionResponseCaches } from '@/lib/sessionCaches';

interface LoginFormProps {
  hideBackToHome?: boolean;
  /** 登入/註冊成功後的站內導向目標（已在伺服端驗證過），預設 /trips */
  redirectTo?: string;
}

export default function LoginForm({ hideBackToHome = false, redirectTo }: LoginFormProps) {
  const t = useTranslations('auth');

  // We use key to force re-render tabs when checking isLogin,
  // but Shadcn Tabs controls state internally via value/onValueChange.
  // We'll sync isLogin with the tabs value.
  const [isLogin, setIsLogin] = useState(true);
  const [formData, setFormData] = useState({
    username: '',
    display_name: '',
    email: '',
    password: '',
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    if (!isLogin && !newPasswordSchema.safeParse(formData.password).success) {
      setError(t('register.passwordHelp'));
      return;
    }
    setLoading(true);

    try {
      // The previous account may have expired without logging out. Clear its
      // shared pages before the browser can adopt the next session.
      await clearSessionResponseCaches();
      const result = isLogin
        ? await login({ username: formData.username, password: formData.password })
        : await register({
            username: formData.username,
            display_name: formData.display_name,
            email: formData.email,
            password: formData.password,
          });

      if (!result.success) {
        setLoading(false);
        if (result.code === 'RATE_LIMITED')
          setError(t('register.rateLimited', { seconds: result.retryAfter ?? 60 }));
        else if (isLogin && result.code === 'UNAUTHORIZED') setError(t('login.invalidCredentials'));
        else if (!isLogin && result.code === 'CONFLICT') setError(t('register.conflict'));
        else setError(isLogin ? t('login.error') : t('register.error'));
        return;
      }

      if (!isLogin) {
        trackProductEvent('activation_step', { step: 'registered' });
        if (result.data === 'loginRequired') {
          setIsLogin(true);
          setFormData({ username: formData.username, password: '', display_name: '', email: '' });
          setError(t('register.loginRequired'));
          setLoading(false);
          return;
        }
      }
      // Rebuild RootLayout with the authenticated user's isolated query cache.
      window.location.assign(redirectTo ?? ROUTES.TRIPS);
    } catch {
      setLoading(false);
      setError(isLogin ? t('login.error') : t('register.error'));
    }
  };

  const handleTabChange = (value: string) => {
    if (isLogin !== (value === 'login')) setFormData((old) => ({ ...old, password: '' }));
    setIsLogin(value === 'login');
    setError('');
  };

  return (
    <>
      <div className="rounded-2xl border border-border bg-card/70 p-6 text-card-foreground shadow-xl shadow-black/[0.03] backdrop-blur-sm sm:p-10 dark:shadow-black/20">
        {/* 標題 */}
        <h1 className="mb-2 text-center text-2xl font-bold text-foreground">
          {isLogin ? t('login.title') : t('register.title')}
        </h1>
        <p className="text-center text-muted-foreground mb-8 text-sm sm:text-base">
          {isLogin ? t('login.subtitle') : t('register.subtitle')}
        </p>

        {/* Tabs */}
        <Tabs
          value={isLogin ? 'login' : 'register'}
          onValueChange={handleTabChange}
          className="w-full mb-8"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="login" disabled={loading}>
              {t('login.loginButton')}
            </TabsTrigger>
            <TabsTrigger value="register" disabled={loading}>
              {t('register.registerButton')}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {/* 錯誤訊息 */}
        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* 表單 */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="username">{t('login.username')}</Label>
            <Input
              id="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={formData.username}
              onChange={(e) => setFormData({ ...formData, username: e.target.value })}
              required
              minLength={3}
            />
          </div>

          {!isLogin && (
            <>
              <div className="space-y-2">
                <Label htmlFor="display_name">{t('register.displayName')}</Label>
                <Input
                  id="display_name"
                  autoComplete="nickname"
                  value={formData.display_name}
                  onChange={(e) => setFormData({ ...formData, display_name: e.target.value })}
                  required={!isLogin}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">{t('register.email')}</Label>
                <Input
                  id="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  required
                />
                <p className="text-[0.8rem] text-muted-foreground">{t('register.emailHelp')}</p>
              </div>
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="password">{t('login.password')}</Label>
            <PasswordInput
              key={isLogin ? 'login' : 'register'}
              label={t('login.password')}
              aria-describedby={isLogin ? undefined : 'register-password-help'}
              id="password"
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              disabled={loading}
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              required
              minLength={isLogin ? undefined : NEW_PASSWORD_MIN_LENGTH}
            />
            {!isLogin && <NewPasswordHint id="register-password-help" value={formData.password} />}
          </div>

          {isLogin && (
            <div className="text-right mb-6">
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => {
                  setFormData((old) => ({ ...old, password: '' }));
                  setForgotPasswordOpen(true);
                }}
                className="text-muted-foreground hover:text-primary px-0 font-normal"
              >
                {t('forgotPassword.link')}
              </Button>
            </div>
          )}

          {/* Spacer if not login to keep layout consistent or just rely on space-y-4 */}
          <div className={isLogin ? '' : 'pt-2'}>
            <Button
              type="submit"
              className="w-full text-lg py-6 font-semibold"
              disabled={
                loading ||
                !formData.username.trim() ||
                !formData.password ||
                (!isLogin && (!formData.display_name.trim() || !formData.email.trim()))
              }
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 h-6 w-6 animate-spin" aria-hidden />
                  <span>{t('submitting')}</span>
                </>
              ) : isLogin ? (
                t('login.loginButton')
              ) : (
                t('register.registerButton')
              )}
            </Button>
          </div>
        </form>
        {isLogin && (
          <div className="mt-3 grid">
            <JourneyDemo
              disabled={loading}
              onFinish={() => {
                handleTabChange('register');
                requestAnimationFrame(() => document.getElementById('username')?.focus());
              }}
            />
          </div>
        )}

        {/* 返回首頁 */}
        {!hideBackToHome && (
          <div className="mt-6 text-center">
            <Button variant="ghost" asChild className="text-muted-foreground hover:text-foreground">
              <Link href="/">
                <ArrowLeft className="mr-2 h-4 w-4" />
                {t('login.backToHome')}
              </Link>
            </Button>
          </div>
        )}
      </div>

      {forgotPasswordOpen && (
        <ForgotPasswordModal open onClose={() => setForgotPasswordOpen(false)} />
      )}
    </>
  );
}
