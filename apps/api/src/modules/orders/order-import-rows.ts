// 03 §37 ORD "Import orders" (D69) — pure part of the order import: column auto-mapping and per-row validation against
// the catalogue / geography loaded by the service. Columns `clientName, phone, wilaya, commune?, address, items
// ("SKU×qty;SKU×qty"), note?, orderedAt?`. Each error = an error-catalogue code + the field.
// PV 08/11 (« l'importation de commandes à partir d'un fichier plateforme conforme déclenche une erreur »): a file
// exported by Djaber itself (Commandes › Exporter, standard or ZR Express layout, in French or Arabic) is read back: its
// articles name the products (« Robe · S × 2 × 4500 », « Robe S x2, Sac x1 »), its wilayas may be in Arabic, its
// columns are « Tel 1 », « Produit »…
// Client row 80 / PV-03 D3 (21/12): an order delivered to a courier office (stop desk) is recognised — a « Type de livraison »
// column, a « Stop desk » column (the ZR Express layout), or the address cell itself (« Bureau », « Bureau <office> » as our
// export writes it) — imported at the office fee with the office found by its name or code, and no street address is asked.
import { fullName, isPhoneDz, normalizePhoneDz, ORDER_IMPORT_DELIVERY_FIELDS, ORDER_IMPORT_FIELDS, ORDER_IMPORT_REQUIRED_FIELDS, type OrderImportField, type OrderImportPreviewRow, type OrderImportRowError } from '@djaber/shared';
import { fold, foldText, WILAYA_ALIASES } from '../ai/tools/wilaya-aliases';

export type OrderImportMapping = Partial<Record<OrderImportField, string>>;
const ALIASES: Record<OrderImportField, string[]> = {
  clientName: ['clientname', 'client', 'nom', 'name', 'nom client', 'nom complet', 'nom et prenom', 'nom prenom', 'destinataire', 'customer', 'customer name', 'full name', 'الاسم', 'الزبون', 'العميل', 'الاسم الكامل'],
  phone: ['phone', 'telephone', 'tel', 'mobile', 'numero', 'tel 1', 'tel1', 'telephone 1', 'phone 1', 'mobile 1', 'numero de telephone', 'الهاتف', 'رقم الهاتف'],
  wilaya: ['wilaya', 'willaya', 'code wilaya', 'wilaya code', 'state', 'الولاية'],
  commune: ['commune', 'city', 'ville', 'البلدية'],
  address: ['address', 'adresse', 'العنوان'],
  items: ['items', 'articles', 'article', 'produits', 'produit', 'products', 'product', 'designation', 'sku', 'المنتجات', 'المنتج'],
  note: ['note', 'notes', 'remarque', 'remarques', 'observation', 'comment', 'commentaire', 'ملاحظة', 'ملاحظات'],
  // L80 (22/11): « Date » / « التاريخ » = the column of Commandes › Exporter, so an export is imported back with its dates
  orderedAt: ['date', 'orderedat', 'ordered at', 'date commande', 'date de commande', 'date de la commande', 'order date', 'date creation', 'date de creation', 'créée le', 'التاريخ', 'تاريخ', 'تاريخ الطلب', 'تاريخ الطلبية'],
  // row 80: never « Livraison » alone — that is the fee column of Commandes › Exporter
  deliveryType: ['deliverytype', 'delivery type', 'delivery mode', 'delivery method', 'type de livraison', 'type livraison', 'mode de livraison', 'mode livraison', 'نوع التوصيل', 'طريقة التوصيل'],
  // « Stop desk » = the 1 / 0 column of the ZR Express layout; « Bureau » = the office's name or code
  stopdesk: ['stopdesk', 'stop desk', 'bureau', 'office', 'point relais', 'point de relais', 'relais', 'bureau de livraison', 'مكتب', 'المكتب'],
};

/** A header as compared with the aliases: the Djaber export adds a hint (« Articles (nom × qté × prix) », « Adresse / point relais »). */
// cut before `fold` (it turns the brackets and the slash into spaces); the aliases go through `fold` too — the Arabic
// ones lost their article « ال » there and never matched
const headerKey = (h: string) => fold(h.replace(/\(.*?\)/g, ' ').split(/\s+\/\s+/)[0]!.replace(/[_-]+/g, ' '));
const FOLDED = Object.fromEntries(Object.entries(ALIASES).map(([f, list]) => [f, new Set(list.map(headerKey))])) as Record<OrderImportField, Set<string>>;

