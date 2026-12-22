'use client';
// /admin/account — « Profil » of the admin user menu (08 §7.11). The signed-in person's own profile and security (password,
// 2FA, sessions) inside the admin shell: a platform account may own no shop, and the merchant app's /settings/profile
// then leads to « Créer mon espace » (owner's test of 22/12: an admin button must not open the admin's own shop).
// Same two screens as the merchant app's Settings › Profil and Settings › Sécurité (they only read and write /me).
import { PillTabs } from '@djaber/ui';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ProfilePage from '@/app/[locale]/(app)/settings/profile/page';
import SecurityPage from '@/app/[locale]/(app)/settings/security/page';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';

function Account() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const tab = useSearchParams().get('tab') === 'security' ? 'security' : 'profile';
  return (
    <div className="flex flex-col gap-5" data-testid="admin-account">
      <PillTabs
        label={t('admin.account.tabs')}
        value={tab}
        onChange={(k) => router.replace(k === 'security' ? `${pathname}?tab=security` : pathname)}
        tabs={[
          { key: 'profile', label: t('admin.account.tab.profile') },
          { key: 'security', label: t('admin.account.tab.security') },
        ]}
      />
      {tab === 'security' ? <SecurityPage /> : <ProfilePage />}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Account />
    </Suspense>
  );
}
