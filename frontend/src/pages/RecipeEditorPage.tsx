import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { availableDisplayUnits, recipeNutrition, toBase, UNIT_NAMES } from '../engine';
import type { Catalog, Ingredient, Recipe, RecipeUnit } from '../engine';
import { useApp } from '../state/app';
import { useFullCatalog } from '../state/catalog';
import { Icon } from '../ui/icons';
import { Banner, Chip, Empty, Field, Loading, NumberInput, PageHead, Segmented, Stepper, Switch } from '../ui/kit';
import { ProductPicker } from '../ui/ProductPicker';
import { macroEnergyShare, num } from '../lib/format';
import { CATEGORY_NAMES, SLOT_NAMES } from '../lib/recipes';
import { customRecipeErrors } from '../lib/recipeValidation';

const EQUIPMENT = ['stove', 'oven', 'microwave', 'multicooker', 'blender', 'airfryer'];
const TIME_PRESETS = [15, 30, 45, 60] as const;
const ACTIVE_TIME_PRESETS = [5, 10, 15, 20, 30] as const;

const SPICE_OPTIONS: { value: '0' | '1' | '2'; label: string }[] = [
  { value: '0', label: 'Не острое' },
  { value: '1', label: 'Немного' },
  { value: '2', label: 'Острое' },
];

type DraftIngredient = Omit<Ingredient, 'qty'> & { qty: number | null };

/** A private recipe: visible only to this household, used by the generator like any other. */
export default function RecipeEditorPage() {
  const { recipeId } = useParams();
  const { canWrite } = useApp();
  const { catalog, custom, loading } = useFullCatalog();
  if (!canWrite) {
    return (
      <Empty page icon="shield" title="Доступ «только просмотр»" action={<Link className="btn primary" to="/recipes">К рецептам</Link>}>
        Создавать и изменять свои рецепты могут редактор и владелец семьи.
      </Empty>
    );
  }
  if (recipeId) {
    const existing = custom.find((r) => r.id === recipeId);
    if (!existing) {
      if (loading) return <Loading />;
      return (
        <Empty page icon="book" title="Рецепт не найден" action={<Link className="btn primary" to="/recipes">К рецептам</Link>}>
          Изменять можно только свои рецепты.
        </Empty>
      );
    }
    return <Editor key={existing.id} initial={existing} catalog={catalog} />;
  }
  return <Editor initial={null} catalog={catalog} />;
}