export const autoMapOrders = (headers: string[]): OrderImportMapping => {
  const m: OrderImportMapping = {};
  const used = new Set<string>();
  for (const f of ORDER_IMPORT_FIELDS) {
    const h = headers.find((x) => !used.has(x) && FOLDED[f].has(headerKey(x)));
    if (h) {
      m[f] = h;
      used.add(h);
    }
  }
  return m;
};
/**
 * Required columns without a column in the file, in the order of the wizard. Row 102 (client list 29/11): a file of service
 * orders has no wilaya nor address — those two are only missing when an order of the file is delivered (`servicesFile`).
 * Row 80: a file that says the delivery type in a column (« Type de livraison », « Stop desk ») may hold office orders only —
 * its address column is not required (a home row without an address is refused on its own row).
 */
export const missingOrderColumns = (m: OrderImportMapping, o: { servicesFile?: boolean } = {}) =>
  ORDER_IMPORT_FIELDS.filter((f) => (ORDER_IMPORT_REQUIRED_FIELDS.includes(f) || (!o.servicesFile && ORDER_IMPORT_DELIVERY_FIELDS.includes(f) && !(f === 'address' && (m.deliveryType || m.stopdesk)))) && !m[f]);

/** The last « ×n » of a line (`×`, `x`, `*`): what is before it, and whether an `x` is glued to a letter or digit (« 40X60 »). */
const lastMultiplier = (s: string): { before: string; n: string; glued: boolean } | null => {
  const m = /^(.*\S)(\s*)([×xX*])\s*(\d+(?:[.,]\d+)?)$/su.exec(s);
  if (!m) return null;
  return { before: m[1]!, n: m[4]!, glued: /[xX]/.test(m[3]!) && !m[2] && /[\p{L}\p{N}]$/u.test(m[1]!) };
};
const asQuantity = (n: string): number | null => (/^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= 10_000 ? Number(n) : null);
/**
 * The ways one line of the items cell can be read, the preferred one first (`[]` = unreadable):
 * - « SKU », « SKU×2 », « name x 2 »: the reference and its quantity;
 * - « name · variant × 2 × 4500 » (the Djaber export): the second number is the unit price, dropped;
 * - IMX-024 (21/12): a reference that itself ends with a size — « CADRE-40X60×2 », « CADRE-40X60 x2 » — was read « CADRE-40 »
 *   × 60: an `x` glued between letters / digits and followed by another « ×n » belongs to the reference (quantity = the
 *   last number); the older reading stays as the second choice, tried by `lookupItem` when the first names nothing.
 */
export const itemReadings = (line: string): { sku: string; quantity: number }[] => {
  const p = line.trim();
  if (!p) return [];
  const last = lastMultiplier(p);
  // a decimal number can only be a unit price, behind a quantity
  const prev = last ? lastMultiplier(last.before) : null;
  const prevQuantity = prev ? asQuantity(prev.n) : null;
  if (!last || (!/^\d+$/.test(last.n) && !(prev && /^\d+$/.test(prev.n)))) return [{ sku: p, quantity: 1 }];
  const lastQuantity = asQuantity(last.n);
  if (!prev || !/^\d+$/.test(prev.n)) return lastQuantity ? [{ sku: last.before.trim(), quantity: lastQuantity }] : [];
  const priced = prevQuantity ? [{ sku: prev.before.trim(), quantity: prevQuantity }] : [];
  if (!prev.glued) return priced;
  return [...(lastQuantity ? [{ sku: last.before.trim(), quantity: lastQuantity }] : []), ...priced];
};

/**
 * "SKU×2;SKU2×1" (also `x`, `*` before the quantity; `;`, `|`, a line break or ", " between lines; a bare SKU = 1). The
 * Djaber export writes « name · variant × quantity × unit price »: the second number is the price, dropped (the
 * catalogue price applies). `sku` is the reference as written — a SKU or a product name, resolved by `lookupItem`
 * (the preferred reading of `itemReadings`).
 */
