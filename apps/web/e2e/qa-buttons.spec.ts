// QA sweep (on demand: QA_BUTTONS=<area>, area = merchant | admin | backoffice | public) — every visible button, row-menu item, bulk
// action and switch of every page is clicked once, then every button INSIDE each dialog it opens, and what each one does is
// recorded: the dialog it opens (its title), the page it leads to (its heading), the request it sends, an answer in error,
// a red toast, a download, a new tab. Links are collected with their target and every page reached by a link is opened.
// Nothing is judged here: `node tools/qa/buttons-report.mjs` prints the lists to read (does nothing, error answer, leaves the
// area, label → target). Destructive confirmations (delete, archive, cancel an order…) are NOT clicked: the workflow cases
// play them. Local test database only (fake Meta / AI / courier / payment). Shards: QA_SHARD=i/n, one shop per shard.
// Results: .local/qa/buttons/<area>-<shard>.json
import { mkdirSync, openSync, closeSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test, type BrowserContext, type Page } from '@playwright/test';
import { login } from './support/m1';
import { loginAdmin, modAdmin } from './support/m10-mod';
import { QA_DIR, fullShop } from './support/qa-full-shop';

const AREA = (process.env.QA_BUTTONS ?? '') as 'merchant' | 'admin' | 'backoffice' | 'public' | '';
const [SHARD, SHARDS] = (process.env.QA_SHARD ?? '0/1').split('/').map(Number) as [number, number];
// routes may be given without the leading slash (Git Bash rewrites `/x` arguments into Windows paths)
const ONLY = process.env.QA_ROUTES?.split(',').map((s) => s.trim()).filter(Boolean).map((r) => (r.startsWith('/') ? r : `/${r}`));
/** with QA_ROUTES: also sweep the screens reached by a link from those routes and not claimed yet in this run folder */
const FOLLOW = !!process.env.QA_FOLLOW;
const MAX_PER_ROUTE = Number(process.env.QA_MAX ?? 40);
const MAX_IN_DIALOG = 10;

/** never clicked: they end the session, change the interface language or leave the test shop */
const SKIP = /Déconnexion|Se déconnecter|Déconnecter (tou(te)?s|les autres)|Retour à mon espace|^FR$|^AR$|^EN$|^Français$|^العربية$|^English$|Changer d.espace|Quitter l.espace|Reprendre la configuration/;
/** inside a dialog, the last button is not clicked when it destroys or commits something that later pages need */
const DESTROY = /Supprimer|Archiver|Retirer|Révoquer|Désactiver|Déconnecter|Annuler (la|le|l.|cette|ce)|Bloquer|Clôturer|Résilier|Suspendre|Vider|Réinitialiser|Rétrograder|Purger|Rembourser|Refuser|Rejeter|Fusionner|Transférer|Quitter|Passer en mode|Valider l.inventaire|Régénérer|Restaurer/i;
const CLOSE = /^(Annuler|Fermer|Retour|Plus tard|Non|Non merci|Ignorer|Close|OK|Compris|Terminé|J.ai compris)$/i;
const BAD_STATE = /Page introuvable|introuvable|Accès refusé|Une erreur est survenue|Impossible de charger|Erreur de chargement|n.existe pas|n.existe plus/i;

type Row = { route: string; ctx: string; label: string; via: string; effect: string[]; target?: string; heading?: string; opened?: string; http?: string[]; toast?: string; note?: string };
type PageInfo = { route: string; from?: string; final: string; heading: string; state?: string; http: string[]; buttons: number; links: number };
type Link = { route: string; label: string; href: string };

const rows: Row[] = [];
const pages: PageInfo[] = [];
const links: Link[] = [];
const errors: { route: string; at: string; message: string }[] = [];
let current = { route: '', at: '' };

