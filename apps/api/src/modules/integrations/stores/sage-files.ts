// CDC §8.4 — Sage: no connection, two files (docs/specs/16-store-connectors.md §8). In: the article list exported from Sage
// (reference, name, price, quantity). Out: the orders to enter there. Pure functions, unit-tested.
import { fold } from '../../ai/tools/wilaya-aliases';
import { AppException } from '../../../core/errors/app.exception';
import { readTable, safe, TableFileError } from '../../jobs/table-file';
import type { StoreProduct } from './store.gateway';

const COLUMNS = {
  sku: ['reference', 'reference article', 'ref', 'ref article', 'code', 'code article', 'article', 'sku', 'ar ref', 'n article'],
  name: ['designation', 'libelle', 'nom', 'design', 'ar design', 'designation article', 'name', 'intitule'],
  price: ['prix de vente', 'prix vente', 'prix', 'prix ttc', 'prix de vente ttc', 'pv', 'pv ttc', 'pv ht', 'prix de vente ht', 'prix ht', 'ar prixven', 'price'],
  stock: ['stock', 'stock reel', 'quantite', 'quantite en stock', 'qte', 'qte stock', 'qte en stock', 'stock disponible', 'disponible', 'as qtesto'],
} as const;
const key = (h: string) => fold(h.replace(/[_.\-/°()]+/g, ' ')).replace(/\s+/g, ' ').trim();

/** Sage writes its files in the Windows code page: read as UTF-8 when valid, else as Windows-1252. */
export const toUtf8 = (buf: Buffer): Buffer => {
  if (buf[0] === 0x50 && buf[1] === 0x4b) return buf; // xlsx
  if (buf[0] === 0xff && buf[1] === 0xfe) return Buffer.from(new TextDecoder('utf-16le').decode(buf), 'utf8');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return buf;
  } catch {
    return Buffer.from(new TextDecoder('windows-1252').decode(buf), 'utf8');
  }
};
/** « 1 250,00 » « 1.250,00 » « 1250.5 » → number; null when it is not one. */
export const numberOf = (raw: string): number | null => {
  let s = raw.replace(/[\s\u00a0\u202f]|DA|DZD/gi, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

export const readArticles = (buf: Buffer, fileName: string, mime: string): StoreProduct[] => {
  let table;
  try {
    // .txt = what « Fichier › Exporter » of Sage proposes
    table = readTable(toUtf8(buf), fileName.replace(/\.(txt|asc)$/i, '.csv'), mime);
  } catch (e) {
    if (e instanceof TableFileError) throw new AppException('STORE_FILE_INVALID');
    throw e;
  }
  const heads = table.headers.map(key);
  const at = (f: keyof typeof COLUMNS) => {
    for (const alias of COLUMNS[f]) {
      const i = heads.indexOf(alias);
      if (i >= 0) return i;
    }
    return -1;
  };
  const [sku, name, price, stock] = [at('sku'), at('name'), at('price'), at('stock')];
  if (sku < 0 || name < 0) throw new AppException('STORE_FILE_INVALID');
  const seen = new Map<string, StoreProduct>();
  for (const r of table.rows) {
    const ref = (r[sku] ?? '').trim();
    if (!ref) continue;
    const q = stock < 0 ? null : numberOf(r[stock] ?? '');
    seen.set(ref, { id: ref, sku: ref, name: (r[name] ?? '').trim() || ref, description: '', price: Math.round((price < 0 ? null : numberOf(r[price] ?? '')) ?? 0), oldPrice: null, stock: q === null ? null : Math.trunc(q), weightGrams: null, active: true, images: [], variants: [] });
  }
  if (!seen.size) throw new AppException('STORE_FILE_INVALID');
  return [...seen.values()];
};

export type SageLine = { type: 'BC' | 'ANNULATION'; number: string; date: string; client: string; phone: string; address: string; commune: string; wilaya: string; sku: string; name: string; quantity: number; unitPrice: number; total: number; shipping: number; orderTotal: number; status: string };
const OUT: [string, keyof SageLine][] = [['Type', 'type'], ['N° pièce', 'number'], ['Date', 'date'], ['Client', 'client'], ['Téléphone', 'phone'], ['Adresse', 'address'], ['Commune', 'commune'], ['Wilaya', 'wilaya'], ['Référence article', 'sku'], ['Désignation', 'name'], ['Quantité', 'quantity'], ['Prix unitaire', 'unitPrice'], ['Montant', 'total'], ['Frais de livraison', 'shipping'], ['Total commande', 'orderTotal'], ['Statut', 'status']];
/** Semicolons and a BOM: opened as it is by Excel in French and by the parametrable import of Sage. */
export const writeSageOrders = (lines: SageLine[]): string => {
  const cell = (v: string | number) => {
    const s = String(safe(v) ?? '');
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\ufeff${[OUT.map(([h]) => h), ...lines.map((l) => OUT.map(([, k]) => l[k]))].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
};
