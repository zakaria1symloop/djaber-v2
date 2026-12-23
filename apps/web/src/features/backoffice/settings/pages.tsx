'use client';
// /backoffice/settings — « Configuration » of the new back office (docs/specs/15-back-office-v3.md §5.10; Figma BO-08
// `1133:47230`, BO-08b `1165:45318`, BO-08c `1165:46021`, BO-08d `1165:46590`, BO-08e `1165:47161`, BO-08f `1165:47640`,
// BO-08g `1165:48101`, BO-08h `1165:48899`). ONE page with a rail of sections (`?section=`; the first one has no
// parameter): Offres · Contenus · Application & service · Règles & limites · Équipe · Tâches en échec. A section the role
// cannot read is left out of the rail; inside a section the sub-tabs live in `?tab=` and each holds at most ONE table.
// The editors and dialogs are the tested ones of the old admin screens, in the new layout.
import { AdminForbidden } from '@/features/admin/admin-page';
import { usePlatform } from '@/features/admin/platform';
import { AppSection } from './app-section';
import { ContentsSection } from './contents-section';
import { JobsSection } from './jobs-section';
import { OffersSection } from './offers-section';
import { SettingsRail, useSettingsNav } from './parts';
import { RulesSection } from './rules-section';
import { TeamSection } from './team-section';

export function BoSettingsPage() {
  const nav = useSettingsNav();
  const { role } = usePlatform();
  // no section at all: the role reads nothing here (the API refuses too)
  if (!nav.section) return <AdminForbidden role={role} />;
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[13rem_minmax(0,1fr)] xl:items-start" data-testid="bo-settings" data-section={nav.section}>
      <SettingsRail nav={nav} />
      <div className="min-w-0">
        {nav.section === 'offers' ? <OffersSection nav={nav} /> : null}
        {nav.section === 'contents' ? <ContentsSection nav={nav} /> : null}
        {nav.section === 'app' ? <AppSection /> : null}
        {nav.section === 'rules' ? <RulesSection /> : null}
        {nav.section === 'team' ? <TeamSection /> : null}
        {nav.section === 'jobs' ? <JobsSection nav={nav} /> : null}
      </div>
    </div>
  );
}
