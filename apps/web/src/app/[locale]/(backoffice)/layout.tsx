import { Suspense, type ReactNode } from 'react';
import { AdminShell } from '@/components/shell/admin-shell';
import { BoSearch } from '@/features/backoffice/home/search';
import { FullMessages } from '@/lib/server-messages';

// (backoffice) — the new back office (docs/specs/15-back-office-v3.md): requires a session and User.platformRole.
export default async function BackofficeLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return (
    <FullMessages locale={locale}>
      <Suspense>
        <AdminShell variant="backoffice">
          {children}
          {/* « Chercher partout » — Ctrl K on every screen of the back office */}
          <BoSearch />
        </AdminShell>
      </Suspense>
    </FullMessages>
  );
}
