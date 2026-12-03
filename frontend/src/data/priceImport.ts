import { isIsoDate, toBase } from '../engine';
import type { Catalog, Product } from '../engine';
import { addDaysIso } from '../lib/dates';
import { parseNumberInput } from '../lib/numbers';
import type { NewPrice, OwnPrice } from './types';

export interface PriceImportResult {
  entries: NewPrice[];
  errors: string[];
  skippedDuplicates: number;
}

export interface PriceImportOptions {
  today: string;
  defaultSource?: string;
  defaultDate?: string;
  defaultChainId?: string | null;
  existing?: OwnPrice[];
}

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 1000;

const UNIT_ALIASES: Record<string, NewPrice['package_unit']> = {
  g: 'g',
  'г': 'g',
  'гр': 'g',
  kg: 'kg',
  'кг': 'kg',
  ml: 'ml',
  'мл': 'ml',
  l: 'l',
  'л': 'l',
  pcs: 'pcs',
  pc: 'pcs',
  'шт': 'pcs',
  'шт.': 'pcs',
};

const KEY_ALIASES: Record<string, string> = {
  product_id: 'product_id',
  product: 'product_id',
  'продукт': 'product_id',
  'товар': 'product_id',
  'название': 'product_id',
  price_kop: 'price_kop',
  price: 'price_rub',
  price_rub: 'price_rub',
  'цена': 'price_rub',
  'цена_руб': 'price_rub',
  'цена, ₽': 'price_rub',
  package_size: 'package_size',
  size: 'package_size',
  'размер': 'package_size',
  'упаковка': 'package_size',
  'размер упаковки': 'package_size',
  package_unit: 'package_unit',
  unit: 'package_unit',
  'единица': 'package_unit',
  'ед': 'package_unit',
  'ед.': 'package_unit',
  source: 'source',
  'источник': 'source',
  date: 'date',
  observed_on: 'date',
  'дата': 'date',
  kind: 'kind',
  'вид': 'kind',
  loose: 'loose',
  'развес': 'loose',
  'на развес': 'loose',
  available: 'available',
  'наличие': 'available',
  'в наличии': 'available',
};

function parseBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : undefined;
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  if (['true', '1', 'да', 'yes', '+'].includes(s)) return true;
  if (['false', '0', 'нет', 'no', '-'].includes(s)) return false;
  return undefined;
}

/** Accepts YYYY-MM-DD or Russian DD.MM.YYYY and validates reasonable range [2000-01-01 .. today+1]. */
function normalizeDate(v: unknown, fallback: string, maxDate: string): string | null {
  if (v === undefined || v === null || String(v).trim() === '') return fallback;
  const s = String(v).trim();
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  const iso = ru ? `${ru[3]}-${ru[2]}-${ru[1]}` : s;
  if (!isIsoDate(iso)) return null;
  if (iso < '2000-01-01' || iso > maxDate) return null;
  return iso;
}

function resolveProduct(raw: unknown, catalog: Catalog, byName: Map<string, Product>): Product | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return null;
  if (catalog.products[t]) return catalog.products[t] as Product;
  return byName.get(t.toLowerCase()) ?? null;
}

/** Splits RFC-4180 CSV (supporting comma or semicolon delimiters, quoted values, CRLF/LF). */
function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLineEnd = clean.search(/\r?\n/);
  const head = firstLineEnd >= 0 ? clean.slice(0, firstLineEnd) : clean;
  // Semicolon wins when present outside quotes cleanly or outnumbers commas (Russian Excel exports).
  const sep = head.split(';').length > head.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function normalizeRowKeys(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const canonical = KEY_ALIASES[k.trim().toLowerCase()];
    if (canonical && out[canonical] === undefined) out[canonical] = v;
  }
  return out;
}

function parseRawNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NaN;
  if (typeof v === 'string') return parseNumberInput(v);
  return Number.NaN;
}

function entryKey(e: { product_id: string; date?: string; price_kop: number; package_size: number; package_unit: string; chain_id?: string | null }): string {
  return `${e.product_id}|${e.date ?? ''}|${e.price_kop}|${e.package_size}|${e.package_unit}|${e.chain_id ?? ''}`;
}

