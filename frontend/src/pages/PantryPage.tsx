import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { availableDisplayUnits, cleanQty, toBase, UNIT_NAMES } from '../engine';
import type { Product, RecipeUnit } from '../engine';
import { useApp, useLoad } from '../state/app';
import type { PantryRecord } from '../data/types';
import { Icon } from '../ui/icons';
import { Banner, Empty, ErrorBox, Field, Loading, NumberInput, PageHead, Sheet } from '../ui/kit';
import { ProductPicker } from '../ui/ProductPicker';
import { addDaysIso, dayMonth, deviceTimeZone, localDate } from '../lib/dates';
import { num, plural, quantity } from '../lib/format';
import { PANTRY_DATE_PRESETS } from '../lib/menuAnalytics';
import { formatPantryText, normalizeSearch, quickAdjustPantryQty, sortPantryByExpiry } from '../lib/shopping';

const LOCATIONS = ['Холодильник', 'Морозилка', 'Кладовая', 'Куплено'];

export default function PantryPage() {
  const { gateway, catalog, reportError, toast, household, canWrite } = useApp();
  const { data, loading, error, reload, setData } = useLoad(() => gateway.listPantry(), [gateway]);
  const [editing, setEditing] = useState<PantryRecord | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'expiring'>('all');
  const [locFilter, setLocFilter] = useState<string | null>(null);
  const [sortByExpiry, setSortByExpiry] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cleaningExpired, setCleaningExpired] = useState(false);
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const soonDeadline = addDaysIso(today, 2);
  const items = useMemo(() => data ?? [], [data]);

  const remove = async (item: PantryRecord) => {
    try {
      await gateway.deletePantry(item.id);
      setData(items.filter((p) => p.id !== item.id));
      toast(`${catalog.products[item.product_id]?.name ?? 'Продукт'} удалён`, {
        undo: async () => {
          const { id: _id, ...rest } = item;
          await gateway.addPantry(rest);
          reload();
        },
      });
    } catch (e) {
      reportError(e);
    }
  };

  const stepQty = async (item: PantryRecord, delta: 1 | -1) => {
    if (!canWrite || busyId === item.id) return;
    const next = quickAdjustPantryQty(item.qty, item.unit, delta);
    if (next === 0) {
      await remove(item);
      return;
    }
    setBusyId(item.id);
    try {
      const saved = await gateway.updatePantry(item.id, { qty: next });
      setData(items.map((p) => (p.id === item.id ? saved : p)));
    } catch (e) {
      reportError(e);
    } finally {
      setBusyId(null);
    }
  };

  const removeExpired = async (expiredList: PantryRecord[]) => {
    if (!canWrite || expiredList.length === 0 || cleaningExpired) return;
    setCleaningExpired(true);
    try {
      const ids = new Set(expiredList.map((e) => e.id));
      for (const e of expiredList) await gateway.deletePantry(e.id);
      setData(items.filter((p) => !ids.has(p.id)));
      toast(`Удалено просроченных: ${expiredList.length}`, {
        undo: async () => {
          for (const item of expiredList) {
            const { id: _id, ...rest } = item;
            await gateway.addPantry(rest);
          }
          reload();
        },
      });
    } catch (e) {
      reportError(e);
      reload();
    } finally {
      setCleaningExpired(false);
    }
  };

  const expiredItems = useMemo(() => items.filter((p) => p.expires !== null && p.expires < today), [items, today]);
  const expiringOrExpired = useMemo(() => items.filter((p) => p.expires !== null && p.expires <= soonDeadline), [items, soonDeadline]);
  const hasExpiryDates = useMemo(() => items.some((p) => p.expires !== null), [items]);
  const activeSortByExpiry = sortByExpiry && hasExpiryDates;
  const knownLocations = useMemo(() => {
    const out = [...LOCATIONS];
    for (const p of items) {
      if (p.location && !out.includes(p.location)) out.push(p.location);
    }
    return out;
  }, [items]);

  const locationCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of items) {
      const key = p.location || 'Без места';
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    const order = (loc: string) => {
      if (loc === 'Без места') return LOCATIONS.length + 100;
      const idx = LOCATIONS.indexOf(loc);
      return idx >= 0 ? idx : LOCATIONS.length;
    };
    return [...map.entries()].sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b, 'ru'));
  }, [items]);

  const activeLocFilter = locFilter && locationCounts.some(([loc]) => loc === locFilter) ? locFilter : null;

  const q = normalizeSearch(query);
  const shown = useMemo(() => {
    return items.filter((p) => {
      if (filter === 'expiring' && !(p.expires !== null && p.expires <= soonDeadline)) return false;
      if (activeLocFilter && (p.location || 'Без места') !== activeLocFilter) return false;
      if (q) {
        const name = catalog.products[p.product_id]?.name ?? p.product_id;
        if (!normalizeSearch(name).includes(q)) return false;
      }
      return true;
    });
  }, [items, filter, activeLocFilter, soonDeadline, q, catalog.products]);

  const groups = useMemo(() => {
    if (activeSortByExpiry) {
      return shown.length > 0 ? [['По сроку годности', sortPantryByExpiry(shown, catalog)] as const] : [];
    }
    const map = new Map<string, PantryRecord[]>();
    for (const p of shown) {
      const key = p.location || 'Без места';
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    const order = (loc: string) => {
      if (loc === 'Без места') return LOCATIONS.length + 100;
      const idx = LOCATIONS.indexOf(loc);
      return idx >= 0 ? idx : LOCATIONS.length;
    };
    return [...map.entries()].sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b, 'ru'));
  }, [shown, activeSortByExpiry, catalog]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;

  return (
    <div className="stack medium" style={{ ['--gap' as string]: '14px' }}>
      <PageHead
        eyebrow="Остатки"
        title="Что есть дома"
        subtitle={
          items.length > 0
            ? `Позиций: ${items.length}${expiringOrExpired.length > 0 ? ` · требуют внимания: ${expiringOrExpired.length}` : ''}. Учитываются в списке покупок по датам готовки.`
            : 'Учитываются в списке покупок по датам готовки, если срок годности не истёк.'
        }
        actions={
          items.length > 0 || canWrite ? (
            <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
              {items.length > 0 && (
                <>
                  <Link className="btn ghost" to="/recipes?pantry=1&sort=pantry">
                    <Icon name="book" size={18} /> Рецепты из остатков
                  </Link>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={async () => {
                      const text = formatPantryText(items, catalog);
                      try {
                        await navigator.clipboard.writeText(text);
                        toast('Список остатков скопирован', { tone: 'success' });
                      } catch {
                        toast('Не удалось скопировать список', { tone: 'error' });
                      }
                    }}
                  >
                    <Icon name="copy" size={18} /> Скопировать
                  </button>
                </>
              )}
              {canWrite && (
                <button type="button" className="btn primary" onClick={() => setEditing('new')}>
                  <Icon name="plus" size={18} /> Добавить
                </button>
              )}
            </div>
          ) : undefined
        }
      />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: добавлять и менять остатки могут редактор и владелец семьи.
        </Banner>
      )}
      {expiredItems.length > 0 && (
        <Banner tone="warn" icon="warn">
          Просрочено: {expiredItems.length} {plural(expiredItems.length, 'позиция', 'позиции', 'позиций')}.{' '}
          {canWrite && (
            <button type="button" className="btn small" disabled={cleaningExpired} onClick={() => void removeExpired(expiredItems)}>
              Убрать просроченное
            </button>
          )}
        </Banner>
      )}
      {items.length > 0 && (
        <div className="stack" style={{ ['--gap' as string]: '10px' }}>
          <search>
            <div className="search">
              <Icon name="search" size={18} />
              <input
                type="search"
                className="input"
                placeholder="Найти в остатках…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Поиск по остаткам"
              />
              {query && (
                <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск">
                  <Icon name="close" size={16} />
                </button>
              )}
            </div>
          </search>
          <div className="chips" role="group" aria-label="Фильтр остатков">
            <button type="button" className="chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              Все ({items.length})
            </button>
            <button type="button" className="chip" aria-pressed={filter === 'expiring'} onClick={() => setFilter('expiring')}>
              Истекает и просрочено ({expiringOrExpired.length})
            </button>
            {hasExpiryDates && (
              <button type="button" className="chip" aria-pressed={activeSortByExpiry} onClick={() => setSortByExpiry((v) => !v)}>
                Сначала по сроку
              </button>
            )}
          </div>
          {locationCounts.length > 1 && (
            <div className="chips" role="group" aria-label="Место хранения">
              <button type="button" className="chip small" aria-pressed={activeLocFilter === null} onClick={() => setLocFilter(null)}>
                Все места
              </button>
              {locationCounts.map(([loc, count]) => (
                <button
                  type="button"
                  key={loc}
                  className="chip small"
                  aria-pressed={activeLocFilter === loc}
                  onClick={() => setLocFilter(activeLocFilter === loc ? null : loc)}
                >
                  {loc} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {items.length === 0 ? (
        <Empty
          icon="box"
          title="Пока пусто"
          action={canWrite ? <button type="button" className="btn primary" onClick={() => setEditing('new')}>Добавить продукт</button> : undefined}
        >
          {canWrite ? 'Добавьте то, что лежит в холодильнике и кладовой, — Foodo вычтет это из покупок.' : 'Записей об остатках пока нет.'}
        </Empty>
      ) : groups.length === 0 ? (
        <div className="card soft stack" style={{ alignItems: 'flex-start' }}>
          <p className="small muted" style={{ margin: 0 }}>
            {q ? `По запросу «${query.trim()}» ничего не найдено.` : 'По выбранным фильтрам продуктов нет.'}
          </p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setQuery('');
              setFilter('all');
              setLocFilter(null);
              setSortByExpiry(false);
            }}
          >
            Показать все остатки
          </button>
        </div>
      ) : (
        groups.map(([loc, list]) => (
          <section key={loc}>
            <h2 className="shop-dept">
              {loc} <span className="shop-count">{list.length}</span>
            </h2>
            <div className="shop-group">
              {list.map((p) => {
                const product = catalog.products[p.product_id];
                const name = product?.name ?? p.product_id;
                const expired = p.expires !== null && p.expires < today;
                const soon = !expired && p.expires !== null && p.expires <= soonDeadline;
                const details = (
                  <>
                    <div style={{ fontWeight: 650 }}>{name}</div>
                    <div className="small muted">
                      {quantity(p.qty, p.unit)}
                      {activeSortByExpiry && p.location ? ` · ${p.location}` : ''}
                      {p.expires && ` · до ${dayMonth(p.expires)}`}
                      {expired && <span className="badge orange" style={{ marginLeft: 6 }}>просрочено</span>}
                      {soon && <span className="badge yellow" style={{ marginLeft: 6 }}>скоро истекает</span>}
                    </div>
                  </>
                );
                return (
                  <div key={p.id} className="shop-line pantry-line">
                    <span className="ficon" style={{ width: 36, height: 36, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'var(--surface-2)' }}>
                      <Icon name="box" size={18} />
                    </span>
                    {canWrite ? (
                      <button type="button" onClick={() => setEditing(p)} style={{ textAlign: 'left', border: 0, background: 'none', padding: 0, cursor: 'pointer', minWidth: 0 }}>
                        {details}
                      </button>
                    ) : (
                      <div style={{ minWidth: 0 }}>{details}</div>
                    )}
                    {canWrite && (
                      <div className="pantry-actions">
                        <button
                          type="button"
                          className="icon-btn small"
                          disabled={busyId === p.id}
                          onClick={() => void stepQty(p, -1)}
                          aria-label={`Уменьшить количество: ${name}`}
                          title="Уменьшить количество"
                        >
                          <Icon name="minus" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn small"
                          disabled={busyId === p.id}
                          onClick={() => void stepQty(p, 1)}
                          aria-label={`Увеличить количество: ${name}`}
                          title="Увеличить количество"
                        >
                          <Icon name="plus" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn small"
                          disabled={busyId === p.id}
                          onClick={() => void remove(p)}
                          aria-label={`Удалить: ${name}`}
                          title="Удалить"
                        >
                          <Icon name="trash" size={18} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
      {canWrite && editing && (
        <PantrySheet
          item={editing === 'new' ? null : editing}
          locations={knownLocations}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function PantrySheet({ item, locations, today, onClose, onSaved }: { item: PantryRecord | null; locations: string[]; today: string; onClose: () => void; onSaved: () => void }) {
  const { gateway, catalog, reportError, toast } = useApp();
  const [productId, setProductId] = useState<string | null>(item?.product_id ?? null);
  const product: Product | undefined = productId ? catalog.products[productId] : undefined;
  const [amount, setAmount] = useState<number | null>(item ? item.qty : null);
  const [unit, setUnit] = useState<RecipeUnit>(item?.unit ?? 'g');
  const [location, setLocation] = useState(item?.location ?? 'Холодильник');
  const [expires, setExpires] = useState(item?.expires ?? '');
  // Kilograms, litres and pieces are accepted where the product allows them; the pantry stores the
  // product's base unit (spoons are not offered: nobody keeps «3 ложки» of a product at home).
  const units = product ? availableDisplayUnits(product).filter((u) => !['tbsp', 'tsp', 'pinch'].includes(u)) : [];
  const chosen = units.includes(unit) ? unit : (product?.base_unit ?? 'g');
  const qtyPresets = chosen === 'pcs' ? [1, 2, 4, 6, 10] : chosen === 'kg' || chosen === 'l' ? [0.5, 1, 2] : [100, 250, 500, 1000];
  const baseQty = product && amount !== null && Number.isFinite(amount) && amount > 0 ? toBase(product, amount, chosen) : null;
  const amountBad = amount !== null && (baseQty === null || baseQty > 1_000_000);
  const valid = product && baseQty !== null && !amountBad;
  const trimmedLocation = location.trim().slice(0, 60);
  const save = async () => {
    if (!product || baseQty === null) return;
    try {
      const body = { product_id: product.id, qty: cleanQty(baseQty), unit: product.base_unit, location: trimmedLocation || 'Холодильник', expires: expires || null };
      if (item) await gateway.updatePantry(item.id, body);
      else await gateway.addPantry(body);
      toast('Сохранено', { tone: 'success' });
      onSaved();
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={item ? 'Изменить остаток' : 'Добавить продукт'}
      footer={
        <>
          <button type="button" className="btn primary" disabled={!valid} onClick={() => void save()}>
            Сохранить
          </button>
          {product && (
            <Link className="btn ghost" to={`/recipes?q=${encodeURIComponent(product.name)}`} onClick={onClose}>
              Рецепты с продуктом
            </Link>
          )}
        </>
      }
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid) void save(); }}>
        {!item && (
          <ProductPicker
            value={productId}
            onChange={(p) => {
              setProductId(p.id);
              setUnit(p.base_unit);
            }}
          />
        )}
        {product && (
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <div className="row wrap" style={{ alignItems: 'flex-end' }}>
              <Field label="Количество" hint="Как покупали: с кожурой и упаковкой" error={amountBad ? 'Число больше нуля.' : undefined}>
                <NumberInput decimal value={amount} onChange={setAmount} invalid={amountBad} style={{ width: 140 }} />
              </Field>
              <Field label="Единица">
                <select className="input" value={chosen} onChange={(e) => setUnit(e.target.value as RecipeUnit)} style={{ width: 100 }}>
                  {units.map((u) => (
                    <option key={u} value={u}>
                      {UNIT_NAMES[u]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="chips" role="group" aria-label="Быстрый выбор количества">
              {qtyPresets.map((val) => (
                <button
                  type="button"
                  key={val}
                  className="chip small"
                  aria-pressed={amount === val}
                  onClick={() => setAmount(val)}
                >
                  {num(val, 1)} {UNIT_NAMES[chosen]}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Где хранится</span>
          <div className="chips" role="group" aria-label="Где хранится">
            {locations.map((l) => (
              <button type="button" key={l} className="chip" aria-pressed={trimmedLocation === l} onClick={() => setLocation(l)}>
                {l}
              </button>
            ))}
          </div>
          <input
            className="input"
            maxLength={60}
            aria-label="Своё место хранения"
            placeholder="Или введите своё: Балкон, Погреб…"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <Field label="Годен до (необязательно)">
            <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
          <div className="chips" role="group" aria-label="Быстрый выбор срока годности">
            {PANTRY_DATE_PRESETS.map((p) => {
              const targetDate = addDaysIso(today, p.days);
              return (
                <button
                  type="button"
                  key={p.days}
                  className="chip small"
                  aria-pressed={expires === targetDate}
                  onClick={() => setExpires(targetDate)}
                >
                  {p.label}
                </button>
              );
            })}
            {expires && (
              <button type="button" className="chip small" onClick={() => setExpires('')}>
                Без срока
              </button>
            )}
          </div>
        </div>
      </form>
    </Sheet>
  );
}
