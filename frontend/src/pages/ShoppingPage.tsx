import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { approxPieces } from '../engine';
import type { ManualLine } from '../engine';
import type { ShoppingView } from '../data/types';
import { downloadBlob } from '../data/backup';
import { useApp } from '../state/app';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import { CityChooser } from '../ui/CityChooser';
import { Banner, Empty, ErrorBox, Field, Loading, NumberInput, PageHead, Sheet } from '../ui/kit';
import { PriceSheet } from '../ui/PriceSheet';
import { dayMonth } from '../lib/dates';
import { buyAmount, newId, num, plural, quantity, rub } from '../lib/format';
import { QUICK_SHOPPING_PRESETS, formatRemainingShoppingText, guessDepartment, hasManualItemName, normalizeSearch, shoppingDepartments } from '../lib/shopping';
import { buildExportModel, shoppingText } from '../export/model';

type Line = ShoppingView['lines'][number];
type ManualViewLine = ShoppingView['manual_lines'][number];

const KIND_NAMES: Record<string, string> = { manual: 'ваша цена', receipt: 'чек', community: 'цены пользователей', scraped: 'сайт сети', rosstat: 'средняя цена Росстата (оценка)' };

/** Units a hand-added line can have; the value is stored as typed, not converted. */
const MANUAL_UNITS = ['шт.', 'уп.', 'г', 'кг', 'мл', 'л'];

const qty = quantity;

/** « · 2 уп. по 900 г»; pieces sold one by one read «· 3 шт.», not «3 уп. по 1 шт.». */
function packageText(pkg: { count: number; size: number; unit: string } | null): string {
  if (!pkg || pkg.count <= 0) return '';
  if (pkg.unit === 'pcs' && pkg.size === 1) return '';
  return ` · ${pkg.count} уп. по ${qty(pkg.size, pkg.unit)}`;
}

/** « · ≈ 2 шт.» for a loose product bought by weight whose mass of one piece is known (lemons, avocados). */
function piecesText(l: Line, product: Parameters<typeof approxPieces>[0]): string {
  if (l.package || l.unit !== 'g' || l.at_home || l.to_buy <= 0) return '';
  const pieces = approxPieces(product, l.to_buy);
  return pieces ? ` · ≈ ${pieces} шт.` : '';
}

interface DeptBucket {
  dept: string;
  auto: Line[];
  manual: ManualViewLine[];
  totalCount: number;
  doneCount: number;
  visibleCount: number;
}

