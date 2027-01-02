'use client';

import { useRef, useState } from 'react';
import { NewPasswordHint, PasswordInput } from '@/components/PasswordInput';
import { NEW_PASSWORD_MIN_LENGTH, newPasswordSchema } from '@travel-budget/contracts';
import { JourneyDemo } from '@/components/trips/JourneyDemo';
import { Link } from '@/i18n/navigation';
import { ArrowLeft, ArrowRight, Loader2, AlertCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { login, register } from '@/lib/webSession';
import ForgotPasswordModal from './ForgotPasswordModal';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { trackProductEvent } from '@/lib/productEvents';
import { clearSessionResponseCaches } from '@/lib/sessionCaches';

interface LoginFormProps {
  hideBackToHome?: boolean;
  /** 登入/註冊成功後的站內導向目標（已在伺服端驗證過），預設 /trips */
  redirectTo?: string;
  /** Keep a friend invitation fragment in this document through authentication. */
  friendInvite?: boolean;
}

export default function LoginForm({
  hideBackToHome = false,
  redirectTo,
  friendInvite = false,
}: LoginFormProps) {
  const t = useTranslations('auth');

  const username = useRef<HTMLInputElement>(null);
  const Heading = hideBackToHome ? 'h2' : 'h1';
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
      // A hash-only navigation would retain the guest QueryClient on a friend invitation.
      if (friendInvite) {
        window.location.reload();
      } else {
        window.location.assign(redirectTo ?? ROUTES.TRIPS);
      }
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

  const startRegistration = () => {
    if (loading) return;
    if (isLogin) handleTabChange('register');
    requestAnimationFrame(() => username.current?.focus());
  };

  const fields = (
    <>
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
            ref={username}
            id="username"
            autoComplete="username"
            disabled={loading}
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
                disabled={loading}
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
                disabled={loading}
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
          <div className="text-right">
            <Button
              type="button"
              variant="link"
              size="sm"
              disabled={loading}
              onClick={() => {
                setFormData((old) => ({ ...old, password: '' }));
                setForgotPasswordOpen(true);
              }}
              className="h-auto max-w-full whitespace-normal px-0 font-normal text-muted-foreground hover:text-primary"
            >
              {t('forgotPassword.link')}
            </Button>
          </div>
        )}

        <div className={isLogin ? '' : 'pt-2'}>
          <Button
            type="submit"
            className="h-auto min-h-12 w-full whitespace-normal py-3 text-base font-semibold"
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
      {!isLogin && hideBackToHome && (
        <a
          className="mt-2 flex min-h-11 items-center justify-center text-center text-sm text-primary underline underline-offset-4"
          href={friendInvite ? ROUTES.PRIVACY + '#friends' : '#sharing'}
          target={friendInvite ? '_blank' : undefined}
          rel={friendInvite ? 'noreferrer' : undefined}
        >
          {t('register.sharing')}
        </a>
      )}
    </>
  );

  return (
    <>
      {!friendInvite && (
        <div className="mt-5 flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 lg:justify-start">
          {hideBackToHome && (
            <Button
              type="button"
              disabled={loading}
              onClick={startRegistration}
              className="h-auto min-h-12 max-w-full whitespace-normal rounded-xl px-5 py-3 font-semibold [overflow-wrap:anywhere]"
            >
              {t(redirectTo ? 'register.title' : 'register.startTrip')}
              <ArrowRight aria-hidden />
            </Button>
          )}
          <JourneyDemo disabled={loading} onFinish={startRegistration} />
        </div>
      )}
      <aside
        id="account"
        tabIndex={-1}
        aria-labelledby="account-title"
        className="mx-auto mt-5 w-full min-w-0 max-w-md scroll-mt-4 self-center rounded-2xl border border-border bg-card p-[min(1.75rem,5vw)] text-card-foreground shadow-xl shadow-black/[0.04] [overflow-wrap:anywhere] sm:mt-8 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:mt-0 dark:shadow-black/20"
      >
        <Heading id="account-title" className="mb-4 text-center text-xl font-bold text-foreground">
          {isLogin ? t('login.title') : t('register.title')}
        </Heading>

        {/* Tabs */}
        <Tabs
          value={isLogin ? 'login' : 'register'}
          onValueChange={handleTabChange}
          className="w-full"
        >
          <TabsList
            aria-labelledby="account-title"
            className="grid w-full grid-cols-2 [&_button]:h-auto [&_button]:whitespace-normal [&_button]:px-1"
          >
            <TabsTrigger value="login" disabled={loading}>
              {t('login.loginButton')}
            </TabsTrigger>
            <TabsTrigger value="register" disabled={loading}>
              {t('register.registerButton')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="login" className="mt-5" tabIndex={-1}>
            {isLogin && fields}
          </TabsContent>
          <TabsContent value="register" className="mt-5" tabIndex={-1}>
            {!isLogin && fields}
          </TabsContent>
        </Tabs>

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
      </aside>

      {forgotPasswordOpen && (
        <ForgotPasswordModal open onClose={() => setForgotPasswordOpen(false)} />
      )}
    </>
  );
}