/* ---------- the pages of the app (read from the folder tree) and how a path maps to one ---------- */
const APP = resolve(__dirname, '../src/app/[locale]');
const PATTERNS: string[][] = [];
(function walk(d: string, segs: string[]) {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p, [...segs, e]);
    else if (e === 'page.tsx') PATTERNS.push(segs.filter((s) => !/^\(.*\)$/.test(s)));
  }
})(APP, []);
/** `/orders/123` → `/orders/[id]`; a tab, report key or wizard step keeps its value (each one is a different screen). */
function patternOf(path: string): string | null {
  const parts = path.split('/').filter(Boolean);
  const exact = PATTERNS.filter((r) => !r.some((s) => s.startsWith('[...')) && r.length === parts.length && r.every((s, k) => s.startsWith('[') || s === parts[k]));
  const r = exact.sort((x, y) => x.filter((s) => s.startsWith('[')).length - y.filter((s) => s.startsWith('[')).length)[0];
  if (!r) return null;
  return '/' + r.map((s, k) => (/^\[(tab|key|step)\]$/.test(s) ? parts[k] : s)).join('/');
}
/** one sweep per screen across the shards of a run: the first to create the file owns it */
function claim(pattern: string): boolean {
  const dir = resolve(QA_DIR, `claimed-${AREA}`);
  mkdirSync(dir, { recursive: true });
  try {
    closeSync(openSync(join(dir, encodeURIComponent(pattern)), 'wx'));
    return true;
  } catch {
    return false;
  }
}

/* ---------- reading the page ---------- */
const snap = (page: Page) =>
  page.evaluate(() => {
    const html = (document.querySelector('main') ?? document.body).innerHTML;
    let h = 0;
    for (let i = 0; i < html.length; i += 7) h = (h * 31 + html.charCodeAt(i)) | 0;
    const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog]')];
    const top = dialogs[dialogs.length - 1] as HTMLElement | undefined;
    let dh = 0;
    const dhtml = top?.innerHTML ?? '';
    for (let i = 0; i < dhtml.length; i += 5) dh = (dh * 31 + dhtml.charCodeAt(i)) | 0;
    return {
      url: location.pathname + location.search,
      dialogs: dialogs.length,
      title: (top?.querySelector('h1,h2,h3,[data-dialog-title]') as HTMLElement | null)?.innerText?.trim().replace(/\s+/g, ' ').slice(0, 90) ?? '',
      alert: top?.getAttribute('role') === 'alertdialog',
      invalid: (top ?? document).querySelectorAll('[aria-invalid=true],[role=alert]').length,
      dialogHash: dh,
      menus: document.querySelectorAll('[role=menu],[role=listbox]').length,
      text: document.body.innerText.length,
      hash: h,
      toast: [...document.querySelectorAll('[data-toast=danger],[data-toast=error],[data-toast=warning]')].map((e) => (e as HTMLElement).innerText.trim().replace(/\s+/g, ' ').slice(0, 140)).join(' | '),
    };
  });
const headingOf = (page: Page) =>
  page.evaluate(() => ((document.querySelector('main h1, h1') as HTMLElement | null)?.innerText ?? document.title ?? '').trim().replace(/\s+/g, ' ').slice(0, 90)).catch(() => '');

