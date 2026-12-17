import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { effectiveRestrictions, productClosure, recipeSpice } from '../engine';
import type { Recipe } from '../engine';
import type { MenuRecord } from '../data/types';
import { useApp, useLoad } from '../state/app';
import { useFullCatalog } from '../state/catalog';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import { Chip, Empty, PageHead, RecipeCover, Sheet, Switch } from '../ui/kit';
import { deviceTimeZone, humanDate, localDate } from '../lib/dates';
import { kcal, minutes } from '../lib/format';
import { recipePantryCoverage } from '../lib/recipePantry';
import type { RecipePantryCoverage } from '../lib/recipePantry';
import { CATEGORY_NAMES, matchesSearch, QUICK_EXCLUSIONS, searchTokens, SKILL_NAMES, SLOT_NAMES, summarize } from '../lib/recipes';

const PAGE = 24;
type SortMode = 'name' | 'time' | 'kcal' | 'pantry';

export function RecipeCard({
  recipe,
  onAddToMenu,
  pantryCoverage,
}: {
  recipe: Recipe;
  onAddToMenu?: (recipe: Recipe) => void;
  pantryCoverage?: RecipePantryCoverage;
}) {
  const { catalog, favorites, toggleFavorite, canWrite } = useApp();
  const s = summarize(catalog, recipe);
  const fav = favorites.has(recipe.id);
  const badgeText =
    pantryCoverage && pantryCoverage.partialOrMatched > 0
      ? pantryCoverage.ready
        ? 'Всё есть дома'
        : pantryCoverage.matched > 0
          ? `Дома: ${pantryCoverage.matched}/${pantryCoverage.total}`
          : 'Есть часть дома'
      : null;

  return (
    <article className="card recipe-card card-link" style={{ position: 'relative' }}>
      <Link to={`/recipes/${recipe.id}`} style={{ color: 'inherit', textDecoration: 'none', display: 'contents' }}>
        <div className="cover">
          <RecipeCover recipe={recipe} />
          <span className="recipe-cover-tag">
            {recipe.visibility === 'private' ? 'Мой рецепт' : (CATEGORY_NAMES[recipe.category] ?? recipe.category)}
          </span>
        </div>
        <div className="body">
          <h3>{recipe.name}</h3>
          <div className="meta">
            <span>
              <Icon name="clock" size={15} />
              {minutes(s.totalMin)}
            </span>
            <span>
              <Icon name="flame" size={15} />
              {kcal(s.perServing.kcal.value)}
            </span>
            {s.skillRank !== null && <span>{SKILL_NAMES[s.skillRank]}</span>}
          </div>
          {badgeText && (
            <div style={{ marginTop: 8 }}>
              <span className={`badge ${pantryCoverage?.ready ? 'green' : ''}`}>{badgeText}</span>
            </div>
          )}
        </div>
      </Link>
      {canWrite && onAddToMenu && (
        <div className="recipe-card-foot">
          <button type="button" className="btn small ghost" onClick={() => onAddToMenu(recipe)}>
            <Icon name="plus" size={15} /> В меню
          </button>
        </div>
      )}
      {canWrite && (
        <button
          type="button"
          className={`icon-btn ${fav ? 'active' : ''}`}
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            background: 'color-mix(in oklab, var(--surface) 86%, transparent)',
            backdropFilter: 'blur(8px)',
          }}
          aria-pressed={fav}
          aria-label={fav ? `Убрать из избранного: ${recipe.name}` : `В избранное: ${recipe.name}`}
          onClick={() => void toggleFavorite(recipe.id)}
        >
          <Icon name="heart" fill={fav ? 'currentColor' : 'none'} />
        </button>
      )}
    </article>
  );
}

