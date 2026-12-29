'use server';

import { getTranslations } from 'next-intl/server';
import { deletionPreview, permanentlyDeleteAccount } from '@/lib/accountDeletion';
import { withAccountManagement } from './withAccountManagement';

export async function getAccountDeletionPreview(expectedAccount: string) {
  return withAccountManagement(expectedAccount, ({ db }, session) => deletionPreview(db, session));
}

export async function deleteAccount(input: unknown, expectedAccount: string) {
  return withAccountManagement(expectedAccount, async ({ db, context }, session) => {
    const t = await getTranslations('settings.deletion');
    return permanentlyDeleteAccount(db, session, context, input, t('deletedName'));
  });
}