function Editor({ initial, catalog }: { initial: Recipe | null; catalog: Catalog }) {
  const { gateway, reportError, toast } = useApp();
  const navigate = useNavigate();
  const method0 = initial?.methods[0];
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [category, setCategory] = useState(initial?.category ?? 'main');
  const [mealTypes, setMealTypes] = useState<string[]>(initial?.meal_types ?? ['lunch', 'dinner']);
  const [servings, setServings] = useState(initial?.servings ?? 2);
  const [yieldG, setYieldG] = useState<number | null>(initial?.yield_g ?? null);
  const [ingredients, setIngredients] = useState<DraftIngredient[]>(initial?.ingredients ?? []);
  const [equipment, setEquipment] = useState<string[]>(method0?.equipment ?? ['stove']);
  const [totalMin, setTotalMin] = useState<number | null>(method0?.total_min ?? 30);
  const [activeMin, setActiveMin] = useState<number | null>(method0?.active_min ?? 15);
  const [stepList, setStepList] = useState<string[]>(() => (method0?.steps?.length ? [...method0.steps] : ['']));
  const [containerOk, setContainerOk] = useState(initial?.container_ok ?? true);
  const [techniques, setTechniques] = useState<string[]>(initial?.techniques ?? []);
  const [spicy, setSpicy] = useState<number>(initial?.spicy ?? 0);
  const [kidFriendly, setKidFriendly] = useState(initial?.kid_friendly ?? false);
  const [busy, setBusy] = useState(false);
  // Errors are shown after the first attempt to save, not before the user has typed anything.
  const [attempted, setAttempted] = useState(false);

  const primaryMethod = {
    id: method0?.id ?? 'main',
    name: method0?.name ?? 'Основной способ',
    equipment,
    active_min: activeMin ?? Number.NaN,
    total_min: totalMin ?? Number.NaN,
    steps: stepList.map((s) => s.trim()).filter(Boolean),
  };

  const recipe: Recipe = {
    id: initial?.id ?? '',
    version: initial?.version ?? 1,
    name: name.trim(),
    description: description.trim(),
    category,
    meal_types: mealTypes,
    servings,
    yield_g: yieldG,
    ingredients: ingredients.map((i) => ({ ...i, qty: i.qty ?? 0 })),
    methods: [primaryMethod, ...(initial?.methods.slice(1) ?? [])],
    techniques: techniques.length ? techniques : null,
    diet_tags: initial?.diet_tags ?? [],
    container_ok: containerOk,
    tip: initial?.tip ?? null,
    storage: initial?.storage ?? null,
    image: null,
    source: 'user',
    visibility: 'private',
    cuisine: initial?.cuisine ?? null,
    spicy,
    // A spicy dish is never offered to children, whatever the switch says.
    kid_friendly: spicy === 0 && kidFriendly,
  };
  const errors = customRecipeErrors(recipe, catalog);
  const hasIngredientQty = ingredients.some((i) => i.qty !== null && Number.isFinite(i.qty) && i.qty > 0);
  const preview = hasIngredientQty && servings > 0 ? recipeNutrition(catalog, recipe, 1).perServing : null;
  const previewMacroShare = preview ? macroEnergyShare(preview.protein.value, preview.fat.value, preview.carbs.value) : null;
  const totalIngredientsMassG = ingredients.reduce((sum, ing) => {
    if (ing.qty === null || !Number.isFinite(ing.qty) || ing.qty <= 0) return sum;
    const p = catalog.products[ing.product];
    if (!p || p.base_unit !== 'g') return sum;
    const g = toBase(p, ing.qty, ing.unit);
    return g !== null && g > 0 ? sum + g : sum;
  }, 0);
  const roundedMassG = totalIngredientsMassG > 0 ? Math.round(totalIngredientsMassG) : null;
  const activeExceedsTotal = totalMin !== null && activeMin !== null && activeMin > totalMin;

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= stepList.length) return;
    setStepList((prev) => {
      const next = [...prev];
      const current = next[index] as string;
      next[index] = next[target] as string;
      next[target] = current;
      return next;
    });
  };

  const save = async (asCopy = false) => {
    setAttempted(true);
    if (errors.length > 0) return;
    setBusy(true);
    try {
      const payload = asCopy
        ? { ...recipe, id: '', version: 1, name: `${recipe.name} (копия)`.slice(0, 200) }
        : recipe;
      const saved = await gateway.saveCustomRecipe(payload);
      toast(asCopy ? 'Создана копия рецепта.' : initial ? 'Изменения сохранены.' : 'Рецепт сохранён. Он виден только вам.', { tone: 'success' });
      navigate(`/recipes/${saved.id}`);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack narrow" style={{ ['--gap' as string]: '16px' }}>
      <PageHead
        eyebrow="Мой рецепт"
        title={initial ? 'Изменить рецепт' : 'Новый рецепт'}
        subtitle="Собственные рецепты приватны и участвуют в подборе меню."
        actions={
          <Link className="btn ghost small" to={initial ? `/recipes/${initial.id}` : '/recipes'}>
            <Icon name="back" size={16} /> Назад
          </Link>
        }
      />
      <section className="card stack">
        <Field label="Название">
          <input className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} data-autofocus />
        </Field>
        <Field label="Коротко о блюде (необязательно)">
          <textarea className="input" rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label" id="editor-category">
            Категория
          </span>
          <div className="chips" role="group" aria-labelledby="editor-category">
            {Object.entries(CATEGORY_NAMES).map(([id, n]) => (
              <Chip key={id} on={category === id} onClick={() => setCategory(id)}>
                {n}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label" id="editor-slots">
            Подходит на
          </span>
          <div className="chips" role="group" aria-labelledby="editor-slots">
            {Object.entries(SLOT_NAMES).map(([id, n]) => (
              <Chip key={id} on={mealTypes.includes(id)} onClick={() => setMealTypes((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))}>
                {n}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field">
              <span>Порций</span>
              <Stepper label="Порции" value={servings} onChange={setServings} min={1} max={20} step={1} />
            </div>
            <Field label="Выход готового блюда, г" hint="Если не знаете — оставьте пустым">
              <NumberInput decimal value={yieldG} onChange={setYieldG} style={{ width: 160 }} />
            </Field>
          </div>
          {roundedMassG !== null && (
            <div className="row wrap" style={{ ['--gap' as string]: '8px', alignItems: 'center' }}>
              <span className="muted tiny">Масса продуктов ≈ {num(roundedMassG)} г</span>
              {yieldG !== roundedMassG && (
                <button type="button" className="chip small" onClick={() => setYieldG(roundedMassG)}>
                  Подставить {num(roundedMassG)} г
                </button>
              )}
            </div>
          )}
        </div>
        <div className="field">
          <span>Острота</span>
          <Segmented
            label="Острота"
            value={String(spicy) as '0' | '1' | '2'}
            onChange={(v) => {
              const next = Number(v);
              setSpicy(next);
              if (next > 0) setKidFriendly(false);
            }}
            options={SPICE_OPTIONS}
          />
        </div>
        <div style={spicy > 0 ? { opacity: 0.6, pointerEvents: 'none' } : undefined} aria-disabled={spicy > 0 || undefined}>
          <Switch
            checked={spicy === 0 && kidFriendly}
            onChange={(v) => {
              if (spicy === 0) setKidFriendly(v);
            }}
            label="Подходит детям"
            hint={spicy > 0 ? 'Острые блюда детям не подбираются.' : 'Привычный вкус, без сырой рыбы и мяса.'}
          />
        </div>
      </section>
      <section className="card stack">
        <h2>Ингредиенты{ingredients.length > 0 ? ` (${ingredients.length})` : ''}</h2>
        {ingredients.map((ing, i) => {
          const product = catalog.products[ing.product];
          const units = product ? [...new Set<RecipeUnit>(['g', ...availableDisplayUnits(product)])] : (['g'] as RecipeUnit[]);
          return (
            <div key={ing.product} className="row wrap">
              <strong className="grow">{product?.name ?? ing.product}</strong>
              <NumberInput
                decimal
                style={{ width: 100 }}
                aria-label={`Количество: ${product?.name ?? ing.product}`}
                value={ing.qty}
                onChange={(v) => setIngredients((l) => l.map((x, j) => (j === i ? { ...x, qty: v } : x)))}
              />
              <select className="input" style={{ width: 110 }} value={ing.unit} aria-label={`Единица: ${product?.name ?? ing.product}`} onChange={(e) => setIngredients((l) => l.map((x, j) => (j === i ? { ...x, unit: e.target.value as RecipeUnit } : x)))}>
                {units.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_NAMES[u]}
                  </option>
                ))}
              </select>
              <button type="button" className="icon-btn small" aria-label={`Убрать ингредиент: ${product?.name ?? ing.product}`} onClick={() => setIngredients((l) => l.filter((_, j) => j !== i))}>
                <Icon name="trash" size={16} />
              </button>
            </div>
          );
        })}
        <ProductPicker label="Добавить ингредиент" value={null} exclude={ingredients.map((i) => i.product)} onChange={(p) => setIngredients((l) => [...l, { product: p.id, qty: null, unit: p.base_unit === 'pcs' ? 'pcs' : p.base_unit === 'ml' ? 'ml' : 'g' }])} />
        <p className="muted tiny">Единицы предлагаются только те, для которых у продукта есть коэффициент (плотность, масса штуки или ложки).</p>
        {preview && (
          <div className="card soft stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="label">На 1 порцию (предварительно)</span>
            <div className="kbju">
              <div>
                <b>{num(preview.kcal.value)}</b>
                <small>ккал</small>
              </div>
              <div>
                <b>{num(preview.protein.value, 1)}</b>
                <small>белки, г</small>
              </div>
              <div>
                <b>{num(preview.fat.value, 1)}</b>
                <small>жиры, г</small>
              </div>
              <div>
                <b>{num(preview.carbs.value, 1)}</b>
                <small>углев., г</small>
              </div>
            </div>
            {previewMacroShare && (
              <p className="muted tiny" style={{ margin: 0 }}>
                Баланс ккал Б/Ж/У: {previewMacroShare.proteinPct}% / {previewMacroShare.fatPct}% / {previewMacroShare.carbsPct}%
              </p>
            )}
            {!preview.kcal.complete && <span className="muted tiny">Укажите граммовки всем продуктам для точного расчёта.</span>}
          </div>
        )}
      </section>
      <section className="card stack">
        <h2>Приготовление</h2>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label" id="editor-equipment">
            Техника
          </span>
          <div className="chips" role="group" aria-labelledby="editor-equipment">
            {EQUIPMENT.map((e) => (
              <Chip key={e} on={equipment.includes(e)} onClick={() => setEquipment((l) => (l.includes(e) ? l.filter((x) => x !== e) : [...l, e]))}>
                {catalog.reference.equipment.find((x) => x.id === e)?.name ?? e}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <div className="row wrap">
            <Field label="Всего, мин">
              <NumberInput style={{ width: 110 }} value={totalMin} onChange={setTotalMin} invalid={activeExceedsTotal} />
            </Field>
            <Field label="Активно, мин">
              <NumberInput style={{ width: 110 }} value={activeMin} onChange={setActiveMin} invalid={activeExceedsTotal} />
            </Field>
          </div>
          <div className="chips" role="group" aria-label="Быстрый выбор общего времени">
            {TIME_PRESETS.map((mins) => (
              <button
                type="button"
                key={mins}
                className="chip small"
                aria-pressed={totalMin === mins}
                onClick={() => {
                  setTotalMin(mins);
                  if (activeMin !== null && activeMin > mins) setActiveMin(mins);
                }}
              >
                {mins} мин
              </button>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Быстрый выбор активного времени">
            {ACTIVE_TIME_PRESETS.filter((mins) => totalMin === null || mins <= totalMin).map((mins) => (
              <button
                type="button"
                key={mins}
                className="chip small"
                aria-pressed={activeMin === mins}
                onClick={() => setActiveMin(mins)}
              >
                активно {mins} мин
              </button>
            ))}
          </div>
          {activeExceedsTotal && <p className="field-error" style={{ margin: 0 }}>Активное время не может быть больше общего.</p>}
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Шаги приготовления ({stepList.length})</span>
          {stepList.map((text, idx) => (
            <div key={idx} className="step-row">
              <span className="badge step-num">{idx + 1}</span>
              <textarea
                className="input"
                rows={2}
                aria-label={`Шаг ${idx + 1}`}
                placeholder={idx === 0 ? 'Например: нарежьте овощи и поставьте бульон на средний огонь…' : 'Следующий шаг…'}
                value={text}
                onChange={(e) => setStepList((prev) => prev.map((s, j) => (j === idx ? e.target.value : s)))}
              />
              <div className="step-actions">
                <button type="button" className="icon-btn small" disabled={idx === 0} onClick={() => moveStep(idx, -1)} aria-label={`Шаг ${idx + 1} вверх`} title="Выше">
                  <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}>
                    <Icon name="down" size={16} />
                  </span>
                </button>
                <button type="button" className="icon-btn small" disabled={idx === stepList.length - 1} onClick={() => moveStep(idx, 1)} aria-label={`Шаг ${idx + 1} вниз`} title="Ниже">
                  <Icon name="down" size={16} />
                </button>
                <button type="button" className="icon-btn small" disabled={stepList.length <= 1} onClick={() => setStepList((prev) => prev.filter((_, j) => j !== idx))} aria-label={`Удалить шаг ${idx + 1}`} title="Удалить шаг">
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </div>
          ))}
          <div>
            <button type="button" className="btn small ghost" onClick={() => setStepList((prev) => [...prev, ''])}>
              <Icon name="plus" size={16} /> Добавить шаг
            </button>
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label" id="editor-techniques">
            Кулинарные приёмы (определяют уровень сложности)
          </span>
          <div className="chips" role="group" aria-labelledby="editor-techniques">
            {catalog.reference.techniques.map((t) => (
              <Chip key={t.id} on={techniques.includes(t.id)} onClick={() => setTechniques((l) => (l.includes(t.id) ? l.filter((x) => x !== t.id) : [...l, t.id]))}>
                {t.name}
              </Chip>
            ))}
          </div>
          <p className="muted tiny">Без отмеченных приёмов сложность считается непроверенной, и рецепт не попадёт в меню начинающего.</p>
        </div>
        <Switch checked={containerOk} onChange={setContainerOk} label="Подходит для обеда в контейнере" />
      </section>
      {attempted && errors.length > 0 && (
        <Banner tone="warn" icon="warn">
          {errors.join(' ')}
        </Banner>
      )}
      <div className="stack" style={{ ['--gap' as string]: '8px' }}>
        <div className="row wrap" style={{ ['--gap' as string]: '10px' }}>
          <button type="button" className="btn primary big grow" disabled={busy} onClick={() => void save(false)}>
            {initial ? 'Сохранить изменения' : 'Сохранить рецепт'}
          </button>
          {initial && (
            <button type="button" className="btn ghost big" disabled={busy} onClick={() => void save(true)}>
              <Icon name="copy" size={18} /> Сохранить как копию
            </button>
          )}
        </div>
        {!attempted && errors.length > 0 && (
          <p className="muted tiny" style={{ margin: 0 }}>
            Для сохранения: {errors.join(' ')}
          </p>
        )}
      </div>
    </div>
  );
}
