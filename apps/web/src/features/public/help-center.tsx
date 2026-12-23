'use client';
// Public help centre `/help-center` + guide `/help/[slug]` (route map §3.1 "public help centre", PUB-04,
// Figma "PUB — … Landing & help" + "HELP — Help & support (merchant)" public part): search (`?q=`), the 8 categories
// with their guide counts (`?category=`), the guides list, a guide = `CmsEntry(help)` (same content as the in-app help
// center, which opens guides in its side sheet). States: published · search results · [FE] no match · none published ·
// error (Réessayer) · guide 404 · locale fallback banner.
import { formatDate, HELP_CATEGORIES, type AppLocale, type HelpArticleDto, type HelpCategory } from '@djaber/shared';
import { SearchInput, buttonClass, cn } from '@djaber/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { countByCategory } from '@/features/help/logic';
import { Link, useRouter } from '@/i18n/navigation';
import { useLocaleCode, useT } from '@/lib/i18n';
import type { Read } from '@/lib/public-fetch';
import { helpHref, searchable, supportMailto, tied, type HelpQuery } from './logic';
import { BOARD, LARGE_BUTTON, PageTitle, PublicPage, formStyle } from './page';
import { CmsBody, FallbackBanner, PreviewBanner, PublicError, ReadingColumn } from './shared';

function GuideList({ items, testid }: { items: HelpArticleDto[]; testid: string }) {
  const locale = useLocaleCode();
  return (
    <ul className="m-0 list-none divide-y divide-line-edge border-y border-line-edge p-0" data-testid={testid}>
      {items.map((a) => (
        <li key={a.key}>
          <Link href={`/help/${encodeURIComponent(a.key)}`} className="group flex items-center gap-4 py-5" data-testid="help-guide" lang={a.locale !== locale ? a.locale : undefined}>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[18px] font-medium leading-snug text-text-primary underline-offset-4 [overflow-wrap:anywhere] group-hover:underline">{tied(a.title)}</span>
              {a.excerpt ? <span className="text-pretty text-[15px] leading-relaxed text-text-secondary [overflow-wrap:anywhere]">{tied(a.excerpt)}</span> : null}
            </span>
            <ChevronRight className="size-5 shrink-0 text-text-muted group-hover:text-text-primary rtl:rotate-180" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SearchForm({ initial, category }: { initial: string; category: HelpCategory | null }) {
  const t = useT();
  const router = useRouter();
  const [q, setQ] = useState(initial);
  const [short, setShort] = useState(false);
  return (
    <form
      className={cn(formStyle, 'flex w-full max-w-[720px] flex-col gap-2')}
      onSubmit={(e) => {
        e.preventDefault();
        // the field debounces its onChange: read what is typed right now
        const v = (e.currentTarget.querySelector('input[type=search]') as HTMLInputElement | null)?.value.trim() ?? q.trim();
        if (v && !searchable(v)) return setShort(true);
        setShort(false);
        router.push(helpHref({ q: v, category }));
      }}
    >
      <div className="flex gap-2.5 max-[419px]:flex-col">
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setShort(false);
            if (!v) router.push(helpHref({ category }));
          }}
          label={t('public.help.search.label')}
          placeholder={t('public.help.search.placeholder')}
          clearLabel={t('list.clearSearch')}
          className="min-w-0 flex-1"
        />
        <button type="submit" className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })} data-testid="help-search-submit">
          {t('public.help.search.submit')}
        </button>
      </div>
      {short ? <p role="alert" className="text-accent-alert">{t('public.help.search.short')}</p> : null}
    </form>
  );
}