/** Parses CSV or JSON price lists without executing anything; validates products, amounts, units and deduplicates repeats. */
export function parsePriceImport(text: string, catalog: Catalog, opts: PriceImportOptions): PriceImportResult {
  if (text.length > MAX_BYTES) {
    return { entries: [], errors: ['Файл слишком большой (максимум 2 МБ).'], skippedDuplicates: 0 };
  }
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { entries: [], errors: ['Файл или текст пуст.'], skippedDuplicates: 0 };
  }

  const rows: Record<string, unknown>[] = [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { entries: [], errors: ['Не удалось прочитать JSON: проверьте синтаксис файла.'], skippedDuplicates: 0 };
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).entries)
        ? ((parsed as Record<string, unknown>).entries as unknown[])
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).observations)
          ? ((parsed as Record<string, unknown>).observations as unknown[])
          : null;
    if (!list) {
      return { entries: [], errors: ['JSON должен быть массивом цен или объектом с полем "entries".'], skippedDuplicates: 0 };
    }
    if (list.length > MAX_ROWS) {
      return { entries: [], errors: [`Не больше ${MAX_ROWS} строк за один импорт.`], skippedDuplicates: 0 };
    }
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { entries: [], errors: [`Строка ${i + 1}: ожидается объект.`], skippedDuplicates: 0 };
      }
      rows.push(normalizeRowKeys(item as Record<string, unknown>));
    }
  } else {
    const csv = parseCsvRows(trimmed);
    if (csv.length < 2) {
      return { entries: [], errors: ['CSV должен содержать строку заголовков и хотя бы одну строку с ценой.'], skippedDuplicates: 0 };
    }
    if (csv.length - 1 > MAX_ROWS) {
      return { entries: [], errors: [`Не больше ${MAX_ROWS} строк за один импорт.`], skippedDuplicates: 0 };
    }
    const headers = (csv[0] as string[]).map((h) => KEY_ALIASES[h.trim().toLowerCase()] ?? h.trim().toLowerCase());
    if (!headers.includes('product_id') || (!headers.includes('price_rub') && !headers.includes('price_kop'))) {
      return {
        entries: [],
        errors: ['В заголовке CSV нужны столбцы продукта (product_id или продукт) и цены (price или цена).'],
        skippedDuplicates: 0,
      };
    }
    for (let i = 1; i < csv.length; i += 1) {
      const cols = csv[i] as string[];
      const raw: Record<string, unknown> = {};
      headers.forEach((h, j) => {
        if (cols[j] !== undefined && cols[j] !== '') raw[h] = cols[j];
      });
      rows.push(raw);
    }
  }

  const byName = new Map<string, Product>();
  for (const p of Object.values(catalog.products)) byName.set(p.name.trim().toLowerCase(), p);
  const defaultDate = opts.defaultDate && isIsoDate(opts.defaultDate) ? opts.defaultDate : opts.today;
  const defaultSource = (opts.defaultSource ?? 'импорт').trim().slice(0, 120) || 'импорт';
  const maxDate = addDaysIso(opts.today, 1);

  const seenKeys = new Set<string>(
    (opts.existing ?? []).map((e) => entryKey(e)),
  );
  const entries: NewPrice[] = [];
  const errors: string[] = [];
  let skippedDuplicates = 0;

  rows.forEach((r, idx) => {
    const rowLabel = `Строка ${idx + 1}`;
    const product = resolveProduct(r.product_id, catalog, byName);
    if (!product) {
      errors.push(`${rowLabel}: неизвестный продукт «${String(r.product_id ?? '')}».`);
      return;
    }

    let priceKop: number | null = null;
    if (r.price_kop !== undefined && r.price_kop !== null && String(r.price_kop).trim() !== '') {
      const k = parseRawNumber(r.price_kop);
      if (k !== null && Number.isInteger(k) && k > 0 && k <= 10_000_000) priceKop = k;
    } else if (r.price_rub !== undefined && r.price_rub !== null && String(r.price_rub).trim() !== '') {
      const rubVal = parseRawNumber(r.price_rub);
      if (rubVal !== null && Number.isFinite(rubVal) && rubVal >= 0.01 && rubVal <= 100_000) priceKop = Math.round(rubVal * 100);
    }
    if (priceKop === null || priceKop <= 0) {
      errors.push(`${rowLabel} (${product.name}): укажите цену от 0,01 ₽.`);
      return;
    }

    let size: number | null = null;
    let unit: NewPrice['package_unit'] | null = null;
    const rawSize = r.package_size;
    const rawUnit = r.package_unit;
    if (rawSize !== undefined && rawSize !== null && String(rawSize).trim() !== '') {
      const parsedSize = parseRawNumber(rawSize);
      if (parsedSize !== null && Number.isFinite(parsedSize) && parsedSize > 0 && parsedSize <= 100_000) size = parsedSize;
    } else if (product.package) {
      size = product.package.size;
    }
    if (typeof rawUnit === 'string' && rawUnit.trim() !== '') {
      unit = UNIT_ALIASES[rawUnit.trim().toLowerCase()] ?? null;
    } else if (product.package) {
      unit = product.package.unit;
    } else {
      unit = product.base_unit;
    }
    if (size === null || unit === null) {
      errors.push(`${rowLabel} (${product.name}): укажите корректный размер и единицу упаковки (g, kg, ml, l, pcs).`);
      return;
    }
    if (toBase(product, size, unit) === null) {
      errors.push(`${rowLabel} (${product.name}): единица «${unit}» несовместима с продуктом.`);
      return;
    }

    const rowDate = normalizeDate(r.date, defaultDate, maxDate);
    if (!rowDate) {
      errors.push(`${rowLabel} (${product.name}): некорректная дата «${String(r.date)}» (нужна ГГГГ-ММ-ДД или ДД.ММ.ГГГГ, не в будущем).`);
      return;
    }

    const loose = parseBool(r.loose);
    if (r.loose !== undefined && r.loose !== null && String(r.loose).trim() !== '' && loose === undefined) {
      errors.push(`${rowLabel} (${product.name}): поле loose/развес должно быть да/нет или true/false.`);
      return;
    }
    const available = parseBool(r.available);
    if (r.available !== undefined && r.available !== null && String(r.available).trim() !== '' && available === undefined) {
      errors.push(`${rowLabel} (${product.name}): поле available/наличие должно быть да/нет или true/false.`);
      return;
    }

    const source = typeof r.source === 'string' && r.source.trim() ? r.source.trim().slice(0, 120) : defaultSource;
    const kind = r.kind === 'receipt' ? 'receipt' : 'manual';
    const entry: NewPrice = {
      product_id: product.id,
      price_kop: priceKop,
      package_size: size,
      package_unit: unit,
      loose: loose ?? false,
      date: rowDate,
      kind,
      chain_id: opts.defaultChainId ?? null,
      source,
      ...(available !== undefined ? { available } : {}),
    };
    const key = entryKey(entry);
    if (seenKeys.has(key)) {
      skippedDuplicates += 1;
      return;
    }
    seenKeys.add(key);
    entries.push(entry);
  });

  return { entries, errors, skippedDuplicates };
}