export default function RecipesPage() {
  const { household, canWrite, favorites, gateway, reportError, toast } = useApp();
  const navigate = useNavigate();
  // Own recipes are listed together with the public ones (marked «Мой рецепт»).
  const { catalog, custom } = useFullCatalog();
  const { record, setRecord } = useCurrentMenu();
  const pantryLoad = useLoad(() => gateway.listPantry(), [gateway]);
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addingRecipe, setAddingRecipe] = useState<Recipe | null>(null);
  const [limit, setLimit] = useState(PAGE);

  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const pantryItems = useMemo(() => pantryLoad.data ?? [], [pantryLoad.data]);
  const hasPantry = pantryItems.length > 0;

  const query = searchParams.get('q') ?? '';
  const deferred = useDeferredValue(query);
  const category = searchParams.get('cat');
  const slotFilter = searchParams.get('slot');
  const fromPantry = searchParams.get('pantry') === '1';
  const timeParam = searchParams.get('time');
  const maxTime = timeParam && Number.isFinite(Number(timeParam)) ? Number(timeParam) : null;
  const familyBans = searchParams.get('bans') !== '0';
  const extraRaw = searchParams.get('ex') ?? '';
  const extra = useMemo(() => new Set(extraRaw ? extraRaw.split(',').filter(Boolean) : []), [extraRaw]);
  const onlyMyKitchen = searchParams.get('kitchen') === '1';
  const onlyFav = searchParams.get('fav') === '1';
  const onlyOwn = searchParams.get('own') === '1';
  const dietType = searchParams.get('diet');
  const cuisine = searchParams.get('cuisine');
  const kidsOnly = searchParams.get('kids') === '1';
  const mildOnly = searchParams.get('mild') === '1';
  const sortRaw = searchParams.get('sort');
  const sort: SortMode = sortRaw === 'time' || sortRaw === 'kcal' || sortRaw === 'pantry' ? sortRaw : 'name';

  const setParams = useCallback(
    (mutate: (p: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutate(next);
          return next;
        },
        { replace: true },
      );
      setLimit(PAGE);
    },
    [setSearchParams],
  );

  const setOrDel = (p: URLSearchParams, key: string, val: string | null) => {
    if (val) p.set(key, val);
    else p.delete(key);
  };

  const familyRestrictions = useMemo(() => {
    const products = new Set<string>();
    const categories = new Set<string>();
    const allergens = new Set<string>();
    for (const m of household?.members ?? []) {
      // Diet types (vegetarian, gluten-free…) count as the member's bans too.
      const r = effectiveRestrictions(catalog, m);
      r.products.forEach((x) => products.add(x));
      r.categories.forEach((x) => categories.add(x));
      r.allergens.forEach((x) => allergens.add(x));
    }
    return { products, categories, allergens };
  }, [household, catalog]);

  const coverageById = useMemo(() => {
    const map = new Map<string, RecipePantryCoverage>();
    if (!hasPantry) return map;
    for (const r of Object.values(catalog.recipes)) {
      map.set(r.id, recipePantryCoverage(r, catalog, pantryItems, today));
    }
    return map;
  }, [hasPantry, catalog, pantryItems, today]);

  const results = useMemo(() => {
    const tokens = searchTokens(deferred);
    const bans = { products: new Set<string>(), categories: new Set<string>(), allergens: new Set<string>() };
    if (familyBans) {
      familyRestrictions.products.forEach((x) => bans.products.add(x));
      familyRestrictions.categories.forEach((x) => bans.categories.add(x));
      familyRestrictions.allergens.forEach((x) => bans.allergens.add(x));
    }
    const diet = dietType ? catalog.reference.diet_types?.find((t) => t.id === dietType) : undefined;
    diet?.products.forEach((x) => bans.products.add(x));
    diet?.categories.forEach((x) => bans.categories.add(x));
    diet?.allergens.forEach((x) => bans.allergens.add(x));
    for (const id of extra) {
      const qx = QUICK_EXCLUSIONS.find((x) => x.id === id);
      qx?.categories?.forEach((c) => bans.categories.add(c));
      qx?.allergens?.forEach((a) => bans.allergens.add(a));
    }
    const equipment = new Set(household?.settings.plan.equipment ?? []);
    const list = Object.values(catalog.recipes).filter((r) => {
      if (onlyFav && !favorites.has(r.id)) return false;
      if (onlyOwn && r.visibility !== 'private') return false;
      if (category && r.category !== category) return false;
      if (slotFilter && !r.meal_types.includes(slotFilter)) return false;
      if (fromPantry && (coverageById.get(r.id)?.partialOrMatched ?? 0) === 0) return false;
      if (cuisine && r.cuisine !== cuisine) return false;
      if (kidsOnly && !r.kid_friendly) return false;
      if (mildOnly && recipeSpice(r) > 0) return false;
      const s = summarize(catalog, r);
      if (maxTime !== null && s.totalMin > maxTime) return false;
      if (onlyMyKitchen && !r.methods.some((m) => m.equipment.every((e) => equipment.has(e)))) return false;
      if (tokens.length > 0 && !matchesSearch(`${r.name} ${r.ingredients.map((i) => catalog.products[i.product]?.name ?? '').join(' ')}`, tokens)) return false;
      if (bans.products.size + bans.categories.size + bans.allergens.size > 0) {
        for (const ing of r.ingredients) {
          const c = productClosure(catalog, ing.product);
          if ([...c.productIds].some((p) => bans.products.has(p)) || [...c.categories].some((x) => bans.categories.has(x)) || [...c.allergens].some((a) => bans.allergens.has(a))) return false;
          if (!c.compositionKnown) return false;
        }
      }
      return true;
    });
    list.sort((a, b) => {
      if (sort === 'time') return summarize(catalog, a).totalMin - summarize(catalog, b).totalMin || a.name.localeCompare(b.name, 'ru');
      if (sort === 'kcal') return summarize(catalog, a).perServing.kcal.value - summarize(catalog, b).perServing.kcal.value;
      if (sort === 'pantry') {
        const ca = coverageById.get(a.id);
        const cb = coverageById.get(b.id);
        const diffRatio = (cb?.ratio ?? 0) - (ca?.ratio ?? 0);
        if (Math.abs(diffRatio) > 1e-6) return diffRatio;
        const diffMatched = (cb?.partialOrMatched ?? 0) - (ca?.partialOrMatched ?? 0);
        if (diffMatched !== 0) return diffMatched;
      }
      return a.name.localeCompare(b.name, 'ru');
    });
    return list;
  }, [catalog, deferred, onlyFav, onlyOwn, favorites, category, slotFilter, fromPantry, coverageById, maxTime, familyBans, familyRestrictions, extra, onlyMyKitchen, sort, household, dietType, cuisine, kidsOnly, mildOnly]);

  const pickRandom = () => {
    if (results.length === 0) return;
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const chosen = results[(arr[0] as number) % results.length]!;
    toast(`Случайный выбор: «${chosen.name}»`);
    navigate(`/recipes/${chosen.id}`);
  };

  const activeFilters = (maxTime !== null ? 1 : 0) + (slotFilter ? 1 : 0) + (fromPantry ? 1 : 0) + extra.size + (onlyMyKitchen ? 1 : 0) + (dietType ? 1 : 0) + (cuisine ? 1 : 0) + (kidsOnly ? 1 : 0) + (mildOnly ? 1 : 0);
  const hasFamilyBans = familyRestrictions.products.size + familyRestrictions.categories.size + familyRestrictions.allergens.size > 0;

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (onlyFav) activeChips.push({ key: 'fav', label: 'Избранное', clear: () => setParams((p) => p.delete('fav')) });
  if (onlyOwn) activeChips.push({ key: 'own', label: 'Мои рецепты', clear: () => setParams((p) => p.delete('own')) });
  if (fromPantry) activeChips.push({ key: 'pantry', label: 'Из остатков дома', clear: () => setParams((p) => p.delete('pantry')) });
  if (slotFilter) activeChips.push({ key: 'slot', label: SLOT_NAMES[slotFilter] ?? slotFilter, clear: () => setParams((p) => p.delete('slot')) });
  if (maxTime !== null) activeChips.push({ key: 'time', label: `До ${maxTime} мин`, clear: () => setParams((p) => p.delete('time')) });
  if (dietType) {
    const label = catalog.reference.diet_types?.find((t) => t.id === dietType)?.name ?? dietType;
    activeChips.push({ key: 'diet', label, clear: () => setParams((p) => p.delete('diet')) });
  }
  if (cuisine) {
    const label = catalog.reference.cuisines?.find((c) => c.id === cuisine)?.name ?? cuisine;
    activeChips.push({ key: 'cuisine', label, clear: () => setParams((p) => p.delete('cuisine')) });
  }
  if (kidsOnly) activeChips.push({ key: 'kids', label: 'Подходит детям', clear: () => setParams((p) => p.delete('kids')) });
  if (mildOnly) activeChips.push({ key: 'mild', label: 'Без остроты', clear: () => setParams((p) => p.delete('mild')) });
  if (onlyMyKitchen) activeChips.push({ key: 'kitchen', label: 'Для моей техники', clear: () => setParams((p) => p.delete('kitchen')) });
  for (const id of extra) {
    const label = QUICK_EXCLUSIONS.find((x) => x.id === id)?.label ?? id;
    activeChips.push({
      key: `ex-${id}`,
      label,
      clear: () =>
        setParams((p) => {
          const rest = [...extra].filter((x) => x !== id);
          setOrDel(p, 'ex', rest.length ? rest.join(',') : null);
        }),
    });
  }
  if (!familyBans && hasFamilyBans) activeChips.push({ key: 'bans', label: 'Без учёта запретов семьи', clear: () => setParams((p) => p.delete('bans')) });
  if (sort !== 'name') {
    const sortLabel = sort === 'time' ? 'Быстрые сначала' : sort === 'kcal' ? 'Лёгкие сначала' : 'Больше есть дома';
    activeChips.push({ key: 'sort', label: sortLabel, clear: () => setParams((p) => p.delete('sort')) });
  }

  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      <PageHead
        eyebrow="Каталог"
        title="Рецепты"
        subtitle={`${Object.values(catalog.recipes).filter((r) => r.visibility !== 'private').length} блюд с шагами, КБЖУ и граммовками`}
        actions={
          <>
            {results.length > 1 && (
              <button type="button" className="btn ghost" onClick={pickRandom}>
                <Icon name="sparkle" size={18} /> Случайное
              </button>
            )}
            {canWrite && (
              <Link className="btn ghost" to="/recipes/new">
                <Icon name="plus" size={18} /> Свой рецепт
              </Link>
            )}
          </>
        }
      />
      <div className="row">
        <label className="search grow">
          <span className="visually-hidden">Поиск по названию и ингредиентам</span>
          <Icon name="search" size={20} />
          <input
            className="input"
            type="search"
            placeholder="Блюдо или продукт"
            value={query}
            onChange={(e) => setParams((p) => setOrDel(p, 'q', e.target.value || null))}
          />
          {query && (
            <button type="button" className="icon-btn small search-clear" onClick={() => setParams((p) => p.delete('q'))} aria-label="Очистить поиск">
              <Icon name="close" size={16} />
            </button>
          )}
        </label>
        <button type="button" className="btn ghost" style={{ minHeight: 50 }} onClick={() => setFiltersOpen(true)}>
          <Icon name="settings" size={18} />
          <span className="wide-only">Фильтры</span>
          {activeFilters > 0 && <span className="badge green">{activeFilters}</span>}
        </button>
      </div>
      <div className="chips" role="group" aria-label="Категории">
        <Chip
          on={category === null && !onlyFav && !onlyOwn && !fromPantry && maxTime === null}
          onClick={() =>
            setParams((p) => {
              p.delete('cat');
              p.delete('fav');
              p.delete('own');
              p.delete('pantry');
              p.delete('time');
            })
          }
        >
          Все
        </Chip>
        {hasPantry && (
          <Chip
            on={fromPantry}
            onClick={() =>
              setParams((p) => {
                if (fromPantry) {
                  p.delete('pantry');
                  if (sort === 'pantry') p.delete('sort');
                } else {
                  p.set('pantry', '1');
                  p.set('sort', 'pantry');
                }
              })
            }
          >
            Из остатков дома
          </Chip>
        )}
        <Chip on={onlyFav} onClick={() => setParams((p) => setOrDel(p, 'fav', onlyFav ? null : '1'))}>
          Избранное{favorites.size > 0 ? ` (${favorites.size})` : ''}
        </Chip>
        {(custom.length > 0 || onlyOwn) && (
          <Chip on={onlyOwn} onClick={() => setParams((p) => setOrDel(p, 'own', onlyOwn ? null : '1'))}>
            Мои ({custom.length})
          </Chip>
        )}
        <Chip on={maxTime === 30} onClick={() => setParams((p) => setOrDel(p, 'time', maxTime === 30 ? null : '30'))}>
          До 30 мин
        </Chip>
        {Object.entries(CATEGORY_NAMES).map(([id, name]) => (
          <Chip key={id} on={category === id} onClick={() => setParams((p) => setOrDel(p, 'cat', category === id ? null : id))}>
            {name}
          </Chip>
        ))}
      </div>
      {activeChips.length > 0 && (
        <div className="active-filters" role="group" aria-label="Активные фильтры">
          {activeChips.map((ch) => (
            <button key={ch.key} type="button" className="chip on" onClick={ch.clear} aria-label={`Убрать фильтр: ${ch.label}`}>
              {ch.label} <Icon name="close" size={14} />
            </button>
          ))}
          {activeChips.length > 1 && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() =>
                setParams((p) => {
                  for (const k of ['fav', 'own', 'pantry', 'slot', 'time', 'diet', 'cuisine', 'kids', 'mild', 'kitchen', 'ex', 'bans', 'sort']) p.delete(k);
                })
              }
            >
              Сбросить всё
            </button>
          )}
        </div>
      )}
      {hasFamilyBans && familyBans && (
        <p className="muted small">
          Скрыты блюда с запретами вашей семьи.{' '}
          <button type="button" className="btn small ghost" onClick={() => setParams((p) => p.set('bans', '0'))}>
            Показать все
          </button>
        </p>
      )}
      {results.length > 0 && (
        <div className="row between wrap" style={{ ['--gap' as string]: '10px' }}>
          <span className="muted small">Найдено: {results.length}</span>
          <select
            className="input"
            aria-label="Сортировка рецептов"
            value={sort}
            onChange={(e) => setParams((p) => setOrDel(p, 'sort', e.target.value === 'name' ? null : e.target.value))}
            style={{ width: 'auto', minHeight: 36, padding: '6px 10px', fontSize: 14 }}
          >
            <option value="name">По названию</option>
            <option value="time">Быстрые сначала</option>
            <option value="kcal">Лёгкие сначала</option>
            {hasPantry && <option value="pantry">Больше есть дома</option>}
          </select>
        </div>
      )}
      {results.length === 0 ? (
        <Empty
          icon="search"
          title="Ничего не нашлось"
          action={
            query || category || activeChips.length > 0 ? (
              <button type="button" className="btn ghost" onClick={() => setSearchParams({}, { replace: true })}>
                Сбросить фильтры
              </button>
            ) : undefined
          }
        >
          Попробуйте другое слово или ослабьте фильтры.
        </Empty>
      ) : (
        <div className="grid recipe-list">
          {results.slice(0, limit).map((r) => (
            <RecipeCard
              key={r.id}
              recipe={r}
              pantryCoverage={hasPantry ? coverageById.get(r.id) : undefined}
              onAddToMenu={canWrite && record ? (rec) => setAddingRecipe(rec) : undefined}
            />
          ))}
        </div>
      )}
      {results.length > limit && (
        <button type="button" className="btn ghost big" onClick={() => setLimit((l) => l + PAGE)}>
          Показать ещё ({results.length - limit})
        </button>
      )}
      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Фильтры"
        footer={
          <>
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                setParams((p) => {
                  for (const k of ['slot', 'pantry', 'time', 'ex', 'kitchen', 'diet', 'cuisine', 'kids', 'mild', 'sort', 'bans']) p.delete(k);
                })
              }
            >
              Сбросить
            </button>
            <button type="button" className="btn primary" onClick={() => setFiltersOpen(false)}>
              Показать {results.length}
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Приём пищи</span>
            <div className="chips">
              <Chip on={slotFilter === null} onClick={() => setParams((p) => p.delete('slot'))}>
                Любой
              </Chip>
              {Object.entries(SLOT_NAMES).map(([id, label]) => (
                <Chip key={id} on={slotFilter === id} onClick={() => setParams((p) => setOrDel(p, 'slot', slotFilter === id ? null : id))}>
                  {label}
                </Chip>
              ))}
            </div>
          </div>
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Время приготовления</span>
            <div className="chips">
              {[null, 15, 30, 45, 60].map((t) => (
                <Chip key={String(t)} on={maxTime === t} onClick={() => setParams((p) => setOrDel(p, 'time', t === null ? null : String(t)))}>
                  {t === null ? 'Любое' : `до ${t} мин`}
                </Chip>
              ))}
            </div>
          </div>
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Тип питания</span>
            <div className="chips">
              {(catalog.reference.diet_types ?? []).map((t) => (
                <Chip key={t.id} on={dietType === t.id} onClick={() => setParams((p) => setOrDel(p, 'diet', dietType === t.id ? null : t.id))}>
                  {t.name}
                </Chip>
              ))}
            </div>
          </div>
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Кухня</span>
            <div className="chips">
              {(catalog.reference.cuisines ?? []).map((c) => (
                <Chip key={c.id} on={cuisine === c.id} onClick={() => setParams((p) => setOrDel(p, 'cuisine', cuisine === c.id ? null : c.id))}>
                  {c.name}
                </Chip>
              ))}
            </div>
          </div>
          {hasPantry && <Switch checked={fromPantry} onChange={(v) => setParams((p) => setOrDel(p, 'pantry', v ? '1' : null))} label="Только из продуктов дома" hint="Блюда, в которых уже есть хотя бы часть ингредиентов" />}
          <Switch checked={kidsOnly} onChange={(v) => setParams((p) => setOrDel(p, 'kids', v ? '1' : null))} label="Подходит детям" />
          <Switch checked={mildOnly} onChange={(v) => setParams((p) => setOrDel(p, 'mild', v ? '1' : null))} label="Без остроты" />
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Исключить</span>
            <div className="chips">
              {QUICK_EXCLUSIONS.map((q) => (
                <Chip
                  key={q.id}
                  tone="ban"
                  on={extra.has(q.id)}
                  onClick={() =>
                    setParams((p) => {
                      const next = new Set(extra);
                      if (next.has(q.id)) next.delete(q.id);
                      else next.add(q.id);
                      setOrDel(p, 'ex', next.size ? [...next].join(',') : null);
                    })
                  }
                >
                  {q.label}
                </Chip>
              ))}
            </div>
          </div>
          {hasFamilyBans && <Switch checked={familyBans} onChange={(v) => setParams((p) => setOrDel(p, 'bans', v ? null : '0'))} label="Учитывать запреты семьи" />}
          <Switch checked={onlyMyKitchen} onChange={(v) => setParams((p) => setOrDel(p, 'kitchen', v ? '1' : null))} label="Только для моей техники" hint="По настройкам кухни" />
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Сортировка</span>
            <div className="chips">
              <Chip on={sort === 'name'} onClick={() => setParams((p) => p.delete('sort'))}>
                По названию
              </Chip>
              <Chip on={sort === 'time'} onClick={() => setParams((p) => p.set('sort', 'time'))}>
                Быстрые сначала
              </Chip>
              <Chip on={sort === 'kcal'} onClick={() => setParams((p) => p.set('sort', 'kcal'))}>
                Лёгкие сначала
              </Chip>
              {hasPantry && (
                <Chip on={sort === 'pantry'} onClick={() => setParams((p) => p.set('sort', 'pantry'))}>
                  Больше есть дома
                </Chip>
              )}
            </div>
          </div>
        </div>
      </Sheet>
      {canWrite && record && addingRecipe && (
        <AddToMenuSheet
          recipe={addingRecipe}
          record={record}
          onClose={() => setAddingRecipe(null)}
          onAdd={async (date, slot) => {
            const slotMembers = (household?.settings.slot_members?.[slot] ?? record.menu.member_ids).filter((id) => record.menu.member_ids.includes(id));
            const memberIds = slotMembers.length > 0 ? slotMembers : record.menu.member_ids;
            try {
              const saved = await gateway.applyOp(record.id, { op: 'add', date, slot, recipe_id: addingRecipe.id, member_ids: memberIds }, record.revision);
              setRecord(saved);
              toast(`«${addingRecipe.name}» добавлено в меню`, { tone: 'success' });
              setAddingRecipe(null);
            } catch (e) {
              reportError(e);
            }
          }}
        />
      )}
    </div>
  );
}

