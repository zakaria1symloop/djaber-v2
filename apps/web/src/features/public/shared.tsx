'use client';
// Shared pieces of the server-rendered public pages (12 §27 / GLOBAL states): Markdown body of a CMS entry, locale
// fallback banner ("affiché en français"), admin preview banner, error state with "Réessayer" (offline aware),
// skeletons that match the content (no layout shift), the public 404 with search and links.
import { ErrorState, SearchInput, Skeleton, buttonClass } from '@djaber/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type HTMLAttributes, type ReactNode } from 'react';
import { articleBlocks } from '@/features/help/logic';
import { Link, useRouter as useLocaleRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { tied } from './logic';
import { LARGE_BUTTON, Note, PageTitle, PublicPage, calm, formStyle } from './page';

/** Light Markdown of a CMS body (`#` headings, `- ` lists, paragraphs) rendered as text — never as HTML. */
export function CmsBody({ body, className, headingLevel = 2 }: { body: string; className?: string; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className={className ?? 'flex flex-col gap-4'} data-testid="cms-body">
      {articleBlocks(body).map((b, i) =>
        b.kind === 'h' ? (
          <H key={i} className="mt-4 text-[20px] font-semibold leading-snug text-text-primary first:mt-0 [overflow-wrap:anywhere] md:text-[22px]">
            {tied(b.text)}
          </H>
        ) : b.kind === 'ul' ? (
          <ul key={i} className="ms-5 flex list-disc flex-col gap-2 text-[16px] leading-[1.7] text-text-secondary md:text-[17px]">
            {b.items.map((it, j) => (
              <li key={j} className="[overflow-wrap:anywhere]">
                {tied(it)}
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-wrap text-pretty text-[16px] leading-[1.7] text-text-secondary [overflow-wrap:anywhere] md:text-[17px]">
            {tied(b.text)}
          </p>
        ),
      )}
    </div>
  );
}

/** "Cette page n’est pas encore disponible en العربية — version française affichée." (PUB-03 LANGUE MANQUANTE) */
export function FallbackBanner({ requested }: { requested: string }) {
  const t = useT();
  return (
    <Note>
      <span data-testid="cms-fallback">{t('public.fallback.banner', { language: t(`public.lang.${requested}`) })}</span>
    </Note>
  );
}

export function PreviewBanner() {
  const t = useT();
  return (
    <Note>
      <span data-testid="cms-preview">{t('public.preview.banner')}</span>
    </Note>
  );
}

/** Error of a server read (API down / 5xx): offline aware, "Réessayer" re-renders the page on the server. */
export function PublicError({ refId }: { refId: string }) {
  const t = useT();
  const router = useRouter();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  return (
    <div className={`w-full ${calm}`} data-testid="public-error">
      <ErrorState
        title={t('public.error.title')}
        description={offline ? t('public.error.offline') : t('public.error.description', { ref: refId })}
        action={{ label: t('action.retry'), onClick: () => router.refresh() }}
      />
    </div>
  );
}

/** Whole-page error state of a public page. */
export function PublicErrorPage({ refId }: { refId: string }) {
  return (
    <ReadingColumn>
      <PublicError refId={refId} />
    </ReadingColumn>
  );
}

/** Reading column of a CMS / help / legal page. */
export function ReadingColumn(props: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return <PublicPage narrow {...props} />;
}

/** Skeleton of a CMS page: title + 8 lines (12 §27 "SQUELETTE titre + 8 lignes"). */
export function CmsSkeleton() {
  const t = useT();
  return (
    <ReadingColumn>
      <div role="status" aria-label={t('common.loading')} aria-busy="true" className="flex flex-col gap-3" data-testid="public-skeleton">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-3 w-48" />
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className={i % 3 === 2 ? 'h-4 w-2/3' : 'h-4 w-full'} />
        ))}
      </div>
    </ReadingColumn>
  );
}

/** Public 404 (PUB-04 "404 : « Page introuvable » + recherche + liens (accueil, aide, statut)"). */
export function PublicNotFound() {
  const t = useT();
  const router = useLocaleRouter();
  const [q, setQ] = useState('');
  return (
    <PublicPage narrow data-testid="public-not-found">
      <PageTitle title={t('public.notFound.title')} sub={t('public.notFound.description')} />
      <form
        className={`w-full ${formStyle}`}
        onSubmit={(e) => {
          e.preventDefault();
          // the field debounces its onChange: read what is typed right now
          const v = (e.currentTarget.querySelector('input[type=search]') as HTMLInputElement | null)?.value.trim() ?? q.trim();
          router.push(v ? `/help-center?q=${encodeURIComponent(v)}` : '/help-center');
        }}
      >
        <SearchInput value={q} onChange={setQ} label={t('public.help.search.label')} placeholder={t('public.help.search.placeholder')} clearLabel={t('list.clearSearch')} className="w-full" />
      </form>
      <div className="flex flex-wrap gap-2.5">
        <Link href="/" className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })}>
          {t('public.notFound.home')}
        </Link>
        <Link href="/help-center" className={buttonClass({ className: LARGE_BUTTON })}>
          {t('public.notFound.help')}
        </Link>
        <Link href="/status" className={buttonClass({ className: LARGE_BUTTON })}>
          {t('public.notFound.status')}
        </Link>
      </div>
    </PublicPage>
  );
}
