// Back office V3 (docs/specs/15-back-office-v3.md §6) — where each address of the old administration (`/admin/*`) lives in
// the new back office (`/backoffice/*`). One table for the web redirects and for the links the platform writes
// (notifications, e-mails, alerts), so an old link kept in a mailbox or a notification still opens the right screen.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Builds `path?…` keeping only the parameters that have a value. */
const withQuery = (path: string, params: Record<string, string | null | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
};

/**
 * The back-office address of an old admin address, or `null` when `path` is not under `/admin`.
 * `path` is given without the locale (`/admin/workspaces`), `search` as written in the link (`?sheet=…`, with or without `?`).
 * A record that had a side sheet in the old lists (`?sheet=<id>`) opens as the record's own page where the new back office
 * has one (a shop, a ticket), and as the same side sheet elsewhere.
 */
export function backofficePathOf(path: string, search = ''): string | null {
  const clean = path.replace(/\/+$/, '') || '/';
  if (clean !== '/admin' && !clean.startsWith('/admin/')) return null;
  const seg = clean.split('/').slice(2); // after '', 'admin'
  const q = new URLSearchParams(search.replace(/^\?/, ''));
  const get = (k: string) => q.get(k);
  const sheet = get('sheet');
  const id = (v: string | null | undefined) => (v && UUID.test(v) ? v : null);
  const BO = '/backoffice';

  switch (seg[0]) {
    case undefined:
      return BO;
    case 'workspaces': {
      const shop = id(seg[1]) ?? id(sheet);
      return shop ? `${BO}/shops/${shop}` : withQuery(`${BO}/shops`, { q: get('q') });
    }
    case 'users':
      return withQuery(`${BO}/shops`, { tab: 'accounts', q: get('q'), sheet: id(sheet) });
    case 'moderation': {
      const tab = get('tab');
      return withQuery(`${BO}/moderation`, { tab: tab === 'appeals' || tab === 'rules' ? tab : null, sheet: id(sheet) });
    }
    case 'reports':
      return withQuery(`${BO}/moderation`, { tab: 'reported', sheet: id(sheet) });
    case 'support': {
      if (seg[1] === 'canned-replies') return `${BO}/support?tab=canned`;
      const ticket = id(seg[1]) ?? id(sheet);
      return ticket ? `${BO}/support/${ticket}` : withQuery(`${BO}/support`, { q: get('q') });
    }
    case 'plans':
      return `${BO}/settings`;
    case 'subscriptions': {
      const tab = get('tab');
      // the purchases of credit packs sat in a tab « packs » of the old page: they are the tab « Crédits » now
      const to = tab === 'invoices' ? 'invoices' : tab === 'packs' ? 'credits' : tab === 'promos' ? 'promos' : null;
      return withQuery(`${BO}/payments`, { tab: to, status: get('status'), q: get('q'), sheet: to === 'invoices' ? id(sheet) : null });
    }
    case 'credits':
      return `${BO}/payments?tab=credits`;
    case 'ai':
      return `${BO}/ai?tab=models`;
    case 'presets':
      return `${BO}/ai?tab=presets`;
    case 'cms':
      return `${BO}/settings?section=contents`;
    case 'audit':
      return withQuery(`${BO}/journal`, { q: get('q'), sheet: id(sheet) });
    case 'health':
      return `${BO}/settings?section=jobs`;
    case 'settings':
      return `${BO}/settings?section=app`;
    case 'team':
      return `${BO}/settings?section=team`;
    case 'account':
      return withQuery(`${BO}/account`, { tab: get('tab') });
    case 'viewers': {
      // the read-only viewers are replaced by entering the shop: the link opens the record of the shop when it names one
      const shop = id(get('workspaceId')) ?? id(get('workspace'));
      return shop ? `${BO}/shops/${shop}` : `${BO}/shops`;
    }
    default:
      return BO;
  }
}

/** A link written by the platform (`/admin/support?sheet=…`): its back-office form; any other link is returned as given. */
export function backofficeLink(link: string): string {
  const hash = link.indexOf('#');
  const noHash = hash === -1 ? link : link.slice(0, hash);
  const cut = noHash.indexOf('?');
  const path = cut === -1 ? noHash : noHash.slice(0, cut);
  const search = cut === -1 ? '' : noHash.slice(cut);
  // « Paramètres › Meta » of the old settings page has its own screen
  if (path === '/admin/settings' && hash !== -1 && link.slice(hash) === '#meta') return '/backoffice/social/meta';
  return backofficePathOf(path, search) ?? link;
}