export default function ShoppingPage() {
  const { gateway, catalog, household, canWrite, reportError, toast, bump, refreshHousehold } = useApp();
  const { record, loading: menuLoading } = useCurrentMenu();
  const [view, setView] = useState<ShoppingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<Line | null>(null);
  const [editing, setEditing] = useState<ManualViewLine | null>(null);
  const [hideDone, setHideDone] = useState(false);
  const [onlyNoPrice, setOnlyNoPrice] = useState(false);
  const [onlyManual, setOnlyManual] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState<string | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [priceProductId, setPriceProductId] = useState<string | null | undefined>(undefined);
  const seenSent = useRef<string | null>(null);
  const viewRef = useRef<ShoppingView | null>(null);
  viewRef.current = view;
  const seenSync = useRef<Promise<void> | null>(null);
  const userEdited = useRef(false);
  const patchChain = useRef(Promise.resolve());

  const load = async () => {
    if (!record) return;
    try {
      const next = await gateway.getShopping(record.id);
      userEdited.current = false;
      viewRef.current = next;
      setView(next);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить список.');
    }
  };

  useEffect(() => {
    seenSync.current = null;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.id, record?.revision, gateway]);

  // Remember the quantities the user has seen, so later menu edits can mark what changed. The marks
  // stay until the user confirms them («Понятно»); without changes the record is kept up to date quietly.
  useEffect(() => {
    if (!view || !record || !canWrite) return;
    const key = `${record.id}:${record.revision}`;
    if (seenSent.current === key) return;
    seenSent.current = key;
    if (view.lines.some((l) => l.changed)) return;
    const seen: Record<string, number> = {};
    for (const l of view.lines) seen[l.id] = l.to_buy;
    const same = Object.keys(seen).length === Object.keys(view.state.seen).length && Object.entries(seen).every(([k, v]) => view.state.seen[k] === v);
    if (!same) {
      const sync = gateway
        .patchShopping(record.id, { seen }, view.shopping_revision)
        .then((updated) => {
          const cur = viewRef.current;
          if (!userEdited.current && (!cur || updated.shopping_revision >= cur.shopping_revision)) {
            viewRef.current = updated;
            setView(updated);
          } else if (cur && updated.shopping_revision > cur.shopping_revision) {
            viewRef.current = { ...cur, shopping_revision: updated.shopping_revision, state: { ...cur.state, seen: updated.state.seen } };
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (seenSync.current === sync) seenSync.current = null;
        });
      seenSync.current = sync;
    }
  }, [view, record, gateway, canWrite]);

  const acknowledgeChanges = () => {
    if (!view || !canWrite) return;
    const seen: Record<string, number> = {};
    for (const l of view.lines) seen[l.id] = l.to_buy;
    patch({ seen }, (v) => ({ ...v, lines: v.lines.map((l) => ({ ...l, changed: false })) }));
  };

  const patch = (p: Partial<ShoppingView['state']>, optimistic?: (v: ShoppingView) => ShoppingView) => {
    if (!record || !viewRef.current || !canWrite) return;
    userEdited.current = true;
    if (optimistic) {
      const opt = optimistic(viewRef.current);
      viewRef.current = opt;
      setView(opt);
    }
    const nextRun = patchChain.current.then(async () => {
      if (seenSync.current) await seenSync.current;
      const current = viewRef.current;
      if (!record || !current) return;
      try {
        const saved = await gateway.patchShopping(record.id, p, current.shopping_revision);
        viewRef.current = saved;
        setView(saved);
      } catch (e) {
        reportError(e);
        await load();
      }
    });
    patchChain.current = nextRun.catch(() => undefined);
  };

  const toggle = (id: string, field: 'purchased' | 'at_home') => {
    if (!view || !canWrite) return;
    const current = view.state.marks[id] ?? {};
    const next = { ...current, [field]: !current[field] };
    patch({ marks: { [id]: next } }, (v) => ({
      ...v,
      lines: v.lines.map((l) => (l.id === id ? { ...l, [field]: !l[field] } : l)),
      manual_lines: v.manual_lines.map((l) => (l.id === id ? { ...l, [field]: !l[field] } : l)),
    }));
  };

  const addManualName = (rawName: string, clearInput = false) => {
    const name = rawName.trim();
    if (!name || !view || !canWrite) return;
    const department = guessDepartment(name, catalog);
    const line: ManualLine = { id: `manual:${newId('line')}`, name, qty: null, unit: null, department, price_kop: null };
    if (clearInput) setNewItem('');
    setCollapsed((prev) => {
      if (!prev.has(department)) return prev;
      const next = new Set(prev);
      next.delete(department);
      return next;
    });
    patch({ manual_lines: [...view.state.manual_lines, line] });
    if (department !== 'Другое') toast(`Добавлено в отдел «${department}»`);
  };

  const addManual = () => addManualName(newItem, true);

  const saveManual = (line: ManualLine) => {
    if (!view || !canWrite) return;
    setEditing(null);
    patch({ manual_lines: view.state.manual_lines.map((l) => (l.id === line.id ? line : l)) });
  };

  const removeManual = (id: string) => {
    if (!view || !canWrite) return;
    const before = view.state.manual_lines;
    patch({ manual_lines: before.filter((l) => l.id !== id) });
    toast('Строка удалена', { undo: () => patch({ manual_lines: before }) });
  };

  const clearPurchasedManual = () => {
    if (!view || !canWrite) return;
    const purchasedIdsSet = new Set(view.manual_lines.filter((m) => m.purchased).map((m) => m.id));
    if (purchasedIdsSet.size === 0) return;
    const before = view.state.manual_lines;
    patch({ manual_lines: before.filter((m) => !purchasedIdsSet.has(m.id)) });
    toast(`Удалено: ${purchasedIdsSet.size} ${plural(purchasedIdsSet.size, 'своя строка', 'свои строки', 'своих строк')}`, {
      undo: () => patch({ manual_lines: before }),
    });
  };

  const transfer = async (ids: string[]) => {
    if (!record || !canWrite) return;
    try {
      const r = await gateway.transferPurchases(record.id, ids);
      toast(r.added.length > 0 ? `В остатки добавлено: ${r.added.length} ${plural(r.added.length, 'продукт', 'продукта', 'продуктов')}` : 'Эти покупки уже перенесены в остатки', { tone: 'success' });
      bump();
      void load();
    } catch (e) {
      reportError(e);
    }
  };

  const q = normalizeSearch(query);
  const departments = useMemo(() => {
    const extra: string[] = [];
    for (const l of view?.lines ?? []) extra.push(l.department);
    for (const m of view?.manual_lines ?? []) extra.push(m.department);
    return shoppingDepartments(catalog, extra);
  }, [catalog, view]);

  const missingPricesCount = view?.totals.missing_prices.length ?? 0;
  const anyPrice = Boolean(view?.lines.some((l) => l.price_kop !== null));
  const effectiveOnlyNoPrice = onlyNoPrice && anyPrice && missingPricesCount > 0;
  const effectiveOnlyManual = onlyManual && Boolean(view && view.manual_lines.length > 0);

  const buckets = useMemo(() => {
    const map = new Map<string, DeptBucket>();
    const ensure = (dept: string): DeptBucket => {
      let b = map.get(dept);
      if (!b) {
        b = { dept, auto: [], manual: [], totalCount: 0, doneCount: 0, visibleCount: 0 };
        map.set(dept, b);
      }
      return b;
    };
    for (const l of view?.lines ?? []) {
      const b = ensure(l.department);
      const done = l.purchased || l.at_home || l.to_buy === 0;
      b.totalCount += 1;
      if (done) b.doneCount += 1;
      if (effectiveOnlyManual) continue;
      if (hideDone && done) continue;
      if (effectiveOnlyNoPrice && !(l.to_buy > 0 && !l.at_home && l.purchase_cost_kop === null)) continue;
      if (q && !normalizeSearch(l.name).includes(q)) continue;
      b.auto.push(l);
      b.visibleCount += 1;
    }
    for (const m of view?.manual_lines ?? []) {
      const dept = m.department || 'Другое';
      const b = ensure(dept);
      const done = m.purchased || m.at_home;
      b.totalCount += 1;
      if (done) b.doneCount += 1;
      if (hideDone && done) continue;
      if (effectiveOnlyNoPrice) continue;
      if (q && !normalizeSearch(m.name).includes(q)) continue;
      b.manual.push(m);
      b.visibleCount += 1;
    }
    return departments.map((d) => map.get(d)).filter((b): b is DeptBucket => Boolean(b && b.visibleCount > 0));
  }, [view, hideDone, effectiveOnlyNoPrice, effectiveOnlyManual, q, departments]);

  if (menuLoading) return <Loading />;
  if (!record)
    return (
      <>
        <PageHead title="Покупки" />
        <Empty icon="cart" title="Список появится вместе с меню" action={<Link to="/menu" className="btn primary">{canWrite ? 'Составить меню' : 'К меню'}</Link>}>
          Список собирается из меню автоматически и учитывает то, что есть дома.
        </Empty>
      </>
    );
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (!view) return <Loading />;

  const remaining = view.lines.filter((l) => !l.purchased && !l.at_home && l.to_buy > 0).length + view.manual_lines.filter((l) => !l.purchased && !l.at_home).length;
  const total = view.lines.filter((l) => l.to_buy > 0).length + view.manual_lines.length;
  const boughtPct = total > 0 ? Math.round(((total - remaining) / total) * 100) : 100;
  const allItemsCount = view.lines.length + view.manual_lines.length;
  const purchasedIds = view.lines.filter((l) => l.purchased && !l.transferred && l.convertible && l.buy_qty > 0).map((l) => l.id);
  const purchasedManualCount = view.manual_lines.filter((m) => m.purchased).length;
  const manualNames = view.state.manual_lines.map((m) => m.name);
  const changed = view.lines.filter((l) => l.changed).length;
  const budget = view.budget;
  const firstMissingProductId = view.lines.find((l) => l.to_buy > 0 && !l.at_home && l.purchase_cost_kop === null)?.product_id ?? view.lines[0]?.product_id ?? null;
  const members = household?.members ?? [];
  const allExpanded = buckets.every((b) => !collapsed.has(b.dept));

  const toggleAllDepts = () => {
    if (allExpanded) setCollapsed(new Set(buckets.map((b) => b.dept)));
    else setCollapsed(new Set());
  };

  const copyRemaining = async () => {
    try {
      const text = formatRemainingShoppingText(view.lines, view.manual_lines, departments);
      if (!text) return;
      await navigator.clipboard.writeText(text);
      toast('Остаток списка скопирован', { tone: 'success' });
    } catch (e) {
      reportError(e);
    }
  };

  const doExport = async (kind: 'xlsx' | 'pdf' | 'share') => {
    setExporting(kind);
    try {
      const model = buildExportModel(record, view, members);
      if (kind === 'share') {
        const text = shoppingText(model);
        if (navigator.share) await navigator.share({ title: 'Список покупок', text });
        else {
          await navigator.clipboard.writeText(text);
          toast('Список скопирован в буфер обмена', { tone: 'success' });
        }
      } else if (kind === 'xlsx') {
        const { buildXlsx } = await import('../export/files');
        await downloadBlob(`foodo-${record.menu.start_date}.xlsx`, await buildXlsx(model));
      } else {
        const { buildPdf } = await import('../export/files');
        await downloadBlob(`foodo-${record.menu.start_date}.pdf`, await buildPdf(model));
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) reportError(e);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="stack" style={{ ['--gap' as string]: '14px' }}>
      <PageHead
        eyebrow={`Меню с ${dayMonth(record.menu.start_date)} · ${record.menu.days} ${plural(record.menu.days, 'день', 'дня', 'дней')}`}
        title="Покупки"
        subtitle={
          total === 0
            ? 'Покупать ничего не нужно'
            : remaining === 0
              ? `Всё куплено ✓ (${total})`
              : `Осталось купить: ${remaining} из ${total} ${plural(total, 'позиции', 'позиций', 'позиций')} · куплено ${boughtPct}%`
        }
        actions={
          <>
            {remaining > 0 && remaining < total && (
              <button type="button" className="btn ghost small" onClick={() => void copyRemaining()} aria-label="Скопировать остаток списка">
                <Icon name="copy" size={16} /> Остаток
              </button>
            )}
            <button type="button" className="btn ghost small" onClick={() => void doExport('share')} disabled={exporting !== null}>
              <Icon name="share" size={16} /> Поделиться
            </button>
            <button type="button" className="btn ghost small" onClick={() => void doExport('pdf')} disabled={exporting !== null}>
              {exporting === 'pdf' ? <span className="spinner" /> : <Icon name="download" size={16} />} PDF
            </button>
            <button type="button" className="btn ghost small" onClick={() => void doExport('xlsx')} disabled={exporting !== null}>
              {exporting === 'xlsx' ? <span className="spinner" /> : <Icon name="download" size={16} />} XLSX
            </button>
          </>
        }
      />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: список можно смотреть и выгружать, а отметки покупок и свои строки доступны редактору и владельцу.
        </Banner>
      )}
      <div className="progress" role="progressbar" aria-label="Куплено" aria-valuemin={0} aria-valuemax={total} aria-valuenow={total - remaining} aria-valuetext={`Куплено ${total - remaining} из ${total}`}>
        <span style={{ width: `${total ? ((total - remaining) / total) * 100 : 100}%` }} />
      </div>
      {/* Without any price there is nothing to total: one card explains how to get prices instead of
          a «—» total next to an empty budget card. */}
      {!anyPrice ? (
        <section className="card prices-empty">
          <span className="prices-empty-icon" aria-hidden="true">
            <Icon name="store" size={22} />
          </span>
          <div className="stack grow" style={{ ['--gap' as string]: '6px' }}>
            <h2 className="h3">Сколько это стоит?</h2>
            <p className="muted small">
              {household?.city
                ? `Для города ${household.city.name} пока нет опубликованных цен.`
                : 'Укажите город в настройках — подставятся средние цены Росстата и цены доступных сетей.'}
            </p>
            {budget.status !== 'none' && <p className="small">Бюджет {rub(budget.limit_kop)} проверим, когда будут цены.</p>}
            {canWrite && (
              <div className="row wrap" style={{ marginTop: 6 }}>
                <button type="button" className="btn primary small" onClick={() => setPlaceOpen(true)}>
                  <Icon name="location" size={16} /> {household?.city ? 'Сменить город' : 'Выбрать город'}
                </button>
                <button type="button" className="btn ghost small" onClick={() => setPriceProductId(firstMissingProductId)}>
                  Ввести цену
                </button>
                <Link to="/settings/shopping#prices" className="btn ghost small">
                  Ввести свои цены
                </Link>
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="bento">
          <div className="card span-3">
            <div className="muted small">На кассе (упаковки)</div>
            <div style={{ fontSize: 28, fontWeight: 750, letterSpacing: '-.03em' }}>{rub(view.totals.purchase_kop)}</div>
            <div className="muted small">Стоимость использованного: {rub(view.totals.usage_kop)}</div>
            {!view.totals.complete && (
              <div className="badge yellow" style={{ marginTop: 8 }}>
                {`Итог неполный: нет цены у ${view.totals.missing_prices.length} ${plural(view.totals.missing_prices.length, 'позиции', 'позиций', 'позиций')}`}
              </div>
            )}
            {view.totals.estimated && <div className="badge blue" style={{ marginTop: 8, marginLeft: 4 }}>часть цен — средние Росстата (оценка)</div>}
          </div>
          <div className="card span-3">
            <div className="muted small">Бюджет</div>
            {budget.status === 'none' ? (
              <>
                <div style={{ fontWeight: 700, marginTop: 4 }}>Не задан</div>
                {canWrite && (
                  <Link to="/settings/shopping#budget" className="small">
                    Задать лимит
                  </Link>
                )}
              </>
            ) : (
              <>
                <div style={{ fontWeight: 750, fontSize: 20, marginTop: 4 }}>
                  {budget.status === 'ok' ? 'Укладывается' : budget.status === 'exceeded' ? 'Превышен' : 'Не подтверждён'}
                  {budget.status === 'ok' && budget.estimated ? ' (по оценке)' : ''}
                </div>
                <div className="muted small">
                  Лимит {rub(budget.limit_kop)}
                  {/* A margin is only known when every price is: with missing prices it would mislead. */}
                  {budget.status === 'ok' && budget.diff_kop !== null ? ` · запас ${rub(budget.diff_kop)}` : ''}
                  {budget.status === 'exceeded' && budget.diff_kop !== null ? ` · больше на ${rub(Math.abs(budget.diff_kop))}` : ''}
                  {budget.status === 'unconfirmed' && budget.diff_kop !== null && budget.diff_kop >= 0 ? ` · по известным ценам ${rub(view.totals.purchase_kop)}` : ''}
                </div>
                {canWrite && budget.status === 'unconfirmed' && (
                  <div className="small" style={{ marginTop: 4 }}>
                    Известны не все цены —{' '}
                    <button type="button" className="link-btn small" onClick={() => setPriceProductId(firstMissingProductId)}>
                      добавить цену
                    </button>
                  </div>
                )}
                {budget.status === 'exceeded' && !view.totals.complete && <div className="small" style={{ marginTop: 4 }}>Лимит превышен уже по известным ценам; с остальными сумма будет больше.</div>}
              </>
            )}
          </div>
        </div>
      )}
      {changed > 0 && (
        <Banner icon="info">
          После изменений меню или остатков обновились количества у {changed} {plural(changed, 'позиции', 'позиций', 'позиций')} — они отмечены.{' '}
          {canWrite && (
            <button type="button" className="btn small ghost" onClick={acknowledgeChanges}>
              Понятно
            </button>
          )}
        </Banner>
      )}
      {view.expired_skipped.length > 0 && (
        <Banner tone="warn" icon="warn">
          Некоторые продукты из остатков просрочены к дню готовки и не учтены: {view.expired_skipped.map((e) => view.lines.find((l) => l.product_id === e.product_id)?.name ?? e.product_id).join(', ')}.
        </Banner>
      )}
      {canWrite && (
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              addManual();
            }}
          >
            <input className="input grow" placeholder="Добавить своё: салфетки, хлеб…" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="Добавить свою строку" />
            <button className="btn primary" type="submit" disabled={!newItem.trim()} aria-label="Добавить">
              <Icon name="plus" size={18} />
            </button>
          </form>
          <details className="shop-presets">
            <summary className="shop-presets-summary small muted">Быстро добавить частое</summary>
            <div className="chips" role="group" aria-label="Быстрые покупки" style={{ marginTop: 8 }}>
              {QUICK_SHOPPING_PRESETS.map((preset) => {
                const alreadyAdded = hasManualItemName(manualNames, preset);
                return (
                  <button
                    type="button"
                    key={preset}
                    className="chip small"
                    disabled={alreadyAdded}
                    aria-label={alreadyAdded ? `${preset} — уже в списке` : `Быстро добавить: ${preset}`}
                    onClick={() => addManualName(preset)}
                  >
                    {alreadyAdded ? `✓ ${preset}` : `+ ${preset}`}
                  </button>
                );
              })}
            </div>
          </details>
        </div>
      )}
      {allItemsCount > 0 && (
        <search>
          <div className="search">
            <Icon name="search" size={18} />
            <input
              type="search"
              className="input"
              placeholder="Найти продукт в списке…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Поиск по списку покупок"
            />
            {query && (
              <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        </search>
      )}
      <div className="row between wrap">
        <div className="row wrap">
          <label className="switch" style={{ minHeight: 36 }}>
            <input type="checkbox" role="switch" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
            <span className="small">Скрыть купленное</span>
          </label>
          {anyPrice && missingPricesCount > 0 && (
            <button
              type="button"
              className="chip small"
              aria-pressed={effectiveOnlyNoPrice}
              onClick={() => {
                setOnlyNoPrice((v) => !v);
                setOnlyManual(false);
              }}
            >
              Без цены ({missingPricesCount})
            </button>
          )}
          {view.manual_lines.length > 0 && (
            <button
              type="button"
              className="chip small"
              aria-pressed={effectiveOnlyManual}
              onClick={() => {
                setOnlyManual((v) => !v);
                setOnlyNoPrice(false);
              }}
            >
              Свои ({view.manual_lines.length})
            </button>
          )}
          {buckets.length > 1 && !q && !effectiveOnlyNoPrice && !effectiveOnlyManual && (
            <button type="button" className="btn ghost small" aria-expanded={allExpanded} onClick={toggleAllDepts}>
              {allExpanded ? 'Свернуть отделы' : 'Развернуть отделы'}
            </button>
          )}
        </div>
        {canWrite && (purchasedIds.length > 0 || purchasedManualCount > 0) && (
          <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
            {purchasedIds.length > 0 && (
              <button type="button" className="btn small" onClick={() => void transfer(purchasedIds)} title="Купленные упаковки целиком добавятся в «Остатки»">
                <Icon name="box" size={16} /> Купленное — в остатки ({purchasedIds.length})
              </button>
            )}
            {purchasedManualCount > 0 && (
              <button type="button" className="btn ghost small" onClick={clearPurchasedManual}>
                <Icon name="trash" size={16} /> Убрать купленные свои ({purchasedManualCount})
              </button>
            )}
          </div>
        )}
      </div>
      {buckets.length === 0 && (q || hideDone || effectiveOnlyNoPrice || effectiveOnlyManual) ? (
        <div className="card soft stack" style={{ alignItems: 'flex-start' }}>
          <p className="small muted" style={{ margin: 0 }}>
            {q
              ? `По запросу «${query.trim()}» ничего не найдено.`
              : effectiveOnlyNoPrice
                ? 'Скрытых позиций без цены нет.'
                : effectiveOnlyManual
                  ? 'Все свои строки уже куплены или есть дома.'
                  : 'Все нужные позиции уже куплены или есть дома.'}
          </p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setQuery('');
              setHideDone(false);
              setOnlyNoPrice(false);
              setOnlyManual(false);
            }}
          >
            Показать весь список
          </button>
        </div>
      ) : (
        /* Departments flow into two columns on wide screens instead of one long narrow list. */
        <div className="shop-columns">
          {buckets.map((b) => {
            const allDone = b.doneCount === b.totalCount;
            const isOpen = Boolean(q) || effectiveOnlyNoPrice || effectiveOnlyManual || !collapsed.has(b.dept);
            return (
              <section key={b.dept} aria-label={b.dept}>
                <details
                  className="shop-dept-box"
                  open={isOpen}
                  onToggle={(e) => {
                    if (q || effectiveOnlyNoPrice || effectiveOnlyManual) return;
                    const nowOpen = e.currentTarget.open;
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (nowOpen) next.delete(b.dept);
                      else next.add(b.dept);
                      return next;
                    });
                  }}
                >
                  <summary className="shop-dept shop-dept-summary">
                    <Icon name="down" size={16} className="shop-chevron" />
                    <span>{b.dept}</span>
                    <span className={`shop-count ${allDone ? 'done' : ''}`}>
                      {allDone ? `✓ ${b.totalCount}` : `${b.doneCount}/${b.totalCount}`}
                    </span>
                  </summary>
                  <div className="shop-group">
                    {b.auto.map((l) => {
                      const done = l.purchased || l.at_home || l.to_buy === 0;
                      return (
                        <div key={l.id} className={`shop-line ${done ? 'done' : ''}`}>
                          <input className="check" type="checkbox" checked={l.purchased || l.to_buy === 0} disabled={l.to_buy === 0 || !canWrite} onChange={() => toggle(l.id, 'purchased')} aria-label={`Куплено: ${l.name}`} />
                          <button type="button" onClick={() => setDetail(l)} style={{ textAlign: 'left', border: 0, background: 'none', padding: 0, cursor: 'pointer', minWidth: 0 }}>
                            <div className="shop-name" style={{ fontWeight: 650 }}>
                              {l.name} {l.changed && <span className="badge yellow">изменилось</span>}
                            </div>
                            <div className="muted small">
                              {l.to_buy === 0 ? 'всё есть дома' : qty(buyAmount(l.to_buy, l.unit), l.unit)}
                              {l.from_pantry > 0 && l.to_buy > 0 ? ` · дома ${qty(l.from_pantry, l.unit)}` : ''}
                              {packageText(l.package)}
                              {piecesText(l, record?.menu.snapshot.products[l.product_id])}
                              {l.at_home ? ' · есть дома' : ''}
                            </div>
                          </button>
                          <span className="num small" style={{ textAlign: 'right', fontWeight: 650 }}>
                            {l.purchase_cost_kop !== null ? (
                              rub(l.purchase_cost_kop)
                            ) : l.to_buy > 0 && !l.at_home && anyPrice ? (
                              canWrite ? (
                                <button type="button" className="link-btn faint small" onClick={() => setPriceProductId(l.product_id)}>
                                  нет цены
                                </button>
                              ) : (
                                <span className="faint">нет цены</span>
                              )
                            ) : (
                              ''
                            )}
                          </span>
                        </div>
                      );
                    })}
                    {b.manual.map((l) => {
                      const done = l.purchased || l.at_home;
                      return (
                        <div key={l.id} className={`shop-line ${done ? 'done' : ''}`}>
                          <input className="check" type="checkbox" checked={l.purchased} disabled={!canWrite} onChange={() => toggle(l.id, 'purchased')} aria-label={`Куплено: ${l.name}`} />
                          {canWrite ? (
                            <button
                              type="button"
                              onClick={() => setEditing(l)}
                              style={{ textAlign: 'left', border: 0, background: 'none', padding: 0, cursor: 'pointer', minWidth: 0 }}
                              aria-label={`Изменить: ${l.name}`}
                            >
                              <div className="shop-name" style={{ fontWeight: 650 }}>
                                {l.name} <span className="badge">своё</span>
                              </div>
                              <div className="muted small">
                                {l.qty !== null ? `${num(l.qty, 2)} ${l.unit ?? ''}`.trim() : 'количество не указано'}
                                {l.at_home ? ' · есть дома' : ''}
                              </div>
                            </button>
                          ) : (
                            <div style={{ minWidth: 0 }}>
                              <div className="shop-name" style={{ fontWeight: 650 }}>
                                {l.name} <span className="badge">своё</span>
                              </div>
                              <div className="muted small">
                                {l.qty !== null ? `${num(l.qty, 2)} ${l.unit ?? ''}`.trim() : 'количество не указано'}
                                {l.at_home ? ' · есть дома' : ''}
                              </div>
                            </div>
                          )}
                          <span className="num small" style={{ textAlign: 'right', fontWeight: 650 }}>
                            {l.price_kop !== null ? rub(l.price_kop) : !l.at_home && anyPrice ? <span className="faint">нет цены</span> : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </details>
              </section>
            );
          })}
        </div>
      )}
      {canWrite && placeOpen && (
        <Sheet open onClose={() => setPlaceOpen(false)} title="Город и магазин">
          <CityChooser
            cityId={household?.city?.id ?? null}
            chainId={household?.store_chain_id ?? null}
            onCity={async (c) => {
              try {
                await gateway.updateHousehold({ city_id: c.id });
                await refreshHousehold();
                await load();
                toast(`Город: ${c.name}`, { tone: 'success' });
              } catch (e) {
                reportError(e);
              }
            }}
            onChain={async (ch) => {
              try {
                await gateway.updateHousehold({ store_chain_id: ch?.id ?? null });
                await refreshHousehold();
                await load();
                setPlaceOpen(false);
              } catch (e) {
                reportError(e);
              }
            }}
            onClear={async () => {
              try {
                await gateway.updateHousehold({ city_id: null, store_chain_id: null });
                await refreshHousehold();
                await load();
                setPlaceOpen(false);
                toast('Город сброшен', { tone: 'success' });
              } catch (e) {
                reportError(e);
              }
            }}
          />
        </Sheet>
      )}
      {canWrite && editing && (
        <ManualLineSheet
          line={editing}
          departments={shoppingDepartments(catalog, [editing.department])}
          onClose={() => setEditing(null)}
          onSave={saveManual}
          onToggleAtHome={() => {
            toggle(editing.id, 'at_home');
            setEditing(null);
          }}
          onRemove={() => {
            setEditing(null);
            removeManual(editing.id);
          }}
        />
      )}
      {canWrite && priceProductId !== undefined && (
        <PriceSheet
          productId={priceProductId}
          onClose={() => setPriceProductId(undefined)}
          onSaved={(shared) => {
            setPriceProductId(undefined);
            void load();
            toast(shared ? 'Цена сохранена и анонимно передана в общую статистику' : 'Цена сохранена', { tone: 'success' });
          }}
        />
      )}
      <p className="muted tiny">
        «Корзина покупок» — это список внутри Foodo: заказ и доставку мы не оформляем. Выбор магазина не загружает его реальные цены — источник каждой цены указан в строке.
      </p>
      {detail && (
        <Sheet open onClose={() => setDetail(null)} title={detail.name}>
          <div className="stack">
            <table className="table">
              <tbody>
                <tr>
                  <td>Нужно по меню</td>
                  <td className="num">{qty(detail.needed, detail.unit)}</td>
                </tr>
                <tr>
                  <td>Есть дома (учтено)</td>
                  <td className="num">{qty(detail.from_pantry, detail.unit)}</td>
                </tr>
                <tr>
                  <td>Купить</td>
                  <td className="num">
                    <strong>{qty(detail.to_buy, detail.unit)}</strong>
                  </td>
                </tr>
                {detail.package && (
                  <tr>
                    <td>Упаковки</td>
                    <td className="num">
                      {detail.package.count} × {qty(detail.package.size, detail.package.unit)}
                    </td>
                  </tr>
                )}
                <tr>
                  <td>Цена</td>
                  <td>
                    {detail.price_kop !== null
                      ? `${rub(detail.price_kop)}${detail.price_per ? ` за ${qty(detail.price_per.size, detail.price_per.unit)}` : ''} · ${KIND_NAMES[detail.price_kind ?? 'manual'] ?? detail.price_kind}, ${detail.price_date ? new Date(detail.price_date).toLocaleDateString('ru-RU') : ''}`
                      : 'неизвестна'}
                  </td>
                </tr>
              </tbody>
            </table>
            {detail.package_note && <p className="muted small">{detail.package_note}</p>}
            <div>
              <span className="label">Для каких блюд</span>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {detail.sources.map((s, i) => (
                  <li key={i} className="small">
                    <Link to={`/recipes/${s.recipe_id}`} onClick={() => setDetail(null)}>
                      {s.recipe_name}
                    </Link>
                    , {dayMonth(s.cook_date)} — {qty(s.qty, detail.unit)}
                  </li>
                ))}
              </ul>
            </div>
            {(canWrite || detail.from_pantry > 0) && (
              <div className="row wrap">
                {canWrite && (
                  <>
                    <button type="button" className="btn" onClick={() => { toggle(detail.id, 'at_home'); setDetail(null); }}>
                      <Icon name="home" size={18} /> {detail.at_home ? 'Нет дома' : 'Есть дома'}
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        const pid = detail.product_id;
                        setDetail(null);
                        setPriceProductId(pid);
                      }}
                    >
                      <Icon name="store" size={18} /> {detail.price_kop !== null ? 'Обновить цену' : 'Указать цену'}
                    </button>
                  </>
                )}
                {detail.from_pantry > 0 && (
                  <Link className="btn ghost" to="/pantry" onClick={() => setDetail(null)}>
                    <Icon name="box" size={18} /> Остатки дома
                  </Link>
                )}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** A hand-added line: name, optional amount, store department and total line price. */
function ManualLineSheet({
  line,
  departments,
  onClose,
  onSave,
  onToggleAtHome,
  onRemove,
}: {
  line: ManualViewLine;
  departments: string[];
  onClose: () => void;
  onSave: (l: ManualLine) => void;
  onToggleAtHome: () => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(line.name);
  const [department, setDepartment] = useState(line.department || 'Другое');
  const [amount, setAmount] = useState<number | null>(line.qty);
  const [unit, setUnit] = useState(line.unit ?? 'шт.');
  const [price, setPrice] = useState<number | null>(line.price_kop === null ? null : line.price_kop / 100);
  const amountBad = amount !== null && !(Number.isFinite(amount) && amount > 0 && amount <= 100000);
  const priceBad = price !== null && !(Number.isFinite(price) && price >= 0 && price <= 1000000);
  const invalid = !name.trim() || amountBad || priceBad;
  const qtyPresets = unit === 'г' || unit === 'мл' ? [100, 250, 500, 1000] : [1, 2, 3, 5];
  const save = () => {
    if (invalid) return;
    onSave({
      id: line.id,
      name: name.trim().slice(0, 120),
      department: department.trim().slice(0, 60) || 'Другое',
      qty: amount,
      unit: amount === null ? null : unit,
      price_kop: price === null ? null : Math.round(price * 100),
    });
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Своя строка"
      footer={
        <>
          <button type="button" className="btn primary" disabled={invalid} onClick={save}>
            Сохранить
          </button>
          <button type="button" className="btn ghost" onClick={onToggleAtHome}>
            <Icon name="home" size={18} /> {line.at_home ? 'Нет дома' : 'Есть дома'}
          </button>
          <button type="button" className="btn danger ghost" onClick={onRemove}>
            Удалить строку
          </button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Название">
          <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Отдел">
          <select className="input" value={department} onChange={(e) => setDepartment(e.target.value)}>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </Field>
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="Количество (необязательно)" error={amountBad ? 'Число больше нуля.' : undefined}>
            <NumberInput decimal value={amount} onChange={setAmount} invalid={amountBad} style={{ width: 140 }} />
          </Field>
          <Field label="Единица">
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value)} style={{ width: 110 }}>
              {MANUAL_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="chips" role="group" aria-label="Быстрый выбор количества">
          {qtyPresets.map((preset) => (
            <button key={preset} type="button" className="chip small" aria-pressed={amount === preset} onClick={() => setAmount(preset)}>
              {preset} {unit}
            </button>
          ))}
          {amount !== null && (
            <button type="button" className="chip small" onClick={() => setAmount(null)}>
              Сбросить
            </button>
          )}
        </div>
        <Field label="Цена за всю строку, ₽ (необязательно)" hint="Без цены итог и бюджет остаются неполными." error={priceBad ? 'Сумма в рублях, 0 или больше.' : undefined}>
          <NumberInput decimal value={price} onChange={setPrice} invalid={priceBad} style={{ width: 160 }} />
        </Field>
      </form>
    </Sheet>
  );
}