export function AddToMenuSheet({
  recipe,
  record,
  onClose,
  onAdd,
}: {
  recipe: Recipe;
  record: MenuRecord;
  onClose: () => void;
  onAdd: (date: string, slot: string) => Promise<void>;
}) {
  const { household } = useApp();
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const dates = [...new Set(record.menu.meals.map((m) => m.date))];
  const slots = record.menu.slots;
  const initialDate = dates.includes(today) ? today : (dates[0] ?? today);
  const [date, setDate] = useState(initialDate);
  const [slot, setSlot] = useState(() => slots.find((s) => recipe.meal_types.includes(s)) ?? slots[0] ?? 'lunch');
  const [week, setWeek] = useState(() => Math.max(0, Math.floor(Math.max(0, dates.indexOf(initialDate)) / 7)));
  const [busy, setBusy] = useState(false);

  const weekCount = Math.ceil(dates.length / 7);
  const visibleDates = dates.length > 7 ? dates.slice(week * 7, week * 7 + 7) : dates;
  const slotDishes = useMemo(() => {
    const meal = record.menu.meals.find((m) => m.date === date && m.slot === slot);
    if (!meal) return [];
    return meal.items
      .map((item) => {
        const batch = record.menu.batches.find((b) => b.id === item.batch_id);
        return batch ? (record.menu.snapshot.recipes[batch.recipe_id]?.name ?? batch.recipe_id) : null;
      })
      .filter((x): x is string => Boolean(x));
  }, [record.menu, date, slot]);

  const submit = async () => {
    setBusy(true);
    try {
      await onAdd(date, slot);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={`В меню: ${recipe.name}`}
      footer={
        <button type="button" className="btn primary" disabled={busy} onClick={() => void submit()}>
          {busy && <span className="spinner" />} Добавить в меню
        </button>
      }
    >
      <div className="stack">
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">День</span>
          {weekCount > 1 && (
            <div className="chips" role="group" aria-label="Неделя">
              {Array.from({ length: weekCount }, (_, i) => (
                <button key={i} type="button" className="chip small" aria-pressed={week === i} onClick={() => setWeek(i)}>
                  Неделя {i + 1}
                </button>
              ))}
            </div>
          )}
          <div className="chips">
            {visibleDates.map((d) => (
              <Chip key={d} on={date === d} onClick={() => setDate(d)}>
                {humanDate(d, today)}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Приём пищи</span>
          <div className="chips">
            {slots.map((s) => (
              <Chip key={s} on={slot === s} onClick={() => setSlot(s)}>
                {SLOT_NAMES[s] ?? s}
              </Chip>
            ))}
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {slotDishes.length > 0 ? `Уже в приёме: ${slotDishes.join(', ')}` : 'Сейчас приём пустой'}
          </p>
        </div>
      </div>
    </Sheet>
  );
}
