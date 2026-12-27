import { getCurrentUser } from '@/actions';
import { ROUTES } from '@/constants/routes';
import { redirect } from '@/i18n/navigation';
import { sanitizeInternalPath } from '@/lib/redirects';
import HomePage from '@/components/home/HomePage';

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string | string[] }>;
}) {
  const { redirect: redirectParam } = await searchParams;
  const redirectTo = sanitizeInternalPath(redirectParam);

  const result = await getCurrentUser();

  if (result.success && result.data) {
    redirect(redirectTo ?? ROUTES.TRIPS);
  }

  return <HomePage redirectTo={redirectTo ?? undefined} />;
}
