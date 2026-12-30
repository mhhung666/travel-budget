import { getCurrentUser } from '@/actions';
import { AppShell } from '@/components/layout/AppShell';
import { StatsStartup } from '@/components/stats/StatsStartup';
import { MapLoadingBoundary } from '@/components/map/MapLoadingBoundary';

export const dynamic = 'force-dynamic';

/**
 * App Shell layout：server 端取 session 一次注入 shell，各頁不再自帶
 * Navbar / user 映射 / pt-24。
 *
 * 這裡**不做**登入導向：真正私密的頂層頁（/trips、/settings、/stats、
 * /wrapped）已由 proxy.ts 精確比對保護。/map 由頁面提示訪客登入，
 * /trips/[id]/* 則允許訪客用 hash_code 公開唯讀檢視。
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const result = await getCurrentUser();
  const user = result.success ? result.data : null;

  return (
    <StatsStartup>
      <MapLoadingBoundary>
        <AppShell
          user={
            user
              ? {
                  id: user.id,
                  username: user.username,
                  display_name: user.display_name,
                  email: user.email,
                  avatar_url: user.avatar_url,
                }
              : null
          }
        >
          {children}
        </AppShell>
      </MapLoadingBoundary>
    </StatsStartup>
  );
}
