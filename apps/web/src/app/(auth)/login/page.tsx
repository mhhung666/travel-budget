import { redirect } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { sanitizeInternalPath } from '@/lib/redirects';

// 登入表單在首頁（HomePage 內嵌），這裡只轉導；保留 ?redirect= 讓
// 登入後能回到原頁（例如 /join/[hashCode]）。
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string | string[] }>;
}) {
  const target = sanitizeInternalPath((await searchParams).redirect);
  redirect(target ? `${ROUTES.HOME}?redirect=${encodeURIComponent(target)}` : ROUTES.HOME);
}