async function observe(page: Page, context: BrowserContext, act: () => Promise<void>): Promise<Pick<Row, 'effect' | 'target' | 'heading' | 'opened' | 'http' | 'toast'>> {
  const before = await snap(page);
  const reqs: string[] = [];
  const bad: string[] = [];
  const short = (u: string) => new URL(u).pathname.replace('/api/v1', '').replace(/[0-9a-f]{8}-[0-9a-f-]{27}|c[a-z0-9]{20,}/g, ':id');
  const onReq = (r: { url(): string; method(): string }) => {
    if (r.url().includes(':4010') && r.method() !== 'OPTIONS') reqs.push(`${r.method()} ${short(r.url())}`);
  };
  const onRes = (r: { url(): string; status(): number; request(): { method(): string } }) => {
    if (r.url().includes(':4010') && r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${short(r.url())}`);
  };
  let popup: Page | null = null;
  let download = false;
  const onPopup = (p: Page) => (popup = p);
  const onDl = () => (download = true);
  let chooser = false;
  const onChooser = () => (chooser = true);
  page.on('filechooser', onChooser);
  page.on('request', onReq);
  page.on('response', onRes);
  page.on('download', onDl);
  context.on('page', onPopup);
  const effect: string[] = [];
  try {
    await act();
  } catch (e) {
    effect.push(`click-error: ${String(e).split('\n')[0]?.slice(0, 90)}`);
  }
  await page.waitForTimeout(1000);
  let after = await snap(page).catch(() => before);
  let target: string | undefined;
  let heading: string | undefined;
  if (popup) {
    const p = popup as Page;
    // a new tab that turns into a file download never finishes loading: every wait on it has a limit (without one the
    // sweep stayed on « Télécharger » of the exports list for as long as the test allowed)
    await p.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(2000).catch(() => {});
    // a connect popup closes itself once its work is done
    target = p.isClosed() ? '(popup closed itself)' : p.url().replace(/[?#].*$/, '');
    heading = p.isClosed() ? '' : await Promise.race([headingOf(p).catch(() => ''), new Promise<string>((r) => setTimeout(() => r(''), 5000))]);
    effect.push('new-tab');
    await p.close().catch(() => {});
  }
  if (after.url !== before.url) {
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    after = await snap(page).catch(() => after);
    effect.push('address');
    target ??= after.url;
    heading ??= await headingOf(page);
  }
  page.off('request', onReq);
  page.off('response', onRes);
  page.off('download', onDl);
  page.off('filechooser', onChooser);
  context.off('page', onPopup);
  if (chooser) effect.push('file-chooser');
  let opened: string | undefined;
  // counted apart: a menu item that opens a dialog closes its menu at the same time
  if (after.dialogs > before.dialogs) {
    effect.push('opens-dialog');
    opened = after.title || '(no title)';
  } else if (after.dialogs < before.dialogs) effect.push('closes-dialog');
  else if (after.menus > before.menus) effect.push('opens-menu');
  if (after.dialogs && after.dialogs === before.dialogs && after.invalid > before.invalid) effect.push('validation');
  if (download) effect.push('download');
  if (reqs.length) effect.push(`request ${reqs[0]}`);
  if (!effect.length && (after.text !== before.text || after.hash !== before.hash || after.dialogHash !== before.dialogHash)) effect.push('page-changed');
  const toast = after.toast && after.toast !== before.toast ? after.toast : undefined;
  return { effect, target, heading, opened, http: bad.length ? [...new Set(bad)].slice(0, 3) : undefined, toast };
}

async function closeAll(page: Page) {
  for (let i = 0; i < 4; i++) {
    if (!(await page.locator('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]').count())) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    // a leave guard asks before closing: leave
    const quit = page.getByRole('button', { name: /^Quitter/ });
    if (await quit.count()) await quit.first().click().catch(() => {});
  }
}
async function reset(page: Page, route: string) {
  await closeAll(page);
  const here = new URL(page.url());
  const want = new URL(`http://x/fr${route}`);
  if (here.pathname !== want.pathname || here.search !== want.search || (await page.locator('[role=dialog],[role=alertdialog]').count())) {
    await page.goto(`/fr${route}`);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

type Cand = { key: string; label: string; sw: boolean; on: boolean; n: number };
/**
 * Enabled visible buttons of the page (outside dialogs) or of the top dialog; switches and tabs included, checkboxes, radios
 * and select boxes not. One entry per KIND of button: in a table, the buttons of a column are one kind (`n` rows carry it);
 * elsewhere labels that differ only by a number are one kind.
 */
const candidates = (page: Page, scope: string, inDialog: boolean, tag: string | null = null) =>
  page.evaluate(
    ([sc, dlg, tg]) => {
      const SEL = 'button, [role=button], [role=tab], [role=switch]';
      const label = (e: Element) => (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 70);
      const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog]')];
      const root: ParentNode | undefined = dlg ? dialogs[dialogs.length - 1] : document;
      if (!root) return [];
      const sel = dlg ? SEL : SEL.split(', ').map((x) => `${sc} ${x}`).join(', ');
      const out = new Map<string, { key: string; label: string; sw: boolean; on: boolean; n: number }>();
      document.querySelectorAll('[data-qa-key]').forEach((e) => e.removeAttribute('data-qa-key'));
      for (const e of new Set([...root.querySelectorAll(sel)])) {
        const r = (e as HTMLElement).getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if ((e as HTMLButtonElement).disabled || e.getAttribute('aria-disabled') === 'true') continue;
        if (['checkbox', 'radio', 'combobox', 'option'].includes(e.getAttribute('role') ?? '')) continue;
        if (e.getAttribute('aria-haspopup') === 'listbox') continue;
        if (!dlg && e.closest('[role=dialog],[role=alertdialog],[role=menu]')) continue;
        const l = label(e);
        if (!l) continue;
        const tr = e.closest('tbody tr');
        const td = tr ? e.closest('td,th') : null;
        const key = tr && td ? `row|${[...tr.children].indexOf(td)}|${[...td.querySelectorAll(SEL)].indexOf(e)}|${e.getAttribute('aria-haspopup') ?? ''}` : l.replace(/\d+/g, '#').slice(0, 26);
        e.setAttribute('data-qa-key', key);
        const known = out.get(key);
        if (known) known.n += 1;
        else out.set(key, { key, label: l, sw: e.getAttribute('role') === 'switch', on: e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true' || !!e.getAttribute('aria-current') || e.getAttribute('data-state') === 'active', n: 1 });
      }
      if (tg) document.body.setAttribute('data-qa-pass', tg);
      return [...out.values()];
    },
    [scope, inDialog, tag] as const,
  );
/** marks the nth visible button of this kind so it can be clicked again after the page re-rendered */
async function mark(page: Page, scope: string, key: string, inDialog: boolean, nth = 0): Promise<boolean> {
  await candidates(page, scope, inDialog);
  return page.evaluate(
    ([k, n]) => {
      document.querySelectorAll('[data-qa-probe]').forEach((e) => e.removeAttribute('data-qa-probe'));
      const el = [...document.querySelectorAll('[data-qa-key]')].filter((e) => e.getAttribute('data-qa-key') === k)[n];
      el?.setAttribute('data-qa-probe', '1');
      return !!el;
    },
    [key, nth] as const,
  );
}
const probe = (page: Page) => page.locator('[data-qa-probe="1"]').first();
/** the click could not be made because the button turned grey after the listing (a form that became incomplete) */
const greyedNow = async (page: Page, r: { effect: string[] }) =>
  r.effect.some((e) => e.startsWith('click-error')) && (await probe(page).evaluate((e) => (e as HTMLButtonElement).disabled || e.getAttribute('aria-disabled') === 'true').catch(() => false));
const MENU_ITEMS = '[role=menu] [role=menuitem]:visible, [role=menu] [role=menuitemcheckbox]:visible, [role=menu] [role=menuitemradio]:visible';
const menuItems = (page: Page) =>
  page.locator(MENU_ITEMS).evaluateAll((els) => els.map((e) => ({ text: (e as HTMLElement).innerText.trim().replace(/\s+/g, ' ').slice(0, 70), off: e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('data-disabled') })));

/* ---------- inside a dialog: every button once, the last one unless it destroys, then « Annuler » must close it ---------- */
const dialogsDone = new Map<string, number>();
async function sweepDialog(page: Page, context: BrowserContext, route: string, title: string, reopen: () => Promise<boolean>) {
  const seenAlready = dialogsDone.get(title) ?? 0;
  if (seenAlready >= 2) return; // the same dialog reached from a third screen: read twice already
  dialogsDone.set(title, seenAlready + 1);
  const ctx = `dialog « ${title} »`;
  const first = await snap(page);
  const names = await candidates(page, '', true);
  const closers = names.filter((x) => CLOSE.test(x.label) || /^(Fermer|Close)/i.test(x.label));
  const others = names.filter((x) => !closers.includes(x) && !SKIP.test(x.label));
  const last = others.length ? others[others.length - 1]! : null;
  const middle = others.filter((x) => x !== last).slice(0, MAX_IN_DIALOG);
  const open = async () => {
    const now = await snap(page);
    if (now.dialogs === first.dialogs && now.dialogs > 0) return true;
    await closeAll(page);
    return reopen();
  };
  for (const b of middle) {
    if (!(await open()) || !(await mark(page, '', b.key, true))) {
      rows.push({ route, ctx, label: b.label, via: 'dialog', effect: ['gone'] });
      continue;
    }
    current.at = `${ctx} · ${b.label}`;
    const r = await observe(page, context, () => probe(page).click({ timeout: 4000 }));
    if (await greyedNow(page, r)) r.effect = ['greyed'];
    rows.push({ route, ctx, label: b.label, via: b.sw ? 'dialog-switch' : 'dialog', ...r, note: !r.effect.length && b.on ? 'already the active tab / choice' : undefined });
    // a menu or a second dialog opened from the dialog: closed, not explored further
    const now = await snap(page).catch(() => first);
    if (now.menus || now.dialogs > first.dialogs) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
    }
  }
  if (last) {
    if (first.alert || DESTROY.test(last.label) || DESTROY.test(title)) rows.push({ route, ctx, label: last.label, via: 'dialog-main', effect: ['not-clicked'], note: 'destroys or commits: left to the workflow cases' });
    else if ((await open()) && (await mark(page, '', last.key, true))) {
      current.at = `${ctx} · ${last.label}`;
      const r = await observe(page, context, () => probe(page).click({ timeout: 4000 }));
      if (await greyedNow(page, r)) r.effect = ['greyed'];
      rows.push({ route, ctx, label: last.label, via: 'dialog-main', ...r });
    }
  }
  const closer = closers.find((x) => CLOSE.test(x.label)) ?? closers[0];
  if (closer && (await open()) && (await mark(page, '', closer.key, true))) {
    current.at = `${ctx} · ${closer.label}`;
    const r = await observe(page, context, () => probe(page).click({ timeout: 4000 }));
    rows.push({ route, ctx, label: closer.label, via: 'dialog-close', ...r, note: r.effect.includes('closes-dialog') || r.effect.includes('opens-dialog') ? undefined : 'the dialog did not close' });
  } else if (!closer && !title.startsWith('(sans titre)')) rows.push({ route, ctx, label: '(none)', via: 'dialog-close', effect: ['no-close-button'] });
}

/* ---------- one screen ---------- */
async function sweepRoute(page: Page, context: BrowserContext, route: string, scope: string, from: string | undefined, queue: (href: string, from: string) => void) {
  current = { route, at: 'load' };
  const loadBad: string[] = [];
  const onRes = (r: { url(): string; status(): number; request(): { method(): string } }) => {
    if (r.url().includes(':4010') && r.status() >= 400 && r.status() !== 401) loadBad.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace('/api/v1', '')}`);
  };
  page.on('response', onRes);
  await page.goto(`/fr${route}`).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(700);
  page.off('response', onRes);
  const final = new URL(page.url()).pathname + new URL(page.url()).search;
  const mainText = await page.evaluate(() => (document.querySelector('main') ?? document.body).innerText.slice(0, 4000)).catch(() => '');
  const found = await page.evaluate(
    (sc) =>
      [...document.querySelectorAll(`${sc} a[href]`)]
        .filter((e) => (e as HTMLElement).getBoundingClientRect().width > 0)
        .map((e) => ({ label: ((e as HTMLElement).innerText || e.getAttribute('aria-label') || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60), href: e.getAttribute('href') ?? '' })),
    scope === 'main' ? 'body' : scope,
  );
  for (const l of found) {
    if (!links.some((k) => k.href === l.href && k.label === l.label)) links.push({ route, ...l });
    queue(l.href, route);
  }
  const all = await candidates(page, scope, false);
  pages.push({ route, from, final, heading: await headingOf(page), state: BAD_STATE.exec(mainText)?.[0], http: [...new Set(loadBad)].slice(0, 4), buttons: all.reduce((s, x) => s + x.n, 0), links: found.length });
  if (!final.startsWith(`/fr${route.split('?')[0]}`)) return; // redirected elsewhere: recorded above, nothing to click here
  const labels = all.filter((x) => !SKIP.test(x.label));
  const dialogOpen = async () => (await page.locator('[role=dialog],[role=alertdialog]').count()) > 0;

  const one = async (x: Cand, via: string, sc: string, prep?: () => Promise<void>) => {
    const { label, key } = x;
    const clickOnPage = async (nth = 0) => {
      await reset(page, route);
      if (prep) await prep();
      if (!(await mark(page, sc, key, false, nth))) return false;
      await probe(page).click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(600);
      return true;
    };
    await reset(page, route);
    if (prep) await prep();
    if (!(await mark(page, sc, key, false))) {
      rows.push({ route, ctx: 'page', label, via, effect: ['gone'], note: 'not on the page any more after the previous clicks' });
      return;
    }
    current.at = label;
    if (process.env.QA_TRACE) console.log(`AT ${new Date().toISOString().slice(11, 19)} ${via} · ${label}`); // QA_TRACE=1: where a sweep that hangs stopped
    let r = await observe(page, context, () => probe(page).click({ timeout: 5000 }));
    if (!r.effect.length && !x.on) {
      // nothing happened: the earlier clicks may have left the page in a state where this one has nothing left to show
      // (a form already showing its errors). Asked again on a freshly loaded page before it is called dead.
      await page.goto(`/fr${route}`).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      if (prep) await prep();
      if (await mark(page, sc, key, false)) r = await observe(page, context, () => probe(page).click({ timeout: 5000 }));
    }
    rows.push({ route, ctx: 'page', label, via: x.sw ? 'switch' : via, ...r, note: !r.effect.length && x.on ? 'already the active tab / choice' : undefined });
    if (x.sw) {
      // put the setting back
      if (await mark(page, sc, key, false)) await probe(page).click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(500);
      return;
    }
    if (r.opened) {
      const title = r.opened === '(no title)' ? `(sans titre) ${label}` : r.opened;
      await sweepDialog(page, context, route, title, async () => (await clickOnPage()) && (await dialogOpen()));
      return;
    }
    if (!(await page.locator(MENU_ITEMS).count())) return;
    // a menu: each item is clicked once. The same menu on other rows (an order in another state) offers other items:
    // up to 6 rows are opened until every item was found enabled once
    const done = new Set<string>();
    const greyed = new Set<string>();
    for (let nth = 0; nth < Math.min(x.n, 6); nth++) {
      if (nth > 0 && !(await clickOnPage(nth))) break;
      const items = await menuItems(page);
      const fresh = items.filter((it) => !done.has(it.text));
      if (nth > 0 && !fresh.some((it) => !it.off)) continue;
      for (const it of fresh) {
        const name = `${label} › ${it.text}`;
        if (it.off) {
          greyed.add(it.text);
          continue;
        }
        done.add(it.text);
        greyed.delete(it.text);
        if (SKIP.test(it.text)) {
          rows.push({ route, ctx: 'page', label: name, via: 'menu', effect: ['not-clicked'], note: 'ends the session or leaves the shop' });
          continue;
        }
        const item = async () => {
          const now = await menuItems(page);
          const idx = now.findIndex((k) => k.text === it.text && !k.off);
          return idx < 0 ? null : page.locator(MENU_ITEMS).nth(idx);
        };
        // the row may have changed state after the previous clicks: any row that still offers the item will do
        const openMenu = async () => {
          for (const k of [nth, ...Array.from({ length: Math.min(x.n, 8) }, (_, i) => i).filter((i) => i !== nth)]) {
            if (!(await clickOnPage(k))) continue;
            const found = await item();
            if (found) return found;
          }
          return null;
        };
        const target = await openMenu();
        if (!target) {
          rows.push({ route, ctx: 'page', label: name, via: 'menu', effect: ['gone'] });
          continue;
        }
        current.at = name;
        if (process.env.QA_TRACE) console.log(`AT ${new Date().toISOString().slice(11, 19)} menu · ${name}`);
        const m = await observe(page, context, () => target.click({ timeout: 5000 }));
        // the menu closing is not an effect by itself: only what follows counts
        rows.push({ route, ctx: 'page', label: name, via: 'menu', ...m, effect: m.effect.filter((e) => e !== 'page-changed' || m.effect.length > 1) });
        if (m.opened)
          await sweepDialog(page, context, route, m.opened === '(no title)' ? `(sans titre) ${name}` : m.opened, async () => {
            const again = await openMenu();
            if (!again) return false;
            await again.click({ timeout: 5000 }).catch(() => {});
            await page.waitForTimeout(700);
            return dialogOpen();
          });
      }
    }
    for (const text of greyed) if (!done.has(text)) rows.push({ route, ctx: 'page', label: `${label} › ${text}`, via: 'menu', effect: ['greyed'] });
  };
  for (const x of labels.slice(0, MAX_PER_ROUTE)) await one(x, 'button', scope);
  if (labels.length > MAX_PER_ROUTE) rows.push({ route, ctx: 'page', label: `(+${labels.length - MAX_PER_ROUTE} more kinds of buttons)`, via: 'button', effect: ['not-clicked'], note: 'over the per-page limit' });
  // bulk actions: they only exist once a row is ticked
  await reset(page, route);
  const tick = page.locator(`${scope} tbody input[type=checkbox]:visible, ${scope} tbody [role=checkbox]:visible`).first();
  if (await tick.count()) {
    const wide = scope === 'main' ? 'body' : scope; // the bulk bar may sit outside <main>
    const before = new Set((await candidates(page, wide, false)).map((c) => c.key));
    const select = async () => {
      await tick.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(400);
    };
    await select();
    const bulk = (await candidates(page, wide, false)).filter((c) => !before.has(c.key) && !SKIP.test(c.label)).slice(0, 12);
    for (const x of bulk) await one(x, 'bulk', wide, select);
  }
}

test('QA sweep: every button, menu item, bulk action and dialog button of the area is clicked once and what it does is recorded', async ({ page, request, context }) => {
  test.skip(!AREA, 'on demand: QA_BUTTONS=merchant|admin|backoffice|public');
  test.setTimeout(170 * 60_000);
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  page.on('pageerror', (e) => errors.push({ ...current, message: String(e).slice(0, 220) }));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|favicon|net::ERR/.test(m.text())) errors.push({ ...current, message: m.text().slice(0, 220) });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  mkdirSync(QA_DIR, { recursive: true });
  let start: string[] = [];
  let scope = 'main';
  let inArea = (_p: string) => true;
  const notes: string[] = [];
  let shopIds: Record<string, string> = {};
  if (AREA === 'merchant') {
    const shop = await fullShop(request, String(SHARD));
    notes.push(...shop.notes);
    shopIds = shop.ids;
    const i = shop.ids;
    await login(page, shop.owner);
    await page.waitForURL(/\/fr\/(home|onboarding)/, { timeout: 60_000 });
    const opt = (id: string | undefined, path: (id: string) => string) => (id ? [path(id)] : []);
    start = [
      '/home', '/inbox', ...opt(i.conversation, (x) => `/inbox/${x}`), '/queue', '/notifications',
      '/orders', '/orders/new', `/orders/${i.order}`, `/orders/${i.orderConfirmed}`, `/orders/${i.orderShipped}`, `/orders/${i.orderDelivered}`, `/orders/${i.orderCancelled}`, '/orders/import', '/orders/unfinished',
      '/products', '/products/new', `/products/${i.product}`, `/products/${i.product}/edit`, '/products/import', '/categories', '/services',
      '/stock', '/movements', '/inventory', ...opt(i.inventory, (x) => `/inventory/${x}`),
      '/clients', `/clients/${i.client}`,
      '/delivery', '/delivery/couriers', '/delivery/fees',
      '/purchases', '/purchases/new', `/purchases/${i.purchase}`, `/purchases/${i.purchaseReceived}`, ...opt(i.purchaseDraft, (x) => `/purchases/${x}/edit`), '/suppliers',
      '/sales', '/sales/new', `/sales/${i.sale}`, '/cash', '/recommendations',
      '/analytics', '/reports',
      '/agents', '/agents/new', '/agents/generate', ...opt(i.agent, (x) => `/agents/${x}`), ...opt(i.agent, (x) => `/agents/${x}/configuration`), ...opt(i.agent, (x) => `/agents/${x}/insights`), ...opt(i.agent, (x) => `/agents/${x}/playground`),
      '/channels', `/channels/${i.channel}`, `/channels/${i.channel}/ai`, `/channels/${i.channel}/analysis`, `/channels/${i.channel}/history`, `/channels/${i.channel}/messages`,
      '/help', '/help/contact', '/help/tickets', ...opt(i.ticket, (x) => `/help/tickets/${x}`),
      '/settings', '/settings/profile', '/settings/workspace', '/settings/members', '/settings/notifications', '/settings/options', '/settings/quick-replies', '/settings/system-messages', '/settings/integrations',
      '/settings/billing', '/settings/credits', '/settings/security', '/settings/stock-mode', '/settings/danger',
    ];
    inArea = (p) => !/^\/(admin|login|signup|pricing|features|legal|help-center|status|dev|preview|s\/|agent-test|meta)(\/|$)/.test(p) && p !== '/';
  } else if (AREA === 'admin') {
    const admin = await modAdmin(request, 'super_admin', 'qabtn');
    await loginAdmin(page, admin, '/fr/admin');
    scope = ':is(main, header)';
    start = ['/admin', '/admin/workspaces', '/admin/users', '/admin/moderation', '/admin/reports', '/admin/support', '/admin/support/canned-replies', '/admin/plans', '/admin/subscriptions', '/admin/credits', '/admin/ai', '/admin/presets', '/admin/cms', '/admin/audit', '/admin/health', '/admin/settings', '/admin/team', '/admin/viewers/products'];
    inArea = (p) => p.startsWith('/admin');
  } else if (AREA === 'backoffice') {
    // the new back office (docs/specs/15-back-office-v3.md): every area and every tab; a shop's record and a ticket's
    // page are reached by their links
    const admin = await modAdmin(request, 'super_admin', 'qabo');
    await loginAdmin(page, admin, '/fr/backoffice');
    scope = ':is(main, header)';
    const tabs = (base: string, keys: string[], param = 'tab') => keys.map((k, i) => (i === 0 ? base : `${base}${base.includes('?') ? '&' : '?'}${param}=${k}`));
    start = [
      '/backoffice',
      ...tabs('/backoffice/shops', ['shops', 'accounts']),
      ...tabs('/backoffice/moderation', ['products', 'shops', 'reported', 'customers', 'ai', 'appeals', 'decisions', 'rules']),
      ...tabs('/backoffice/support', ['tickets', 'canned', 'deletions', 'incidents']),
      ...tabs('/backoffice/payments', ['subscriptions', 'invoices', 'to-record', 'credits', 'promos']),
      ...tabs('/backoffice/ai', ['instructions', 'models', 'usage', 'costs', 'calculator', 'quality', 'presets', 'learning']),
      ...tabs('/backoffice/social', ['all', 'facebook', 'instagram', 'reconnect']),
      '/backoffice/social/meta',
      '/backoffice/journal',
      ...tabs('/backoffice/reports', ['overview', 'shops', 'sales', 'ai', 'delivery', 'social', 'revenue', 'customers', 'exports']),
      ...tabs('/backoffice/settings', ['offers', 'packs', 'pricing']),
      ...tabs('/backoffice/settings?section=contents', ['help', 'announcement', 'legal', 'email', 'plan_text', 'system_message_default', 'page']),
      '/backoffice/settings?section=app',
      '/backoffice/settings?section=rules',
      '/backoffice/settings?section=team',
      ...tabs('/backoffice/settings?section=jobs', ['failed', 'queues']),
    ];
    inArea = (p) => p.startsWith('/backoffice');
  } else {
    scope = 'body';
    start = ['/', '/pricing', '/features', '/help-center', '/status', '/login', '/signup', '/forgot-password', '/account/deletion'];
    inArea = (p) => /^\/($|pricing|features|help-center|help\/|legal|status|login|signup|forgot-password|account)/.test(p);
  }
  // `{channel}`, `{order}`… in QA_ROUTES are the ids of the shard's shop
  if (ONLY) start = ONLY.map((r) => r.replace(/\{(\w+)\}/g, (_, k: string) => shopIds[k] ?? k));
  // every screen is swept once per run; a screen reached only by a link is added to the list
  const todo: { route: string; from?: string }[] = [];
  const queued = new Set<string>();
  const queue = (href: string, from: string) => {
    if (!href.startsWith('/')) return;
    const u = new URL(href, 'http://x');
    const path = u.pathname.replace(/^\/(fr|ar|en)(?=\/|$)/, '') || '/';
    const pat = patternOf(path);
    if ((ONLY && !FOLLOW) || !pat || !inArea(path) || queued.has(pat)) return;
    queued.add(pat);
    if (claim(pat)) todo.push({ route: path, from });
  };
  start.forEach((r, k) => {
    const pat = patternOf(r.split('?')[0]!) ?? r;
    // the same kind of page with other data (an order in each state) is swept each time; a screen is claimed once
    if (k % SHARDS !== SHARD && !ONLY) return;
    queued.add(pat);
    if (!ONLY) claim(pat);
    todo.push({ route: r });
  });
  const save = () =>
    writeFileSync(resolve(QA_DIR, `${AREA}-${process.env.QA_NAME ?? SHARD}.json`), JSON.stringify({ at: new Date().toISOString(), area: AREA, shard: `${SHARD}/${SHARDS}`, notes, pages, rows, links, errors }, null, 1));
  if (AREA === 'merchant' && SHARD === 0 && !ONLY) {
    // the shell (top bar, side menu) is the same on every page: clicked once
    await sweepRoute(page, context, '/home', ':is(header, aside, nav)', 'shell', queue);
    rows.forEach((r) => (r.ctx = r.ctx === 'page' ? 'shell' : r.ctx));
    save();
  }
  for (let k = 0; k < todo.length; k++) {
    const t = todo[k]!;
    const startedAt = Date.now();
    await sweepRoute(page, context, t.route, scope, t.from, queue).catch((e) => rows.push({ route: t.route, ctx: 'page', label: '(sweep stopped)', via: 'tool', effect: [`tool-error: ${String(e).split('\n')[0]?.slice(0, 120)}`] }));
    console.log(`SWEEP ${AREA} ${SHARD} · ${k + 1}/${todo.length} ${t.route} · ${rows.filter((r) => r.route === t.route).length} clicks · ${Math.round((Date.now() - startedAt) / 1000)} s`);
    save();
    // the session may have ended (a click, a token): log in again rather than sweeping the login page
    if (AREA !== 'public' && /\/(login)(\?|$)/.test(page.url())) throw new Error(`the sweep was logged out after ${t.route} (${current.at})`);
  }
  save();
  console.log(`SWEEP DONE ${AREA} ${SHARD}: ${pages.length} pages, ${rows.length} clicks, ${links.length} links, ${errors.length} console errors`);
});
