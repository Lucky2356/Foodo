import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { availableDisplayUnits, convertQuantity, recipeNutrition, selectMethod, UNIT_NAMES, VITAMIN_IDS } from '../engine';
import type { CookingMethod, Recipe, RecipeUnit } from '../engine';
import { useApp, useLoad } from '../state/app';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import { Banner, Chip, Empty, Loading, RecipeCover, Segmented, Sheet, Stepper } from '../ui/kit';
import { extractStepMinutes, formatCountdown } from '../lib/cooking';
import { deviceTimeZone, humanDate, localDate } from '../lib/dates';
import { macroEnergyShare, minutes, newId, num, plural } from '../lib/format';
import { buildMissingManualLines, formatFullRecipeText, formatRecipeIngredientsText, ingredientPantryMatch, similarRecipes } from '../lib/recipePantry';
import { allergenName, CATEGORY_NAMES, equipmentName, SKILL_NAMES, SLOT_NAMES, summarize } from '../lib/recipes';
import { useFullCatalog } from '../state/catalog';
import { RecipeCard } from './RecipesPage';

type Basis = 'serving' | '100g' | 'total';
const VIT_LABEL: Record<string, string> = { vit_a: 'Витамин A, мкг РЭ', vit_c: 'Витамин C, мг', vit_d: 'Витамин D, мкг', vit_e: 'Витамин E, мг α-ТФ', vit_b6: 'Витамин B6, мг', vit_b12: 'Витамин B12, мкг', folate: 'Фолаты, мкг' };

function fmtQty(qty: number): string {
  if (qty > 0 && qty < 0.01) return '< 0,01';
  if (qty >= 100) return num(Math.round(qty));
  if (qty >= 10) return num(qty, 1);
  return num(qty, 2);
}

interface CookIngredientItem {
  name: string;
  stateNote: string | null;
  amountText: string;
}

function playTimerChime() {
  try {
    const W = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctx = window.AudioContext ?? W.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.3);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 1000);
  } catch {
    // Audio playback may be blocked by autoplay policy; status text and vibration still notify.
  }
}

