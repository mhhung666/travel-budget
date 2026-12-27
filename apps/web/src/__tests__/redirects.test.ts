import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sanitizeInternalPath } from '@/lib/redirects';
import Home from '@/app/(marketing)/page';
import LoginPage from '@/app/(auth)/login/page';
import HomePage from '@/components/home/HomePage';

const mocks = vi.hoisted(() => ({ user: vi.fn(), redirect: vi.fn() }));
vi.mock('@/actions', () => ({ getCurrentUser: mocks.user }));
vi.mock('@/i18n/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/components/home/HomePage', () => ({ default: vi.fn() }));

describe('sanitizeInternalPath', () => {
  it('接受站內相對路徑', () => {
    expect(sanitizeInternalPath('/join/24saql')).toBe('/join/24saql');
    expect(sanitizeInternalPath('/trips/abc123?tab=expenses')).toBe('/trips/abc123?tab=expenses');
  });

  it('拒絕空值或重複參數', () => {
    expect(sanitizeInternalPath(undefined)).toBeNull();
    expect(sanitizeInternalPath(null)).toBeNull();
    expect(sanitizeInternalPath('')).toBeNull();
    expect(sanitizeInternalPath(['/trips', '/settings'])).toBeNull();
  });

  it('拒絕外部與 protocol-relative 網址（open redirect）', () => {
    expect(sanitizeInternalPath('https://evil.com')).toBeNull();
    expect(sanitizeInternalPath('//evil.com')).toBeNull();
    expect(sanitizeInternalPath('/\\evil.com')).toBeNull();
    expect(sanitizeInternalPath('javascript:alert(1)')).toBeNull();
    expect(sanitizeInternalPath('/\t/evil.com')).toBeNull();
    expect(sanitizeInternalPath('/\n\\evil.com')).toBeNull();
    expect(sanitizeInternalPath('/\r/evil.com')).toBeNull();
  });
});

describe('Web 登入導向', () => {
  const target = '/oauth/authorize?state=test&redirect_uri=https%3A%2F%2Fexample.org%2Fcallback';
  const params = (redirect?: string | string[]) => ({
    searchParams: Promise.resolve({ redirect }),
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.user.mockResolvedValue({ success: true, data: { id: 'member' } });
    mocks.redirect.mockImplementation(() => {
      throw new Error('redirect');
    });
  });

  it('保留 OAuth 的巢狀參數，交給登入表單時不重複編碼', async () => {
    await expect(LoginPage(params(target))).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenCalledWith('/?redirect=' + encodeURIComponent(target));
    mocks.user.mockResolvedValue({ success: true, data: null });
    const view = await Home(params(target));
    expect(view.type).toBe(HomePage);
    expect(view.props.redirectTo).toBe(target);
    expect(mocks.redirect).toHaveBeenCalledTimes(1);
  });

  it('一般已登入瀏覽仍由伺服器轉址，無效的目的地回到旅行列表', async () => {
    await expect(Home(params('/join/abcdef'))).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenCalledWith('/join/abcdef');
    await expect(Home(params(['/trips', '/settings']))).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenLastCalledWith('/trips');
  });

  it('登入入口拒絕重複參數，不將多個網址合併成新的目的地', async () => {
    await expect(LoginPage(params(['/join/abcdef', '/settings']))).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenCalledWith('/');
  });
});