/** The 8 categories: a column beside the guides, a strip under the search on phones and tablets (the chosen one in sight). */
function Categories({ query, counts }: { query: HelpQuery; counts: Record<HelpCategory, number> }) {
  const t = useT();
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = strip.current;
    const el = box?.querySelector('[aria-current]');
    if (!box || !el || box.scrollWidth <= box.clientWidth) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right) box.scrollLeft += r.left - b.left - (b.width - r.width) / 2;
  }, [query.category]);
  return (
    <nav
      ref={strip}
      aria-label={t('public.help.categories')}
      className="flex gap-2.5 max-lg:-mx-4 max-lg:overflow-x-auto max-lg:px-4 max-lg:[scrollbar-width:none] md:max-lg:-mx-12 md:max-lg:px-12 lg:sticky lg:top-24 lg:flex-col lg:gap-0 lg:self-start [@media(max-height:719px)]:lg:static"
      data-testid="help-categories"
    >
      {HELP_CATEGORIES.map((c) => {
        const active = query.category === c;
        return (
          <Link
            key={c}
            href={helpHref({ q: query.q, category: active ? null : c })}
            aria-current={active ? 'true' : undefined}
            data-testid={`help-category-${c}`}
            className={cn(
              'group flex flex-col gap-1 max-lg:w-[236px] max-lg:shrink-0 max-lg:rounded-[14px] max-lg:border max-lg:px-4 max-lg:py-3.5 lg:-mx-4 lg:rounded-[14px] lg:px-4 lg:py-3',
              active ? 'border-text-primary bg-text-primary text-ink-base' : 'border-line-edge text-text-primary max-lg:bg-ink-raised lg:hover:bg-ink-raised',
            )}
          >
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-[16px] font-medium leading-snug">{t(`help.category.${c}`)}</span>
              <span className={cn('shrink-0 text-[14px]', active ? 'text-ink-base/70' : 'text-text-muted')}>{t('help.category.count', { count: counts[c] })}</span>
            </span>
            <span className={cn('text-[14px] leading-snug', active ? 'text-ink-base/70' : 'text-text-muted')}>{t(`help.category.${c}.description`)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function PublicHelpCenter({ query, all, results }: { query: HelpQuery; all: Read<HelpArticleDto[]>; results: Read<HelpArticleDto[]> | null }) {
  const t = useT();
  const filtering = results !== null;
  const list = filtering ? (results.ok ? results.data : []) : all.ok ? all.data : [];
  return (
    <PublicPage data-testid="public-help">
      <div className="flex flex-col gap-7 md:gap-8">
        <PageTitle title={t('public.help.title')} sub={t('public.help.sub')} />
        <SearchForm initial={query.q} category={query.category} />
      </div>
      {!all.ok ? (
        <PublicError refId={all.ref} />
      ) : (
        <div className="grid gap-x-16 gap-y-9 lg:grid-cols-[340px_minmax(0,1fr)] xl:gap-x-24">
          <Categories query={query} counts={countByCategory(all.data)} />
          <section className="flex flex-col gap-4" aria-labelledby="help-list-title">
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
              <h2 id="help-list-title" className="text-[20px] font-semibold leading-snug [overflow-wrap:anywhere] md:text-[22px]">
                {query.q && searchable(query.q) ? t('public.help.results', { q: query.q }) : query.category ? t(`help.category.${query.category}`) : t('public.help.all')}
              </h2>
              {filtering ? (
                <Link href="/help-center" className="py-2.5 text-[15px] text-text-secondary underline decoration-line-lit underline-offset-4 hover:text-text-primary" data-testid="help-clear">
                  {t('action.clearFilters')}
                </Link>
              ) : null}
            </div>
            {filtering && !results.ok ? (
              <PublicError refId={results.ref} />
            ) : list.length === 0 ? (
              <div className="flex flex-col gap-1.5 border-y border-line-edge py-8">
                <h3 className="text-[18px] font-medium leading-snug">{t(filtering ? 'public.help.empty.title' : 'public.help.none')}</h3>
                {filtering ? <p className="text-[16px] text-text-secondary">{t('public.help.empty.description')}</p> : null}
              </div>
            ) : (
              <GuideList items={list} testid={filtering ? 'help-results' : 'help-all'} />
            )}
          </section>
        </div>
      )}
      <ContactCard />
    </PublicPage>
  );
}

function ContactCard() {
  const t = useT();
  return (
    <div className={cn(BOARD, 'flex flex-col gap-5 px-5 py-6 sm:px-8 md:flex-row md:items-center md:justify-between md:gap-10')}>
      <p className="min-w-0 text-pretty text-[16px] leading-relaxed text-text-secondary">{tied(t('public.help.contact.sub'))}</p>
      <a href={supportMailto(t('public.contact.subject'))} className={buttonClass({ variant: 'primary', className: cn('shrink-0', LARGE_BUTTON) })} data-testid="help-contact">
        {t('public.help.contact')}
      </a>
    </div>
  );
}

export function PublicHelpArticle({ article, related }: { article: HelpArticleDto & { preview?: boolean }; related: HelpArticleDto[] }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const cat = (HELP_CATEGORIES as readonly string[]).includes(article.category ?? '') ? (article.category as HelpCategory) : null;
  return (
    <ReadingColumn data-testid="public-help-article" data-key={article.key}>
      <nav aria-label={t('public.help.article.back')} className="-my-2.5 flex flex-wrap items-center gap-x-2 text-[15px] text-text-secondary">
        <Link href="/help-center" className="inline-flex items-center gap-1 py-2.5 hover:text-text-primary">
          <ChevronLeft className="-ms-1 size-5 rtl:rotate-180" aria-hidden />
          {t('public.help.article.back')}
        </Link>
        {cat ? (
          <>
            <span aria-hidden>·</span>
            <Link href={helpHref({ category: cat })} className="py-2.5 hover:text-text-primary">
              {t(`help.category.${cat}`)}
            </Link>
          </>
        ) : null}
      </nav>
      {article.preview ? <PreviewBanner /> : null}
      {article.fallback ? <FallbackBanner requested={article.requestedLocale} /> : null}
      <header className="flex flex-col gap-3">
        <PageTitle document title={article.title} lang={article.locale !== locale ? article.locale : undefined} />
        {article.publishedAt ? <p className="text-[15px] text-text-muted">{t('help.article.updated', { date: formatDate(article.publishedAt, locale) })}</p> : null}
      </header>
      <div lang={article.locale !== locale ? article.locale : undefined}>
        <CmsBody body={article.body ?? article.excerpt} />
      </div>
      {related.length ? (
        <section className="flex flex-col gap-4 pt-6" aria-labelledby="help-related">
          <h2 id="help-related" className="text-[20px] font-semibold leading-snug">
            {t('public.help.article.related')}
          </h2>
          <GuideList items={related} testid="help-related" />
        </section>
      ) : null}
      <ContactCard />
    </ReadingColumn>
  );
}