export const parseItems = (raw: string): { sku: string; quantity: number; raw: string }[] | null => {
  const parts = raw
    .split(/[;|\n]+|,\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const out: { sku: string; quantity: number; raw: string }[] = [];
  for (const p of parts) {
    const first = itemReadings(p)[0];
    if (!first) return null;
    out.push({ ...first, raw: p });
  }
  return out;
};

/** Product / variant names compared without accents, case, or the punctuation between a name and its variant. */
export const itemKey = (s: string) => fold(s).replace(/[·()\-–_/]+/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * An article reference: the line as written (a SKU such as « BOX12 »), then its SKU part, then a product / variant name.
 * IMX-024: when the preferred reading names nothing, the other reading of the line is tried (`sku` / `quantity` = the
 * reading that was found).
 */
export const lookupItem = (cat: ImportCatalog, it: { sku: string; raw: string }): { hit: ImportItem | undefined; quantity: number | null; sku?: string } => {
  const by = (s: string) => cat.skus.get(s) ?? cat.skus.get(s.toUpperCase()) ?? cat.names.get(itemKey(s));
  const whole = by(it.raw);
  if (whole) return { hit: whole, quantity: 1 };
  const first = by(it.sku);
  if (first) return { hit: first, quantity: null };
  for (const r of itemReadings(it.raw)) {
    const hit = r.sku === it.sku ? undefined : by(r.sku);
    if (hit) return { hit, quantity: r.quantity, sku: r.sku };
  }
  return { hit: undefined, quantity: null };
};

// --- client row 80 / PV-03 D3 (21/12): orders delivered to a courier office (stop desk) ---------------------------------
/** A courier office the shop can deliver to (`CourierStopdesk` of its active couriers); `code` = the courier's own id of it. */
export type ImportOffice = { id: string; name: string; address: string | null; code: string; communeId: number };

const SEP = String.raw`\s:·,;\-–—`;
/** « Bureau », « Stop desk », « Office », « Point relais », « مكتب » at the start of a cell, then (maybe) the name of the office. */
const OFFICE_LEAD = new RegExp(String.raw`^\s*(?:bureau|stop[\s-]?desk|office|point\s+(?:de\s+)?relais|(?:ال)?مكتب)(?=$|[${SEP}])[${SEP}]*(.*)$`, 'isu');
/** « Agence <name> »: an office only when the name is a known one (« Agence Mobilis, rue … » stays a street address). */
const AGENCY_LEAD = new RegExp(String.raw`^\s*agence(?=[${SEP}])[${SEP}]*(.+)$`, 'isu');
/** « Bureau de poste … », « مكتب البريد … »: a landmark of a street address, not a courier office. */
const NOT_AN_OFFICE = /^(?:(?:de\s+la\s+|de\s+|du\s+|des\s+)?postes?(?![\p{L}\p{N}])|(?:ال)?بريد)/iu;
const OFFICE_SAYS = new Set(['bureau', 'au bureau', 'livraison au bureau', 'stop desk', 'stopdesk', 'office', 'point relais', 'point de relais', 'relais', 'sd', 'مكتب', 'المكتب', 'للمكتب', 'توصيل للمكتب'].map(foldText));
const HOME_SAYS = new Set(['domicile', 'à domicile', 'livraison à domicile', 'home', 'home delivery', 'maison', 'منزل', 'المنزل', 'للمنزل', 'توصيل للمنزل', 'البيت', 'للبيت'].map(foldText));
const YES = new Set(['1', 'oui', 'yes', 'true', 'vrai', 'x', 'نعم'].map(foldText));
const NO = new Set(['0', 'non', 'no', 'false', 'faux', 'لا'].map(foldText));

export type DeliverySays = { kind: 'none' } | { kind: 'home' } | { kind: 'office'; name: string | null } | { kind: 'unknown' };
/**
 * What a « Type de livraison » or a « Stop desk » cell says. `flag` (the « Stop desk » column): 1 / oui / x = office, 0 / non =
 * home, any other text = the office's name or code. In « Type de livraison » a text that is neither word is unreadable,
 * unless it starts with the word (« Bureau Yalidine Centre »). `name` = the cell as written (see `namedOffice`).
 */
export const readDeliveryCell = (raw: string, flag: boolean): DeliverySays => {
  const t = foldText(raw.replace(/^(\s*\d+)[.,]0+\s*$/, '$1'));
  if (!t) return { kind: 'none' };
  if (OFFICE_SAYS.has(t) || (flag && YES.has(t))) return { kind: 'office', name: null };
  if (HOME_SAYS.has(t) || (flag && NO.has(t))) return { kind: 'home' };
  return flag || OFFICE_LEAD.exec(raw)?.[1]?.trim() ? { kind: 'office', name: raw.trim() } : { kind: 'unknown' };
};
/** What follows « Bureau » / « Stop desk » … in a text that names an office (the text itself when it has no such word). */
const afterOfficeWord = (text: string): string => OFFICE_LEAD.exec(text)?.[1]?.trim() || text.trim();

/**
 * The office a text names among the offices of the wilaya: its name, « name — address » (what the export writes), the name
 * before « — », or — `codes` — the courier's code of the office / our own id. Several with that name: the one of the
 * row's commune first.
 */
export const findOffice = (offices: readonly ImportOffice[], text: string, o: { codes: boolean; communeId?: number | null }): ImportOffice | null => {
  const raw = text.trim();
  const k = foldText(raw);
  if (!k || !offices.length) return null;
  const pick = (hits: ImportOffice[]) => hits.find((x) => x.communeId === o.communeId) ?? hits[0] ?? null;
  const head = foldText(raw.split(/\s+[—–-]\s+/)[0] ?? '');
  return (
    pick(offices.filter((x) => foldText(x.name) === k || (!!x.address && foldText(`${x.name} ${x.address}`) === k))) ??
    (o.codes ? pick(offices.filter((x) => x.code.toLowerCase() === raw.toLowerCase() || x.id === raw.toLowerCase())) : null) ??
    (head && head !== k ? pick(offices.filter((x) => foldText(x.name) === head)) : null)
  );
};

/**
 * The office an address cell designates: « Bureau », « Stop desk Bab Ezzouar », « Bureau <name> — <address> » (Commandes ›
 * Exporter), or the exact name of a known office (also behind « Agence »). `desk` = the office found, `name` = the name
 * written when it was not found (null: the word alone). `null` = a street address (« Bureau de poste … » included).
 */
/** The office a « Stop desk » / « Bureau » / « Type de livraison » cell names: the text as written (an office may be called « Bureau 16-1 »), else what follows the word. */
export const namedOffice = (offices: readonly ImportOffice[], text: string, communeId?: number | null): ImportOffice | null => {
  const rest = afterOfficeWord(text);
  return findOffice(offices, text, { codes: true, communeId }) ?? (rest !== text.trim() ? findOffice(offices, rest, { codes: true, communeId }) : null);
};

export const officeInAddress = (address: string, offices: readonly ImportOffice[], communeId?: number | null): { desk: ImportOffice | null; name: string | null } | null => {
  if (!address.trim()) return null;
  const lead = OFFICE_LEAD.exec(address);
  const rest = lead ? lead[1]!.trim() : null;
  const agency = AGENCY_LEAD.exec(address)?.[1]?.trim();
  const desk = findOffice(offices, address, { codes: false, communeId }) ?? (rest ? findOffice(offices, rest, { codes: true, communeId }) : null) ?? (agency ? findOffice(offices, agency, { codes: true, communeId }) : null);
  if (desk) return { desk, name: null };
  if (rest === null || NOT_AN_OFFICE.test(rest)) return null;
  return { desk: null, name: rest || null };
};

/**
 * `available`: the units left once the unconfirmed orders are served (physical stock − reserved, as the AI catalogue — row 80;
 * below 0 when more is reserved than there is); null = not checked. `backorder`: sold out of stock too (« Accepter les
 * commandes en rupture ») — never refused, the units beyond the stock are a warning.
 */
export type ImportItem = { productId: string; variantId: string | null; name: string; hasVariants: boolean; trackStock: boolean; available: number | null; backorder?: boolean; price: number };
export type ImportCatalog = {
  /** SKU → product (no variant) or variant of a product */
  skus: Map<string, ImportItem>;
  /** `itemKey` of « product » and « product variant » → the same entries (a variant without its own SKU is found by name) */
  names: Map<string, ImportItem>;
  /** `stopdeskPrice` / `officeServed` (row 80): the office price of the fee grid; `officeServed === false` = the grid has no office price for this wilaya */
  wilayas: Map<number, { id: number; nameFr: string; nameAr?: string; served: boolean; homePrice: number; stopdeskPrice?: number; officeServed?: boolean }>;
  /** row 80: the offices of the shop's active couriers, per wilaya (absent / empty: no courier connected, or none loaded) */
  offices?: Map<number, ImportOffice[]>;
  communes: Map<number, Map<string, number>>;
  existingPhones: Set<string>;
};

/** Africa/Algiers is UTC+1 all year (04 §8). */
const ALGIERS_OFFSET_MS = 3600_000;
const DAY_MS = 86_400_000;
/** Excel serial 0 = 1899-12-30 (the 1900 leap-year bug included) — the date cells our export writes. */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
/** Wall-clock parts (Algiers) ⇒ the UTC instant; `null` when the day does not exist (31/02, month 13…). */
const wall = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null => {
  if (y < 1900 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return new Date(ms - ALGIERS_OFFSET_MS);
};
const TIME = String.raw`(?:[ T]+(\d{1,2})[:h](\d{2})(?::(\d{2})(?:\.\d+)?)?)?`;
const DMY = new RegExp(String.raw`^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})${TIME}$`);
const YMD = new RegExp(String.raw`^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})${TIME}$`);
const n = (s: string | undefined) => (s === undefined ? 0 : Number(s));

/**
 * L80 (client list 22/11): the order date of an import row — the forms our export writes and the common spreadsheet ones,
 * read as Africa/Algiers wall time (04 §8) and returned as the UTC instant:
 * - an Excel date cell (the XLSX reader gives its serial number, « 46349.4375 »), rounded to the minute;
 * - « dd/mm/yyyy [hh:mm[:ss]] » (also `-` `.` separators, a 2-digit year = 20yy, « 14h30 »);
 * - « yyyy-mm-dd [hh:mm[:ss]] » / « yyyy-mm-ddThh:mm »; an ISO instant with `Z` or an offset is taken as written.
 * `null` = unreadable.
 */
export const parseOrderDate = (raw: string): Date | null => {
  const t = raw.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  if (/^\d{4,6}(?:[.,]\d+)?$/.test(t)) {
    const serial = Number(t.replace(',', '.'));
    // 1955 … 2119: a bare number outside that range is not a date cell
    if (serial < 20_000 || serial > 80_000) return null;
    const local = Math.round((EXCEL_EPOCH_MS + serial * DAY_MS) / 60_000) * 60_000;
    return new Date(local - ALGIERS_OFFSET_MS);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(t)) {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const dmy = DMY.exec(t);
  if (dmy) {
    const y = dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return wall(y, Number(dmy[2]), Number(dmy[1]), n(dmy[4]), n(dmy[5]), n(dmy[6]));
  }
  const ymd = YMD.exec(t);
  if (ymd) return wall(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]), n(ymd[4]), n(ymd[5]), n(ymd[6]));
  return null;
};

export const resolveWilaya =(raw: string, wilayas: ImportCatalog['wilayas']): number | null => {
  const t = raw.trim();
  const n = /^\d{1,2}$/.test(t) ? Number(t) : /^(\d{1,2})\s*[-–.]/.exec(t) ? Number(/^(\d{1,2})/.exec(t)![1]) : null;
  if (n && wilayas.has(n)) return n;
  const f = fold(t.replace(/^\d{1,2}\s*[-–.]\s*/, ''));
  if (WILAYA_ALIASES[f]) return WILAYA_ALIASES[f]!;
  for (const w of wilayas.values()) if (fold(w.nameFr) === f || (w.nameAr && fold(w.nameAr) === f)) return w.id;
  return null;
};

/** The AI's notion of an order that is not delivered (`servicesOnly`, UX-082): every line is a product without stock tracking. */
const servicesOnly = (parsed: ReturnType<typeof parseItems>, cat: ImportCatalog): boolean => !!parsed && parsed.every((ref) => lookupItem(cat, ref).hit?.trackStock === false);

/** Row 102: a file without delivery columns is accepted when every order whose articles are known is made of services only. */
export function isServicesFile(rows: Record<string, string>[], mapping: OrderImportMapping, cat: ImportCatalog): boolean {
  let services = 0;
  for (const r of rows) {
    const parsed = parseItems(mapping.items ? String(r[mapping.items] ?? '') : '');
    if (!parsed || !parsed.some((ref) => lookupItem(cat, ref).hit)) continue; // an unreadable / unknown line is a row error anyway
    if (!servicesOnly(parsed, cat)) return false;
    services += 1;
  }
  return services > 0;
}

/** One row of the file → values + errors. Stock is checked per row against the stock left by the rows above it. */
export function buildOrderRow(rowNo: number, raw: Record<string, string>, mapping: OrderImportMapping, cat: ImportCatalog, taken: Map<string, number>, now: Date = new Date()): OrderImportPreviewRow {
  const get = (f: OrderImportField) => (mapping[f] ? String(raw[mapping[f]!] ?? '').trim() : '');
  const errors: OrderImportRowError[] = [];
  const warnings: OrderImportRowError[] = [];
  const name = get('clientName');
  if (!fullName.safeParse(name).success) errors.push({ field: 'clientName', code: 'VALIDATION_ERROR', params: { rule: 'validation.name' } });
  const phone = normalizePhoneDz(get('phone'));
  if (!isPhoneDz(phone)) errors.push({ field: 'phone', code: 'VALIDATION_ERROR', params: { rule: 'validation.phone' } });
  const parsed = parseItems(get('items'));
  const fileWilaya = resolveWilaya(get('wilaya'), cat.wilayas);
  const address = get('address');
  const fileCommune = fileWilaya && get('commune') ? (cat.communes.get(fileWilaya)?.get(fold(get('commune'))) ?? null) : null;
  // row 80: delivered to a courier office? A « Type de livraison » cell decides first, then « Stop desk », then the address cell
  const offices = (fileWilaya ? cat.offices?.get(fileWilaya) : undefined) ?? [];
  const typeSays = readDeliveryCell(get('deliveryType'), false);
  const deskSays = readDeliveryCell(get('stopdesk'), true);
  const says = typeSays.kind === 'office' || typeSays.kind === 'home' ? typeSays : deskSays.kind === 'office' || deskSays.kind === 'home' ? deskSays : null;
  const inAddress = says?.kind === 'home' ? null : officeInAddress(address, offices, fileCommune);
  const toOffice = says ? says.kind === 'office' : !!inAddress;
  // row 102: services only and no complete address in the file ⇒ nothing to deliver (a complete one is kept: the shop asked for it)
  const noDelivery = servicesOnly(parsed, cat) && !(fileWilaya && (address.length >= 10 || toOffice));
  const isStopdesk = toOffice && !noDelivery;
  const wilayaId = noDelivery ? null : fileWilaya;
  const wilaya = wilayaId ? cat.wilayas.get(wilayaId)! : null;
  if (noDelivery) {
    // no wilaya, commune or address to check
  } else if (!wilaya) errors.push({ field: 'wilaya', code: 'VALIDATION_ERROR', params: { rule: 'validation.wilaya' } });
  else if (!wilaya.served) errors.push({ field: 'wilaya', code: 'WILAYA_NOT_SERVED' });
  // the grid has no office price there: the order would be refused at the commit (04 §4 « stop-desk needs a stop-desk price »)
  else if (isStopdesk && wilaya.officeServed === false) errors.push({ field: 'wilaya', code: 'WILAYA_NOT_SERVED', params: { reason: 'stopdesk', wilaya: wilaya.nameFr } });
  if (!noDelivery && typeSays.kind === 'unknown') errors.push({ field: 'deliveryType', code: 'VALIDATION_ERROR', params: { rule: 'validation.invalid', value: get('deliveryType').slice(0, 40) } });
  // the office: named in a column (name or code), else the one the address cell designates
  const officeNames = isStopdesk ? [deskSays, typeSays].flatMap((x) => (x.kind === 'office' && x.name ? [x.name] : [])) : [];
  const desk = isStopdesk ? (officeNames.map((asked) => namedOffice(offices, asked, fileCommune)).find((x) => !!x) ?? inAddress?.desk ?? null) : null;
  const officeAsked = isStopdesk && !desk ? (officeNames[0] ? afterOfficeWord(officeNames[0]) : (inAddress?.name ?? null)) : null;
  // an office named but not found: the order is an office order all the same, the merchant picks the office on the order
  if (officeAsked && wilaya) warnings.push({ field: 'stopdesk', code: 'NOT_FOUND', params: { office: officeAsked.slice(0, 80), wilaya: wilaya.nameFr, offices: offices.length } });
  const communeRaw = noDelivery ? '' : get('commune');
  // an office row without a commune takes the commune of its office
  const communeId = wilayaId && communeRaw ? fileCommune : isStopdesk && wilaya ? (desk?.communeId ?? null) : null;
  if (communeRaw.length > 100) errors.push({ field: 'commune', code: 'VALIDATION_ERROR', params: { rule: 'validation.commune' } });
  // no street address is asked for an office order; what the cell holds besides the office (a street, an office not found) is kept
  const officeAddress = inAddress ? (!desk && inAddress.name ? address : null) : address || null;
  if (!noDelivery && !isStopdesk && address.length < 10) errors.push({ field: 'address', code: 'VALIDATION_ERROR', params: { rule: 'validation.address' } });
  const note = get('note') || null;
  // L80: the order date of the file (empty ⇒ dated at the import); unreadable or later than now ⇒ row error
  const dateRaw = get('orderedAt');
  const orderedAt = dateRaw ? parseOrderDate(dateRaw) : null;
  if (dateRaw && !orderedAt) errors.push({ field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'format', value: dateRaw.slice(0, 40) } });
  else if (orderedAt && orderedAt.getTime() > now.getTime()) errors.push({ field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'future', value: dateRaw.slice(0, 40) } });
  const items: OrderImportPreviewRow['values']['items'] = [];
  let subtotal = 0;
  if (!parsed) errors.push({ field: 'items', code: 'VALIDATION_ERROR', params: { rule: 'validation.quantity' } });
  else {
    const need = new Map<string, number>();
    for (const ref of parsed) {
      const found = lookupItem(cat, ref);
      const hit = found.hit;
      const it = { sku: found.sku ?? ref.sku, quantity: found.quantity ?? ref.quantity };
      if (!hit) {
        errors.push({ field: 'items', code: 'NOT_FOUND', params: { sku: it.sku } });
        items.push({ sku: it.sku, quantity: it.quantity, productId: null, variantId: null, name: null, unitPrice: null });
        continue;
      }
      if (hit.hasVariants && !hit.variantId) errors.push({ field: 'items', code: 'VARIANT_REQUIRED', params: { sku: it.sku } });
      items.push({ sku: it.sku, quantity: it.quantity, productId: hit.productId, variantId: hit.variantId, name: hit.name, unitPrice: hit.price });
      subtotal += hit.price * it.quantity;
      if (hit.trackStock && hit.available !== null) {
        const k = `${hit.productId}|${hit.variantId ?? ''}`;
        need.set(k, (need.get(k) ?? 0) + it.quantity);
        const left = hit.available - (taken.get(k) ?? 0);
        const beyond = (need.get(k) ?? 0) - Math.max(0, left);
        if (beyond > 0 && hit.backorder) {
          // row 80: a product sold out of stock is imported, the merchant sees how many units are missing
          const w = warnings.find((x) => x.params?.key === k);
          if (w) w.params!.beyond = beyond;
          else warnings.push({ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { key: k, product: hit.name, beyond } });
        } else if (beyond > 0) errors.push({ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: hit.name, available: Math.max(0, left) } });
      }
    }
    // a valid row reserves its quantities for the rows below it (the commit takes them in file order)
    if (!errors.length) for (const [k, q] of need) taken.set(k, (taken.get(k) ?? 0) + q);
  }
  return {
    row: rowNo,
    ok: errors.length === 0,
    values: {
      clientName: name || null,
      phone: isPhoneDz(phone) ? phone : get('phone') || null,
      wilayaId,
      wilaya: noDelivery ? null : (wilaya?.nameFr ?? (get('wilaya') || null)),
      commune: communeRaw || null,
      communeId,
      address: noDelivery ? null : isStopdesk ? officeAddress : address || null,
      note,
      orderedAt: orderedAt ? orderedAt.toISOString() : null,
      ...(isStopdesk ? { isStopdesk: true, stopdeskId: desk?.id ?? null, stopdeskName: desk?.name ?? null } : {}),
      items,
    },
    total: noDelivery ? subtotal : wilaya && parsed ? subtotal + (isStopdesk ? (wilaya.stopdeskPrice ?? 0) : wilaya.homePrice) : null,
    ...(noDelivery ? { noDelivery: true } : {}),
    client: isPhoneDz(phone) ? (cat.existingPhones.has(phone) ? 'existing' : 'new') : null,
    errors,
    // `key` only served to add up the lines of one product
    ...(warnings.length ? { warnings: warnings.map((w) => ({ field: w.field, code: w.code, params: Object.fromEntries(Object.entries(w.params ?? {}).filter(([k]) => k !== 'key')) })) } : {}),
  };
}