export default function RecipePage() {
  const { recipeId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { gateway, household, canWrite, favorites, toggleFavorite, reportError, toast, bump } = useApp();
  const custom = useFullCatalog();
  const catalog = custom.catalog;
  const recipe = catalog.recipes[recipeId];
  const navigate = useNavigate();
  const { record: currentMenu } = useCurrentMenu();
  const pantry = useLoad(() => gateway.listPantry(), [gateway]);
  const shopping = useLoad(() => (currentMenu ? gateway.getShopping(currentMenu.id) : Promise.resolve(null)), [gateway, currentMenu?.id, currentMenu?.shopping_revision]);
  const equipment = household?.settings.plan.equipment ?? ['stove', 'oven', 'microwave'];
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const [servings, setServings] = useState<number | null>(null);
  const [basis, setBasis] = useState<Basis>('serving');
  const [methodId, setMethodId] = useState<string | null>(null);
  const [units, setUnits] = useState<Record<number, RecipeUnit>>({});
  const [checkedIngs, setCheckedIngs] = useState<number[]>([]);
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [cookLaunch, setCookLaunch] = useState<{ step: number; timerMinutes: number | null } | null>(null);
  const [addingMissing, setAddingMissing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    setCheckedIngs([]);
    setCheckedSteps([]);
    if (recipe) {
      const rawPortions = Number(searchParams.get('portions'));
      const initialPortions = Number.isFinite(rawPortions) && rawPortions >= 0.25 && rawPortions <= 30 ? Math.round(rawPortions * 100) / 100 : recipe.servings;
      const rawMethod = searchParams.get('method');
      const initialMethod = rawMethod && recipe.methods.some((m) => m.id === rawMethod) ? rawMethod : (selectMethod(recipe, equipment) ?? recipe.methods[0])?.id ?? null;
      setServings(initialPortions);
      setMethodId(initialMethod);
      if (searchParams.get('cook') === '1') setCookLaunch({ step: 0, timerMinutes: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe?.id]);

  const similar = useMemo(() => (recipe ? similarRecipes(catalog, recipe, 3) : []), [catalog, recipe]);

  if (!recipe) {
    if (custom.loading) return <Loading />;
    return (
      <Empty page icon="book" title="Рецепт не найден" action={<Link className="btn primary" to="/recipes">К рецептам</Link>}>
        Возможно, он был удалён или ссылка неверна.
      </Empty>
    );
  }
  const s = summarize(catalog, recipe);
  const portions = servings ?? recipe.servings;
  const scale = portions / recipe.servings;
  const nutrition = recipeNutrition(catalog, recipe, scale);
  const method = (recipe.methods.find((m) => m.id === methodId) ?? recipe.methods[0]) as CookingMethod;
  const methodAvailable = method.equipment.every((e) => equipment.includes(e));
  const table = basis === 'serving' ? nutrition.perServing : basis === '100g' ? nutrition.per100g : nutrition.total;
  const macroShare = table ? macroEnergyShare(table.protein.value, table.fat.value, table.carbs.value) : null;
  const fav = favorites.has(recipe.id);
  const sources = catalog.reference.sources;
  // Which ingredients carry reference values and which are still developer estimates, by name.
  const ingredientProducts = [...new Set(recipe.ingredients.map((i) => i.product))].map((id) => catalog.products[id]).filter((p) => p !== undefined);
  const sourceOf = (p: (typeof ingredientProducts)[number]) => sources.find((x) => x.id === p.source);
  const estimatedNames = ingredientProducts.filter((p) => !sourceOf(p)?.verified).map((p) => p.name.toLowerCase());
  const verifiedSources = [...new Set(ingredientProducts.map(sourceOf).filter((x) => x?.verified).map((x) => x?.name))];
  const estimated = estimatedNames.length > 0;
  const pantryItems = pantry.data ?? [];
  const ingredientMatches = recipe.ingredients.map((ing) =>
    ingredientPantryMatch(catalog.products[ing.product], ing.qty * scale, ing.unit, pantryItems, today),
  );
  const readyAtHomeIndices = ingredientMatches.flatMap((m, i) => (m.status === 'enough' ? [i] : []));
  const unmarkedAtHome = readyAtHomeIndices.filter((i) => !checkedIngs.includes(i));

  const scaledIngredients: CookIngredientItem[] = recipe.ingredients.map((ing, i) => {
    const product = catalog.products[ing.product];
    const unit = units[i] ?? ing.unit;
    const shown = product ? convertQuantity(product, ing.qty * scale, ing.unit, unit) : null;
    const value = shown ?? { qty: ing.qty * scale, unit: ing.unit, approximate: false };
    return {
      name: product?.name ?? ing.product,
      stateNote: product && product.state !== 'raw' && product.state !== 'processed' ? (product.state === 'dry' ? 'в сухом виде' : 'в готовом виде') : null,
      amountText: `${value.approximate ? '≈ ' : ''}${fmtQty(value.qty)} ${UNIT_NAMES[value.unit]}`,
    };
  });

  const missingLines = currentMenu
    ? buildMissingManualLines({
        recipe,
        catalog,
        pantryItems,
        scale,
        today,
        existingManualNames: (shopping.data?.state.manual_lines ?? []).map((l) => l.name),
        makeId: () => `manual:${newId('line')}`,
      })
    : [];

  const addMissingToShopping = async () => {
    if (!currentMenu || !canWrite || addingMissing) return;
    setAddingMissing(true);
    try {
      const fresh = await gateway.getShopping(currentMenu.id);
      const freshMissing = buildMissingManualLines({
        recipe,
        catalog,
        pantryItems,
        scale,
        today,
        existingManualNames: fresh.state.manual_lines.map((l) => l.name),
        makeId: () => `manual:${newId('line')}`,
      });
      if (freshMissing.length === 0) {
        toast('Всё недостающее уже есть в списке покупок');
        return;
      }
      const before = fresh.state.manual_lines;
      const saved = await gateway.patchShopping(currentMenu.id, { manual_lines: [...before, ...freshMissing] }, fresh.shopping_revision);
      shopping.setData(saved);
      toast(`Добавлено в покупки: ${freshMissing.length} ${plural(freshMissing.length, 'продукт', 'продукта', 'продуктов')}`, {
        tone: 'success',
        undo: async () => {
          const latest = await gateway.getShopping(currentMenu.id);
          const addedIds = new Set(freshMissing.map((l) => l.id));
          const rolledBack = await gateway.patchShopping(
            currentMenu.id,
            { manual_lines: latest.state.manual_lines.filter((l) => !addedIds.has(l.id)) },
            latest.shopping_revision,
          );
          shopping.setData(rolledBack);
        },
      });
    } catch (e) {
      reportError(e);
    } finally {
      setAddingMissing(false);
    }
  };

  const copyIngredients = async () => {
    const text = formatRecipeIngredientsText(recipe, catalog, portions, units);
    try {
      await navigator.clipboard.writeText(text);
      toast('Ингредиенты скопированы в буфер обмена', { tone: 'success' });
    } catch (e) {
      reportError(e);
    }
  };

  const shareFullRecipe = async () => {
    const text = formatFullRecipeText(recipe, catalog, method, portions, units);
    try {
      await navigator.clipboard.writeText(text);
      toast('Рецепт скопирован в буфер обмена', { tone: 'success' });
    } catch (e) {
      reportError(e);
    }
  };

  const toggleIng = (idx: number) => {
    setCheckedIngs((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]));
  };

  const toggleStep = (idx: number) => {
    setCheckedSteps((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]));
  };

  const closeCook = () => {
    setCookLaunch(null);
    if (searchParams.has('cook')) {
      const next = new URLSearchParams(searchParams);
      next.delete('cook');
      setSearchParams(next, { replace: true });
    }
  };

  return (
    <article className="stack fade-in" style={{ ['--gap' as string]: '18px' }}>
      <button className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => navigate(-1)}>
        <Icon name="back" size={16} /> Назад
      </button>
      <div className="bento">
        <div className="span-3" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden', aspectRatio: '4 / 3', boxShadow: 'var(--shadow)' }}>
          <RecipeCover recipe={recipe} />
        </div>
        <div className="span-3 stack" style={{ ['--gap' as string]: '12px', alignContent: 'start' }}>
          <span className="eyebrow muted small" style={{ textTransform: 'uppercase', letterSpacing: '.08em', fontWeight: 700 }}>
            {CATEGORY_NAMES[recipe.category]}
            {recipe.visibility === 'private' ? ' · мой рецепт' : ''}
          </span>
          <h1 style={{ fontSize: 'clamp(28px, 4vw, 40px)' }}>{recipe.name}</h1>
          <p className="muted">{recipe.description}</p>
          <div className="meta" style={{ fontSize: 15 }}>
            <span>
              <Icon name="clock" size={17} /> {minutes(method.total_min)} · активно {minutes(method.active_min)}
            </span>
            <span>
              <Icon name="chef" size={17} /> {s.skillRank === null ? 'сложность не проверена' : SKILL_NAMES[s.skillRank]}
            </span>
            <span>
              <Icon name="flame" size={17} /> {method.equipment.length ? method.equipment.map((e) => equipmentName(catalog, e)).join(', ') : 'без нагрева'}
            </span>
          </div>
          <div className="recipe-actions">
            <button className="btn primary" onClick={() => setCookLaunch({ step: 0, timerMinutes: null })}>
              <Icon name="play" size={18} /> Режим готовки
            </button>
            {canWrite && (
              <>
                <button className="btn" onClick={() => setAddOpen(true)}>
                  <Icon name="calendar" size={18} /> В меню
                </button>
                <button className={`btn ghost ${fav ? 'active' : ''}`} aria-pressed={fav} onClick={() => void toggleFavorite(recipe.id)}>
                  <Icon name="heart" size={18} fill={fav ? 'currentColor' : 'none'} /> {fav ? 'В избранном' : 'В избранное'}
                </button>
              </>
            )}
            <button type="button" className="btn ghost" style={{ gridColumn: '1 / -1' }} onClick={() => void shareFullRecipe()}>
              <Icon name="share" size={18} /> Поделиться рецептом
            </button>
            {canWrite && recipe.visibility === 'private' && (
              <>
                <Link className="btn ghost" to={`/recipes/${recipe.id}/edit`}>
                  <Icon name="edit" size={18} /> Изменить
                </Link>
                <button className="btn ghost" onClick={() => setDeleteOpen(true)}>
                  <Icon name="trash" size={18} /> Удалить
                </button>
              </>
            )}
          </div>
          {recipe.image && (
            <p className="tiny muted">
              {recipe.image.source} ·{' '}
              {recipe.image.license_url ? (
                <a href={recipe.image.license_url} target="_blank" rel="noopener noreferrer">
                  {recipe.image.license}
                </a>
              ) : (
                recipe.image.license
              )}
              {recipe.image.page_url && (
                <>
                  {' · '}
                  <a href={recipe.image.page_url} target="_blank" rel="noopener noreferrer">
                    страница файла
                  </a>
                </>
              )}
            </p>
          )}
          <section className="card stack recipe-kbju">
            <div className="row wrap between">
              <h2>КБЖУ</h2>
              <Segmented<Basis>
                label="База расчёта"
                value={basis}
                onChange={setBasis}
                options={[
                  { value: 'serving', label: 'Порция' },
                  { value: '100g', label: '100 г' },
                  { value: 'total', label: `${num(portions, Number.isInteger(portions) ? 0 : 1)} порц.` },
                ]}
              />
            </div>
            {table ? (
              <>
                <div className="kbju">
                  {(['kcal', 'protein', 'fat', 'carbs'] as const).map((k) => (
                    <div key={k}>
                      <b>{num(table[k].value, k === 'kcal' ? 0 : 1)}</b>
                      <small>{k === 'kcal' ? 'ккал' : k === 'protein' ? 'белки, г' : k === 'fat' ? 'жиры, г' : 'углев., г'}</small>
                    </div>
                  ))}
                </div>
                {macroShare && (
                  <p className="muted tiny" style={{ margin: 0 }}>
                    Баланс ккал Б/Ж/У: {macroShare.proteinPct}% / {macroShare.fatPct}% / {macroShare.carbsPct}%
                  </p>
                )}
              </>
            ) : (
              <Banner icon="info">Выход готового блюда неизвестен, поэтому значение на 100 г не рассчитывается. Смотрите значение на порцию.</Banner>
            )}
            {nutrition.yieldG !== null && nutrition.yieldG > 0 && (
              <p className="muted small">
                Выход: {num(nutrition.yieldG)} г, порция ≈ {num(nutrition.yieldG / portions)} г
              </p>
            )}
            <p className="muted tiny">
              {!nutrition.total.kcal.complete ? 'Для части ингредиентов нет данных — значения неполные. ' : ''}
              {estimated
                ? `Оценочные значения, не сверенные с первоисточником: ${estimatedNames.slice(0, 4).join(', ')}${estimatedNames.length > 4 ? ` и ещё ${estimatedNames.length - 4}` : ''}. `
                : ''}
              {verifiedSources.length > 0 ? `${estimated ? 'Остальное' : 'Пищевая ценность продуктов'} — ${verifiedSources.join(', ')}.` : ''}
            </p>
          </section>
        </div>
      </div>

      <div className="bento">
        <section className="card span-3 stack">
          <div className="row between wrap">
            <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
              <h2>Ингредиенты</h2>
              {checkedIngs.length > 0 && (
                <span className="badge green">
                  Собрано {checkedIngs.length}/{recipe.ingredients.length}{checkedIngs.length === recipe.ingredients.length ? ' ✓' : ''}
                </span>
              )}
            </div>
            <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
              {portions !== recipe.servings && (
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label="Сбросить порции"
                  onClick={() => setServings(recipe.servings)}
                >
                  К {num(recipe.servings, Number.isInteger(recipe.servings) ? 0 : 1)} порц.
                </button>
              )}
              <Stepper
                label="Порции"
                value={portions}
                onChange={setServings}
                min={Number.isInteger(portions) ? 1 : 0.5}
                max={30}
                step={Number.isInteger(portions) ? 1 : 0.5}
                format={(v) => `${num(v, Number.isInteger(v) ? 0 : 1)} порц.`}
              />
            </div>
          </div>
          <ul className="ingredients">
            {recipe.ingredients.map((ing, i) => {
              const product = catalog.products[ing.product];
              // Only units in which the amount reads sensibly: 1 tsp of sugar is not «0 кг».
              const options = product
                ? availableDisplayUnits(product).filter((u) => {
                    const c = convertQuantity(product, ing.qty * scale, ing.unit, u);
                    return c !== null && c.qty >= 0.01;
                  })
                : [];
              const unit = units[i] ?? ing.unit;
              const shown = product ? convertQuantity(product, ing.qty * scale, ing.unit, unit) : null;
              const value = shown ?? { qty: ing.qty * scale, unit: ing.unit, approximate: false };
              const allOptions = [...new Set([ing.unit, ...options])];
              const match = ingredientMatches[i]!;
              const done = checkedIngs.includes(i);
              return (
                <li key={i} className={`ing-check-row${done ? ' done' : ''}`}>
                  <input
                    type="checkbox"
                    className="check"
                    checked={done}
                    aria-label={`Собрать ингредиент: ${product?.name ?? ing.product}`}
                    onChange={() => toggleIng(i)}
                  />
                  <span className="grow">
                    <span className="ing-name">{product?.name ?? ing.product}</span>
                    {product && product.state !== 'raw' && product.state !== 'processed' && <span className="muted tiny"> · {product.state === 'dry' ? 'в сухом виде' : 'в готовом виде'}</span>}
                    {match.status === 'enough' && <span className="badge green ing-pantry-badge">Дома</span>}
                    {match.status === 'partial' && <span className="badge yellow ing-pantry-badge">Дома часть</span>}
                  </span>
                  {allOptions.length > 1 ? (
                    <label className="row" style={{ ['--gap' as string]: '6px' }}>
                      <span className="num" style={{ fontWeight: 650 }}>
                        {value.approximate ? '≈ ' : ''}
                        {fmtQty(value.qty)}
                      </span>
                      <select className="input" style={{ minHeight: 36, padding: '4px 8px', width: 'auto' }} value={unit} onChange={(e) => setUnits((u) => ({ ...u, [i]: e.target.value as RecipeUnit }))} aria-label={`Единица: ${product?.name}`}>
                        {allOptions.map((u) => (
                          <option key={u} value={u}>
                            {UNIT_NAMES[u]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <span className="num" style={{ fontWeight: 650 }}>
                      {fmtQty(value.qty)} {UNIT_NAMES[value.unit]}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="row wrap between" style={{ ['--gap' as string]: '8px' }}>
            <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
              <button type="button" className="btn ghost small" onClick={() => void copyIngredients()}>
                <Icon name="copy" size={16} /> Скопировать
              </button>
              {unmarkedAtHome.length > 0 && (
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setCheckedIngs((prev) => [...new Set([...prev, ...readyAtHomeIndices])])}
                >
                  Отметить что дома ({unmarkedAtHome.length})
                </button>
              )}
              {canWrite && currentMenu && (
                missingLines.length > 0 ? (
                  <button type="button" className="btn small" disabled={addingMissing} onClick={() => void addMissingToShopping()}>
                    <Icon name="cart" size={16} /> Недостающее в покупки ({missingLines.length})
                  </button>
                ) : (
                  <span className="badge green">Всё уже есть дома или в списке покупок</span>
                )
              )}
            </div>
            {checkedIngs.length > 0 && (
              <button type="button" className="btn small ghost" onClick={() => setCheckedIngs([])}>
                Сбросить отметки
              </button>
            )}
          </div>
          {s.allergens.length > 0 && (
            <p className="small">
              <strong>Аллергены:</strong> {s.allergens.map((a) => allergenName(catalog, a)).join(', ')}
            </p>
          )}
          {!s.compositionKnown && <Banner tone="warn" icon="warn">Состав одного из ингредиентов неизвестен: блюдо нельзя считать проверенным на аллергены.</Banner>}
        </section>
        <section className="card span-3 stack">
          <div className="row between wrap">
            <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
              <h2>Приготовление</h2>
              {checkedSteps.length > 0 && (
                <>
                  <span className="badge green">
                    Шагов: {checkedSteps.length}/{method.steps.length}{checkedSteps.length === method.steps.length ? ' ✓' : ''}
                  </span>
                  <button type="button" className="btn small ghost" onClick={() => setCheckedSteps([])}>
                    Сбросить шаги
                  </button>
                </>
              )}
            </div>
            {recipe.methods.length > 1 && (
              <Segmented label="Способ приготовления" value={method.id} onChange={setMethodId} options={recipe.methods.map((m) => ({ value: m.id, label: m.name }))} />
            )}
          </div>
          {!methodAvailable && <Banner tone="warn" icon="warn">Для этого способа нужна техника, которой нет в ваших настройках кухни.</Banner>}
          <ol className="steps">
            {method.steps.map((stepText, i) => {
              const stepDone = checkedSteps.includes(i);
              const stepMins = extractStepMinutes(stepText);
              return (
                <li key={i} className={stepDone ? 'done' : undefined}>
                  <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                    <button type="button" className="step-btn" aria-pressed={stepDone} onClick={() => toggleStep(i)}>
                      {stepText}
                    </button>
                    {stepMins.length > 0 && (
                      <div className="row wrap" style={{ ['--gap' as string]: '6px' }}>
                        {stepMins.map((m) => (
                          <button
                            key={m}
                            type="button"
                            className="chip small step-timer-chip"
                            onClick={() => setCookLaunch({ step: i, timerMinutes: m })}
                          >
                            <Icon name="timer" size={14} /> Таймер {m} мин
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {recipe.tip && <Banner tone="ok" icon="sparkle"><strong>Совет.</strong> {recipe.tip}</Banner>}
          {!recipe.storage && <p className="muted tiny">Сроки хранения для этого блюда не проверены — ориентируйтесь на собственные правила хранения.</p>}
        </section>
      </div>

      <section className="card">
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Витамины и клетчатка на порцию</summary>
          <table className="table" style={{ marginTop: 12 }}>
            <tbody>
              <tr>
                <td>Пищевые волокна, г</td>
                <td className="num">{nutrition.perServing.fiber.complete ? num(nutrition.perServing.fiber.value, 1) : `≥ ${num(nutrition.perServing.fiber.value, 1)} (неполные данные)`}</td>
              </tr>
              {VITAMIN_IDS.map((v) => (
                <tr key={v}>
                  <td>{VIT_LABEL[v]}</td>
                  <td className="num">
                    {nutrition.perServing[v].complete ? num(nutrition.perServing[v].value, 2) : nutrition.perServing[v].value > 0 ? `≥ ${num(nutrition.perServing[v].value, 2)} (неполные данные)` : 'нет данных'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted tiny" style={{ marginTop: 8 }}>
            Значения оценочные: без учёта потерь при готовке (проверенных коэффициентов сохранности в базе нет).
          </p>
        </details>
      </section>

      {similar.length > 0 && (
        <section className="stack" aria-labelledby="similar-title">
          <div className="section-title">
            <h2 id="similar-title">Похожие блюда</h2>
            <Link to={`/recipes?cat=${encodeURIComponent(recipe.category)}`}>Все в категории</Link>
          </div>
          <div className="grid recipe-list">
            {similar.map((r) => (
              <RecipeCard key={r.id} recipe={r} />
            ))}
          </div>
        </section>
      )}

      {cookLaunch && (
        <CookMode
          recipe={recipe}
          method={method}
          portions={portions}
          ingredients={scaledIngredients}
          checked={checkedIngs}
          onToggleIngredient={toggleIng}
          initialStep={cookLaunch.step}
          initialTimerMinutes={cookLaunch.timerMinutes}
          onClose={closeCook}
        />
      )}
      {canWrite && addOpen && <AddToMenuSheet recipe={recipe} onClose={() => setAddOpen(false)} />}
      {canWrite && deleteOpen && (
        <Sheet
          open
          onClose={() => setDeleteOpen(false)}
          title="Удалить рецепт?"
          footer={
            <>
              <button className="btn ghost" onClick={() => setDeleteOpen(false)}>
                Отмена
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  try {
                    await gateway.deleteCustomRecipe(recipe.id);
                    if (fav) await toggleFavorite(recipe.id);
                    toast(`Рецепт «${recipe.name}» удалён.`, { tone: 'success' });
                    bump();
                    navigate('/recipes');
                  } catch (e) {
                    reportError(e);
                  }
                }}
              >
                Удалить
              </button>
            </>
          }
        >
          <p>«{recipe.name}» исчезнет из каталога и больше не будет подбираться в новые меню. В уже составленных меню блюдо останется: в них хранится его копия.</p>
        </Sheet>
      )}
    </article>
  );
}

function CookMode({
  recipe,
  method,
  portions,
  ingredients,
  checked,
  onToggleIngredient,
  initialStep = 0,
  initialTimerMinutes = null,
  onClose,
}: {
  recipe: Recipe;
  method: CookingMethod;
  portions: number;
  ingredients: CookIngredientItem[];
  checked: number[];
  onToggleIngredient: (idx: number) => void;
  initialStep?: number;
  initialTimerMinutes?: number | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const ingPanelId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const totalSteps = Math.max(1, method.steps.length);
  const [step, setStep] = useState(() => Math.max(0, Math.min(totalSteps - 1, initialStep)));
  const [ingOpen, setIngOpen] = useState(false);
  const [timerLeft, setTimerLeft] = useState<number | null>(() => (initialTimerMinutes ? Math.max(1, Math.round(initialTimerMinutes * 60)) : null));
  const [timerRunning, setTimerRunning] = useState(() => Boolean(initialTimerMinutes));
  const [timerDone, setTimerDone] = useState(false);
  const closeCurrent = useRef(onClose);
  closeCurrent.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const rootEl = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
    if (rootEl) rootEl.inert = true;
    closeRef.current?.focus();
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeCurrent.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox'))) return;
      if (e.key === 'ArrowRight') setStep((s) => Math.min(totalSteps - 1, s + 1));
      if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1));
    };
    document.addEventListener('keydown', onKey);
    // The page under the full-screen overlay must not scroll.
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      if (rootEl) rootEl.inert = false;
      void lock?.release();
      prev?.focus?.();
    };
  }, [totalSteps]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerLeft((cur) => {
        if (cur === null) return null;
        if (cur <= 1) {
          setTimerRunning(false);
          setTimerDone(true);
          playTimerChime();
          navigator.vibrate?.([200, 100, 200]);
          return 0;
        }
        return cur - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const currentText = method.steps[step] ?? '';
  const stepMinutes = extractStepMinutes(currentText);
  const quickPresets = [...stepMinutes, ...[1, 5, 10].filter((m) => !stepMinutes.includes(m))].slice(0, 4);

  const startTimer = (mins: number) => {
    setTimerDone(false);
    setTimerLeft(Math.max(1, Math.round(mins * 60)));
    setTimerRunning(true);
  };

  const resetTimer = () => {
    setTimerRunning(false);
    setTimerDone(false);
    setTimerLeft(null);
  };

  // A full-screen overlay rendered into <body>, out of reach of transformed ancestors.
  return createPortal(
    <div className="cook-mode" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="cook-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <div id={titleId} className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {recipe.name} · {num(portions, Number.isInteger(portions) ? 0 : 1)} порц.
          </div>
          <strong>
            Шаг {step + 1} из {totalSteps}
          </strong>
        </div>
        <button
          type="button"
          className={`btn small ${ingOpen ? 'primary' : 'ghost'}`}
          aria-expanded={ingOpen}
          aria-controls={ingPanelId}
          onClick={() => setIngOpen((v) => !v)}
        >
          <Icon name="list" size={16} /> Ингредиенты ({checked.length}/{ingredients.length})
        </button>
        <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть режим готовки">
          <Icon name="close" />
        </button>
      </div>
      <div className="progress" style={{ marginTop: 10 }}>
        <span style={{ width: `${((step + 1) / totalSteps) * 100}%` }} />
      </div>
      {totalSteps > 1 && (
        <div className="cook-step-pills" role="group" aria-label="Переход к шагу">
          {Array.from({ length: totalSteps }, (_, idx) => (
            <button
              key={idx}
              type="button"
              className={`cook-step-pill${idx < step ? ' passed' : ''}`}
              aria-current={idx === step ? 'step' : undefined}
              aria-label={`Шаг ${idx + 1}`}
              onClick={() => setStep(idx)}
            >
              {idx + 1}
            </button>
          ))}
        </div>
      )}

      <div className={`cook-body${ingOpen ? ' with-ing' : ''}`}>
        {ingOpen && (
          <aside id={ingPanelId} className="card cook-ingredients" aria-label="Ингредиенты для этого блюда">
            <div className="row between" style={{ marginBottom: 8 }}>
              <strong>Ингредиенты</strong>
              <span className="muted tiny">{num(portions, Number.isInteger(portions) ? 0 : 1)} порц.</span>
            </div>
            <div className="cook-ing-list">
              {ingredients.map((item, i) => {
                const done = checked.includes(i);
                return (
                  <label key={i} className={`cook-ing-row${done ? ' done' : ''}`}>
                    <input type="checkbox" className="check" checked={done} onChange={() => onToggleIngredient(i)} />
                    <span className="grow">
                      {item.name}
                      {item.stateNote && <span className="muted tiny"> · {item.stateNote}</span>}
                    </span>
                    <span className="num small" style={{ fontWeight: 650 }}>
                      {item.amountText}
                    </span>
                  </label>
                );
              })}
            </div>
          </aside>
        )}

        <div
          className="cook-stage"
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              const t = e.touches[0]!;
              touchStart.current = { x: t.clientX, y: t.clientY };
            }
          }}
          onTouchEnd={(e) => {
            const start = touchStart.current;
            touchStart.current = null;
            if (!start || e.changedTouches.length !== 1) return;
            const t = e.changedTouches[0]!;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) >= 56 && Math.abs(dy) < 48) {
              if (dx < 0) setStep((s) => Math.min(totalSteps - 1, s + 1));
              else setStep((s) => Math.max(0, s - 1));
            }
          }}
        >
          <p className="step-text" aria-live="polite">
            {currentText}
          </p>
        </div>
      </div>

      <div className={`cook-timer${timerDone ? ' done' : ''}`}>
        <Icon name="timer" size={18} />
        {timerLeft === null ? (
          <div className="row wrap grow" style={{ ['--gap' as string]: '6px' }}>
            <span className="muted small">Таймер:</span>
            {quickPresets.map((m) => (
              <button key={m} type="button" className={`chip${stepMinutes.includes(m) ? ' accent' : ''}`} onClick={() => startTimer(m)}>
                {m} мин
              </button>
            ))}
          </div>
        ) : (
          <div className="row wrap grow between" style={{ ['--gap' as string]: '8px' }}>
            <div className="row" style={{ ['--gap' as string]: '8px' }}>
              <span className="cook-timer-clock num" aria-live="off">
                {formatCountdown(timerLeft)}
              </span>
              {timerDone && (
                <span className="badge orange" role="status" aria-live="polite">
                  Время вышло!
                </span>
              )}
            </div>
            <div className="row wrap" style={{ ['--gap' as string]: '6px' }}>
              {!timerDone && (
                <button type="button" className="btn small" onClick={() => setTimerRunning((r) => !r)}>
                  {timerRunning ? 'Пауза' : 'Продолжить'}
                </button>
              )}
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  setTimerDone(false);
                  setTimerLeft((s) => (s ?? 0) + 60);
                  setTimerRunning(true);
                }}
              >
                +1 мин
              </button>
              <button type="button" className="icon-btn small" onClick={resetTimer} aria-label="Сбросить таймер">
                <Icon name="close" size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="row cook-nav">
        <button type="button" className="btn big ghost grow" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
          <Icon name="back" /> Назад
        </button>
        {step < totalSteps - 1 ? (
          <button type="button" className="btn big primary grow" onClick={() => setStep((s) => s + 1)}>
            Дальше <Icon name="chevron" />
          </button>
        ) : (
          <button type="button" className="btn big primary grow" onClick={onClose}>
            Готово <Icon name="check" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

function AddToMenuSheet({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const { gateway, household, reportError, toast, bump } = useApp();
  const { record, loading, error } = useCurrentMenu();
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const members = useMemo(() => household?.members ?? [], [household?.members]);
  const dates = useMemo(() => [...new Set(record?.menu.meals.map((m) => m.date) ?? [])], [record?.menu.meals]);
  const allSlots = useMemo(() => record?.menu.slots ?? [], [record?.menu.slots]);
  const matchingSlots = useMemo(() => allSlots.filter((s) => recipe.meal_types.includes(s)), [allSlots, recipe.meal_types]);
  const slotOptions = matchingSlots.length > 0 ? matchingSlots : allSlots;

  const [date, setDate] = useState<string>('');
  const [slot, setSlot] = useState<string>('');
  const [week, setWeek] = useState<number | null>(null);
  const [who, setWho] = useState<string[]>(() => members.map((m) => m.id));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (who.length === 0 && members.length > 0) setWho(members.map((m) => m.id));
  }, [members, who.length]);

  const effectiveDate = date && dates.includes(date) ? date : dates.includes(today) ? today : (dates[0] ?? '');
  const effectiveSlot = slot && slotOptions.includes(slot) ? slot : (slotOptions[0] ?? '');
  const weekCount = Math.ceil(dates.length / 7);
  const defaultWeek = Math.max(0, Math.floor(Math.max(0, dates.indexOf(effectiveDate)) / 7));
  const effectiveWeek = week !== null && week < weekCount ? week : defaultWeek;
  const visibleDates = dates.length > 7 ? dates.slice(effectiveWeek * 7, effectiveWeek * 7 + 7) : dates;

  const slotDishes = useMemo(() => {
    if (!record || !effectiveDate || !effectiveSlot) return [];
    const meal = record.menu.meals.find((m) => m.date === effectiveDate && m.slot === effectiveSlot);
    if (!meal) return [];
    return meal.items
      .map((item) => {
        const batch = record.menu.batches.find((b) => b.id === item.batch_id);
        return batch ? (record.menu.snapshot.recipes[batch.recipe_id]?.name ?? batch.recipe_id) : null;
      })
      .filter((x): x is string => Boolean(x));
  }, [record, effectiveDate, effectiveSlot]);

  const add = async () => {
    if (!record || !effectiveDate || !effectiveSlot || busy) return;
    setBusy(true);
    try {
      await gateway.applyOp(record.id, { op: 'add', date: effectiveDate, slot: effectiveSlot, recipe_id: recipe.id, member_ids: who }, record.revision);
      toast(`«${recipe.name}» добавлено в меню`, { tone: 'success' });
      bump();
      onClose();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Добавить в меню"
      footer={
        loading ? undefined : record ? (
          <button className="btn primary" disabled={busy || !effectiveDate || !effectiveSlot || who.length === 0} onClick={() => void add()}>
            {busy ? 'Добавляем…' : 'Добавить'}
          </button>
        ) : (
          <Link className="btn primary" to="/menu" onClick={onClose}>
            Составить меню
          </Link>
        )
      }
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <Banner tone="error" icon="warn">
          {error}
        </Banner>
      ) : !record ? (
        <p className="muted">Меню ещё нет. Составьте его — тогда это блюдо можно будет добавить в любой день.</p>
      ) : (
        <div className="stack">
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">День</span>
            {weekCount > 1 && (
              <div className="chips" role="group" aria-label="Неделя">
                {Array.from({ length: weekCount }, (_, i) => (
                  <button key={i} type="button" className="chip small" aria-pressed={effectiveWeek === i} onClick={() => setWeek(i)}>
                    Неделя {i + 1}
                  </button>
                ))}
              </div>
            )}
            <div className="chips">
              {visibleDates.map((d) => (
                <Chip key={d} on={effectiveDate === d} onClick={() => setDate(d)}>
                  {humanDate(d, today)}
                </Chip>
              ))}
            </div>
          </div>
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">Приём пищи</span>
            <div className="chips">
              {slotOptions.map((s) => (
                <Chip key={s} on={effectiveSlot === s} onClick={() => setSlot(s)}>
                  {SLOT_NAMES[s] ?? s}
                </Chip>
              ))}
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {slotDishes.length > 0 ? `Уже в приёме: ${slotDishes.join(', ')}` : 'Сейчас приём пустой'}
            </p>
          </div>
          {members.length > 1 && (
            <div className="stack" style={{ ['--gap' as string]: '8px' }}>
              <span className="label">Для кого</span>
              <div className="chips">
                {members.map((m) => (
                  <button key={m.id} type="button" className="chip" aria-pressed={who.includes(m.id)} onClick={() => setWho((w) => (w.includes(m.id) ? w.filter((x) => x !== m.id) : [...w, m.id]))}>
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="muted small">Блюдо проверяется по запретам, технике и уровню готовки — неподходящее не добавится.</p>
        </div>
      )}
    </Sheet>
  );
}