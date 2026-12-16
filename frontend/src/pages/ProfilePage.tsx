import { useState } from 'react';
import { Link } from 'react-router-dom';
import { estimateEnergy, spiceTolerance } from '../engine';
import type { Member, NutrientTarget } from '../engine';
import { useApp, useLoad } from '../state/app';
import { loadChains } from '../data/geo';
import { foodSummary, kitchenSummary, menuSummary, shoppingSummary } from '../lib/settingsSummary';
import { NATIVE_BUILD } from '../lib/config';
import { Icon } from '../ui/icons';
import { Banner, Chip, Field, Loading, NumberInput, PageHead, Segmented, Sheet, Stepper } from '../ui/kit';
import { macroError, rangeError, vitaminTargetError } from '../lib/numbers';
import { ProductPicker } from '../ui/ProductPicker';
import { storedTextScale, storedTheme } from '../lib/theme';
import type { ThemeChoice } from '../lib/theme';
import { bmiLabel, macroEnergyShare, macroPresetGrams, num, plural, rub } from '../lib/format';
import { QUICK_EXCLUSIONS, quickExclusionsActive, toggleQuickExclusion } from '../lib/recipes';
import { deviceTimeZone, TIMEZONES, timeZoneName } from '../lib/dates';
import type { IconName } from '../ui/icons';

const MORE_LINKS: { to: string; label: string; icon: IconName }[] = [
  { to: '/cooking', label: 'Готовка: что и когда готовить', icon: 'chef' },
  { to: '/favorites', label: 'Избранные рецепты', icon: 'heart' },
  { to: '/menu/history', label: 'История и избранные меню', icon: 'list' },
  { to: '/habits', label: 'Вода и привычки', icon: 'drop' },
  { to: '/articles', label: 'Статьи о питании', icon: 'leaf' },
  { to: '/about', label: 'О сервисе', icon: 'info' },
];

const THEME_NAMES: Record<ThemeChoice, string> = { system: 'Как в системе', light: 'Светлая тема', dark: 'Тёмная тема' };
const GOAL_SHORT: Record<NonNullable<Member['goal']>, string> = { maintain: 'поддержание', lose: 'снижение', gain: 'набор' };
const WATER_GOAL_PRESETS = [1500, 2000, 2500, 3000] as const;
const MACRO_RATIO_PRESETS: readonly { id: string; label: string; ratios: { p: number; f: number; c: number } }[] = [
  { id: 'balanced', label: '30/30/40 · баланс', ratios: { p: 30, f: 30, c: 40 } },
  { id: 'protein', label: '35/25/40 · больше белка', ratios: { p: 35, f: 25, c: 40 } },
];

function SettingsRow({ to, icon, title, value }: { to: string; icon: IconName; title: string; value: string }) {
  return (
    <Link to={to} className="settings-row">
      <span className="settings-icon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <span className="grow">
        <span className="settings-title">{title}</span>
        <span className="settings-value">{value}</span>
      </span>
      <Icon name="chevron" size={16} />
    </Link>
  );
}

export default function ProfilePage() {
  const { household, canWrite, catalog, gateway, user, reportError, toast, refreshHousehold } = useApp();
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  // Removal is confirmed first: undoing it would give the person a new id and detach them from the menu.
  const [removing, setRemoving] = useState<Member | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [householdName, setHouseholdName] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);
  const theme = storedTheme();
  const textScale = storedTextScale();
  const chains = useLoad(() => loadChains(), []);
  if (!household) return <Loading />;
  const chainName = household.store_chain_id ? (chains.data?.find((c) => c.id === household.store_chain_id)?.name ?? null) : null;
  const lookSummary = `${THEME_NAMES[theme]}${textScale === 'large' ? ' · крупный текст' : ''}`;
  const targetKcalSum = household.members.reduce(
    (s, m) => s + (m.portion_mode === 'target' && m.kcal_target ? m.kcal_target : 0),
    0,
  );
  const subtitle = `Участников: ${household.members.length}${targetKcalSum > 0 ? ` · цели: ${num(targetKcalSum)} ккал/день` : ''}`;

  const saveHouseholdName = async () => {
    const clean = householdName.trim();
    if (!clean || !canWrite || renamingBusy) return;
    setRenamingBusy(true);
    try {
      await gateway.updateHousehold({ name: clean });
      await refreshHousehold();
      setRenaming(false);
      toast('Название семьи обновлено', { tone: 'success' });
    } catch (e) {
      reportError(e);
    } finally {
      setRenamingBusy(false);
    }
  };

  const removeMember = async (m: Member) => {
    try {
      await gateway.deleteMember(m.id);
      setRemoving(null);
      await refreshHousehold();
      toast(`${m.name}: удалено из семьи.`, { tone: 'success' });
      // Focus goes to the heading of the list instead of being lost with the removed card.
      document.getElementById('members-title')?.focus();
    } catch (e) {
      reportError(e);
    }
  };

  return (
    <div className="stack medium" style={{ ['--gap' as string]: '18px' }}>
      <PageHead
        eyebrow={user ? user.email : 'Гостевой режим'}
        title={household.name}
        subtitle={subtitle}
        actions={
          canWrite ? (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setHouseholdName(household.name);
                setRenaming(true);
              }}
            >
              <Icon name="edit" size={16} /> Переименовать
            </button>
          ) : undefined
        }
      />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: изменять участников и настройки могут редактор и владелец семьи.
        </Banner>
      )}
      <section className="stack">
        <div className="section-title">
          <h2 id="members-title" tabIndex={-1}>
            Кто ест
          </h2>
          {canWrite && (
            <button className="btn small primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={16} /> Добавить
            </button>
          )}
        </div>
        <div className="grid member-grid">
          {household.members.map((m) => {
            const bans = m.restrictions.products.length + m.restrictions.categories.length + m.restrictions.allergens.length;
            const waterGoal = m.water_goal_ml ? num(m.water_goal_ml / 1000, 1) : null;
            const diets = (m.diet_types ?? [])
              .map((id) => catalog.reference.diet_types?.find((t) => t.id === id)?.name ?? id);
            const mt = m.portion_mode === 'target' ? m.macro_targets : null;
            const macroParts = mt
              ? [
                  mt.protein != null ? `Б ${num(mt.protein)}` : null,
                  mt.fat != null ? `Ж ${num(mt.fat)}` : null,
                  mt.carbs != null ? `У ${num(mt.carbs)}` : null,
                ].filter(Boolean)
              : [];
            return (
              <div key={m.id} className="card row" style={{ alignItems: 'flex-start' }}>
                <span className="brand-mark" style={{ width: 44, height: 44, borderRadius: 15, fontWeight: 750, fontSize: 18 }}>
                  {m.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="grow">
                  <h3>{m.name}</h3>
                  <p className="muted small">
                    {m.portion_mode === 'target' && m.kcal_target
                      ? `${num(m.kcal_target)} ккал/день${m.goal ? ` (${GOAL_SHORT[m.goal]})` : ''}`
                      : `порция ×${num(m.portion_factor, 2)}`}
                    {m.age !== null ? ` · ${m.age} ${plural(m.age, 'год', 'года', 'лет')}` : ''}
                    {waterGoal ? ` · вода ${waterGoal} л` : ''}
                    {bans > 0 ? ` · запретов: ${bans}` : ''}
                  </p>
                  {(diets.length > 0 || macroParts.length > 0) && (
                    <div className="row wrap" style={{ ['--gap' as string]: '4px', marginTop: 6 }}>
                      {diets.map((d) => (
                        <span key={d} className="badge green">
                          {d}
                        </span>
                      ))}
                      {macroParts.length > 0 && <span className="badge">{macroParts.join(' · ')} г</span>}
                    </div>
                  )}
                </div>
                {canWrite && (
                  <>
                    <button className="icon-btn small" onClick={() => setEditing(m)} aria-label={`Изменить: ${m.name}`}>
                      <Icon name="edit" size={18} />
                    </button>
                    {household.members.length > 1 && (
                      <button className="icon-btn small" onClick={() => setRemoving(m)} aria-label={`Удалить: ${m.name}`}>
                        <Icon name="trash" size={18} />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>
      <section className="stack" style={{ ['--gap' as string]: '10px' }} aria-labelledby="settings-title">
        <h2 id="settings-title">Настройки</h2>
        <nav className="card settings-list" aria-label="Настройки">
          <SettingsRow to="/settings/menu" icon="calendar" title="Меню" value={menuSummary(household)} />
          <SettingsRow to="/settings/kitchen" icon="chef" title="Готовка" value={kitchenSummary(household)} />
          <SettingsRow to="/settings/food" icon="leaf" title="Питание" value={foodSummary(household)} />
          <SettingsRow to="/settings/shopping" icon="cart" title="Покупки и цены" value={shoppingSummary(household, chainName, rub)} />
          <SettingsRow to="/pantry" icon="box" title="Что есть дома" value="Продукты и сроки годности — вычитаются из покупок" />
          <SettingsRow to="/account" icon={user ? 'shield' : 'user'} title={user ? 'Аккаунт' : 'Мои данные'} value={user ? user.email : 'Резервная копия и перенос на другое устройство'} />
          <SettingsRow to="/settings/look" icon={theme === 'dark' ? 'moon' : 'sun'} title="Оформление" value={lookSummary} />
          {NATIVE_BUILD && <SettingsRow to="/settings/app" icon="download" title="Обновления приложения" value="Проверка и установка новых версий" />}
        </nav>
        {canWrite && (
          <Link to="/start" className="card card-link row retake">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="list" size={20} />
            </span>
            <span className="grow">
              <strong>Пройти анкету заново</strong>
              <span className="muted small" style={{ display: 'block' }}>
                Ответьте на вопросы ещё раз — настройки и семья обновятся, и составится новое меню
              </span>
            </span>
            <Icon name="chevron" size={18} />
          </Link>
        )}
      </section>
      {/* On a phone the tab bar has five places; the rest of the app is reachable from here. */}
      <section className="stack" style={{ ['--gap' as string]: '10px' }} aria-labelledby="more-title">
        <h2 id="more-title">Ещё</h2>
        <nav className="card stack more-links" aria-label="Ещё разделы" style={{ ['--gap' as string]: '0px', padding: 6 }}>
          {MORE_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className="row more-link">
              <Icon name={l.icon} size={20} />
              <span className="grow">{l.label}</span>
              <Icon name="chevron" size={16} />
            </Link>
          ))}
        </nav>
      </section>
      {renaming && canWrite && (
        <Sheet
          open
          onClose={() => setRenaming(false)}
          title="Название семьи"
          footer={
            <button type="button" className="btn primary" disabled={renamingBusy || !householdName.trim()} onClick={() => void saveHouseholdName()}>
              Сохранить
            </button>
          }
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void saveHouseholdName();
            }}
          >
            <Field label="Название">
              <input className="input" maxLength={100} value={householdName} onChange={(e) => setHouseholdName(e.target.value)} data-autofocus />
            </Field>
          </form>
        </Sheet>
      )}
      {removing && (
        <Sheet
          open
          onClose={() => setRemoving(null)}
          title={`Удалить: ${removing.name}?`}
          footer={
            <>
              <button className="btn ghost" onClick={() => setRemoving(null)}>
                Отмена
              </button>
              <button className="btn danger" onClick={() => void removeMember(removing)}>
                Удалить
              </button>
            </>
          }
        >
          <p>Запреты, вкусы и порции этого человека перестанут учитываться в новых меню. В уже составленных меню его порции останутся (они помечены «удалённый участник») — чтобы убрать их, составьте меню заново.</p>
        </Sheet>
      )}
      {editing && (
        <MemberSheet
          member={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refreshHousehold();
          }}
        />
      )}
    </div>
  );
}

export function MemberSheet({ member, onClose, onSaved }: { member: Member | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { gateway, catalog, reportError, toast } = useApp();
  const [m, setM] = useState<Member>(
    member ?? {
      id: '',
      name: '',
      age: null,
      sex: null,
      height_cm: null,
      weight_kg: null,
      activity: null,
      goal: null,
      portion_mode: 'simple',
      portion_factor: 1,
      kcal_target: null,
      macro_targets: null,
      restrictions: { products: [], categories: [], allergens: [] },
      preferences: { liked_recipes: [], disliked_products: [], liked_products: [] },
      diet_types: [],
      spice_tolerance: 1,
      vitamin_targets_manual: null,
      water_goal_ml: 2000,
      timezone: deviceTimeZone(),
    },
  );
  const [spiceEdited, setSpiceEdited] = useState(member !== null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Member>(k: K, v: Member[K]) => setM((x) => ({ ...x, [k]: v }));
  const targetMode = m.portion_mode === 'target';
  const minor = m.age !== null && m.age !== undefined && m.age < 18;
  const vitamins = catalog.reference.nutrients.filter((n) => n.kind === 'vitamin');
  const manualVitamins = m.vitamin_targets_manual ?? [];
  const manualVitError = manualVitamins.map((t) => vitaminTargetError(t.value)).find(Boolean) ?? null;

  const macro = m.macro_targets ?? {};
  const setMacro = (field: 'protein' | 'fat' | 'carbs', v: number | null) => {
    const next = { protein: macro.protein ?? null, fat: macro.fat ?? null, carbs: macro.carbs ?? null, [field]: v };
    const hasAny = next.protein !== null || next.fat !== null || next.carbs !== null;
    set('macro_targets', hasAny ? next : null);
  };

  const getManualVit = (id: NutrientTarget['nutrient']) => manualVitamins.find((t) => t.nutrient === id)?.value ?? null;
  const setManualVit = (id: NutrientTarget['nutrient'], form: string, v: number | null) => {
    const rest = manualVitamins.filter((t) => t.nutrient !== id);
    const next = v === null ? rest : [...rest, { nutrient: id, value: v, form }];
    set('vitamin_targets_manual', next.length > 0 ? next : null);
  };

  const errors = {
    age: rangeError('age', m.age),
    height_cm: targetMode ? rangeError('height_cm', m.height_cm) : null,
    weight_kg: targetMode ? rangeError('weight_kg', m.weight_kg) : null,
    kcal_target: targetMode ? rangeError('kcal_target', m.kcal_target) : null,
    protein: targetMode ? macroError('Белки', macro.protein) : null,
    fat: targetMode ? macroError('Жиры', macro.fat) : null,
    carbs: targetMode ? macroError('Углеводы', macro.carbs) : null,
    vitamins: manualVitError,
    goal: targetMode && minor && m.goal === 'lose' ? 'Снижение веса не рассчитывается для детей и подростков.' : null,
    water_goal_ml: rangeError('water_goal_ml', m.water_goal_ml),
  };
  const invalid = Object.values(errors).some(Boolean);
  const bmi = !errors.height_cm && !errors.weight_kg ? bmiLabel(m.height_cm, m.weight_kg) : null;
  const estimate = estimateEnergy(m);
  const macroKcalBase = !errors.kcal_target && m.kcal_target ? m.kcal_target : estimate.kcal;
  const hasAnyMacro = macro.protein != null || macro.fat != null || macro.carbs != null;
  const macroSumKcal = hasAnyMacro ? Math.round((macro.protein ?? 0) * 4 + (macro.fat ?? 0) * 9 + (macro.carbs ?? 0) * 4) : 0;
  const macroShare = hasAnyMacro ? macroEnergyShare(macro.protein ?? 0, macro.fat ?? 0, macro.carbs ?? 0) : null;
  const active = quickExclusionsActive(m.restrictions);
  const save = async () => {
    setBusy(true);
    try {
      const { id, ...all } = m;
      const cleanMacro =
        targetMode && all.macro_targets && (all.macro_targets.protein != null || all.macro_targets.fat != null || all.macro_targets.carbs != null)
          ? {
              protein: all.macro_targets.protein ?? null,
              fat: all.macro_targets.fat ?? null,
              carbs: all.macro_targets.carbs ?? null,
            }
          : null;
      const cleanVits = all.vitamin_targets_manual && all.vitamin_targets_manual.length > 0 ? all.vitamin_targets_manual : null;
      const rest = targetMode
        ? { ...all, macro_targets: cleanMacro, vitamin_targets_manual: cleanVits }
        : {
            ...all,
            height_cm: rangeError('height_cm', all.height_cm) ? null : all.height_cm,
            weight_kg: rangeError('weight_kg', all.weight_kg) ? null : all.weight_kg,
            kcal_target: rangeError('kcal_target', all.kcal_target) ? null : all.kcal_target,
            macro_targets: null,
            vitamin_targets_manual: cleanVits,
            goal: minor && all.goal === 'lose' ? null : all.goal,
          };
      if (member) await gateway.updateMember(id, rest);
      else await gateway.addMember(rest);
      toast('Сохранено', { tone: 'success' });
      await onSaved();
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
      title={member ? member.name : 'Новый участник'}
      footer={
        <button className="btn primary" onClick={() => void save()} disabled={busy || !m.name.trim() || invalid}>
          Сохранить
        </button>
      }
    >
      <div className="stack">
        <Field label="Имя или псевдоним">
          <input className="input" value={m.name} maxLength={60} onChange={(e) => set('name', e.target.value)} data-autofocus />
        </Field>
        <div className="row wrap" style={{ alignItems: 'flex-start' }}>
          <Field label="Возраст" error={errors.age ?? undefined}>
            <NumberInput
              style={{ width: 110 }}
              value={m.age ?? null}
              invalid={!!errors.age}
              onChange={(v) =>
                setM((x) => ({
                  ...x,
                  age: v,
                  ...(member === null && !spiceEdited ? { spice_tolerance: v !== null && v < 18 ? 0 : 1 } : {}),
                }))
              }
            />
          </Field>
          <div className="field">
            <span>Пол</span>
            <Segmented label="Пол" value={m.sex ?? 'none'} onChange={(v) => set('sex', v === 'none' ? null : (v as 'male' | 'female'))} options={[{ value: 'none', label: '—' }, { value: 'female', label: 'Ж' }, { value: 'male', label: 'М' }]} />
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Порции</span>
          <Segmented label="Режим порций" value={m.portion_mode} onChange={(v) => set('portion_mode', v)} options={[{ value: 'simple', label: 'Простые порции' }, { value: 'target', label: 'По цели калорий' }]} />
          {m.portion_mode === 'simple' ? (
            <div className="row between">
              <span className="muted small">Размер порции без расчёта целей</span>
              <Stepper label="Размер порции" value={m.portion_factor} onChange={(v) => set('portion_factor', v)} min={0.25} max={3} step={0.25} format={(v) => `×${num(v, 2)}`} />
            </div>
          ) : (
            <div className="stack" style={{ ['--gap' as string]: '10px' }}>
              <div className="row wrap" style={{ alignItems: 'flex-end' }}>
                <Field label="Рост, см" error={errors.height_cm ?? undefined}>
                  <NumberInput decimal style={{ width: 110 }} value={m.height_cm ?? null} invalid={!!errors.height_cm} onChange={(v) => set('height_cm', v)} />
                </Field>
                <Field label="Вес, кг" error={errors.weight_kg ?? undefined}>
                  <NumberInput decimal style={{ width: 110 }} value={m.weight_kg ?? null} invalid={!!errors.weight_kg} onChange={(v) => set('weight_kg', v)} />
                </Field>
              </div>
              {bmi && (
                <p className="muted tiny" style={{ margin: 0 }}>
                  {bmi} (справочно)
                </p>
              )}
              <Field label="Активность">
                <select className="input" value={m.activity ?? ''} onChange={(e) => set('activity', (e.target.value || null) as Member['activity'])}>
                  <option value="">не указана</option>
                  <option value="low">низкая</option>
                  <option value="light">лёгкая</option>
                  <option value="moderate">умеренная</option>
                  <option value="high">высокая</option>
                  <option value="very_high">очень высокая</option>
                </select>
              </Field>
              <Field label="Цель" error={errors.goal ?? undefined}>
                <select className="input" value={m.goal ?? ''} aria-invalid={Boolean(errors.goal)} onChange={(e) => set('goal', (e.target.value || null) as Member['goal'])}>
                  <option value="">не указана</option>
                  <option value="maintain">поддержание</option>
                  <option value="lose" disabled={minor && m.goal !== 'lose'}>
                    снижение веса{minor ? ' (недоступно до 18 лет)' : ''}
                  </option>
                  <option value="gain">набор</option>
                </select>
              </Field>
              {/* The button stays outside the <label>: inside it would become part of the field's name. */}
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <Field label="Цель, ккал в день" error={errors.kcal_target ?? undefined}>
                  <NumberInput style={{ width: 130 }} value={m.kcal_target ?? null} invalid={!!errors.kcal_target} onChange={(v) => set('kcal_target', v)} />
                </Field>
                <button type="button" className="btn small" style={{ marginBottom: errors.kcal_target ? 24 : 4 }} disabled={!estimate.available} onClick={() => set('kcal_target', estimate.kcal)}>
                  Рассчитать
                </button>
              </div>
              <p className="muted tiny">Можно задать вручную. Расчёт — ориентир, а не медицинская рекомендация.</p>
              <p className="muted tiny">{estimate.available ? `Метод: ${estimate.method}. Ориентир: ${num(estimate.kcal ?? 0)} ккал.` : estimate.reason}</p>
              <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                <span className="label">Цели по БЖУ в день, г (необязательно)</span>
                <div className="row wrap" style={{ alignItems: 'flex-start' }}>
                  <Field label="Белки, г" error={errors.protein ?? undefined}>
                    <NumberInput decimal placeholder="—" style={{ width: 96 }} value={macro.protein ?? null} invalid={!!errors.protein} onChange={(v) => setMacro('protein', v)} />
                  </Field>
                  <Field label="Жиры, г" error={errors.fat ?? undefined}>
                    <NumberInput decimal placeholder="—" style={{ width: 96 }} value={macro.fat ?? null} invalid={!!errors.fat} onChange={(v) => setMacro('fat', v)} />
                  </Field>
                  <Field label="Углеводы, г" error={errors.carbs ?? undefined}>
                    <NumberInput decimal placeholder="—" style={{ width: 96 }} value={macro.carbs ?? null} invalid={!!errors.carbs} onChange={(v) => setMacro('carbs', v)} />
                  </Field>
                </div>
                <div className="chips" role="group" aria-label="Быстрый выбор БЖУ">
                  {MACRO_RATIO_PRESETS.map((preset) => {
                    const grams = macroPresetGrams(macroKcalBase, preset.ratios);
                    const isSelected = Boolean(grams && macro.protein === grams.protein && macro.fat === grams.fat && macro.carbs === grams.carbs);
                    return (
                      <button
                        type="button"
                        key={preset.id}
                        className="chip small"
                        disabled={!grams}
                        aria-pressed={isSelected}
                        onClick={() => grams && set('macro_targets', grams)}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  {hasAnyMacro && (
                    <button type="button" className="chip small" onClick={() => set('macro_targets', null)}>
                      Сбросить БЖУ
                    </button>
                  )}
                </div>
                {hasAnyMacro && macroSumKcal > 0 && (
                  <p className="muted tiny" style={{ margin: 0 }}>
                    Из БЖУ: ≈ {num(macroSumKcal)} ккал
                    {macroShare ? ` (${macroShare.proteinPct}% / ${macroShare.fatPct}% / ${macroShare.carbsPct}%)` : ''}
                  </p>
                )}
                <p className="muted tiny">При заполнении генератор подбирает блюда ближе к заданным граммам с учётом допуска БЖУ из настроек питания.</p>
              </div>
            </div>
          )}
        </div>
        <details className="disclosure" open={manualVitamins.length > 0}>
          <summary>Свои цели по витаминам в день{manualVitamins.length > 0 ? `: ${manualVitamins.length}` : ''}</summary>
          <div className="stack" style={{ marginTop: 10, ['--gap' as string]: '10px' }}>
            <p className="muted tiny">Оставьте поле пустым, чтобы брать значение из выбранного набора норм семьи. Форма совпадает с базой продуктов.</p>
            <div className="form-grid">
              {vitamins.map((n) => {
                const v = getManualVit(n.id as NutrientTarget['nutrient']);
                const err = vitaminTargetError(v);
                return (
                  <Field key={n.id} label={`${n.name}, ${n.form_name ?? n.unit}`} error={err ?? undefined}>
                    <NumberInput
                      decimal
                      placeholder="Из набора"
                      value={v}
                      invalid={!!err}
                      onChange={(val) => setManualVit(n.id as NutrientTarget['nutrient'], n.form, val)}
                    />
                  </Field>
                );
              })}
            </div>
            {manualVitamins.length > 0 && (
              <button type="button" className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set('vitamin_targets_manual', null)}>
                Сбросить свои цели по витаминам
              </button>
            )}
          </div>
        </details>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Тип питания (строгое правило)</span>
          <div className="chips">
            {(catalog.reference.diet_types ?? []).map((t) => {
              const on = (m.diet_types ?? []).includes(t.id);
              return (
                <Chip key={t.id} on={on} onClick={() => set('diet_types', on ? (m.diet_types ?? []).filter((x) => x !== t.id) : [...(m.diet_types ?? []), t.id])}>
                  {t.name}
                </Chip>
              );
            })}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Острота</span>
          <Segmented
            label="Острота"
            value={String(spiceTolerance(m))}
            onChange={(v) => {
              setSpiceEdited(true);
              set('spice_tolerance', Number(v));
            }}
            options={[
              { value: '0', label: 'Без остроты' },
              { value: '1', label: 'Немного' },
              { value: '2', label: 'Острое' },
            ]}
          />
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Нельзя (жёсткие запреты)</span>
          <div className="chips">
            {QUICK_EXCLUSIONS.map((q) => (
              <Chip key={q.id} tone="ban" on={active.has(q.id)} onClick={() => set('restrictions', toggleQuickExclusion(m.restrictions, q.id, !active.has(q.id)))}>
                {q.label}
              </Chip>
            ))}
          </div>
          <ProductPicker
            label="Запретить конкретный продукт"
            value={null}
            exclude={m.restrictions.products}
            onChange={(p) => set('restrictions', { ...m.restrictions, products: [...m.restrictions.products, p.id] })}
          />
          {m.restrictions.products.length > 0 && (
            <div className="chips">
              {m.restrictions.products.map((id) => (
                <Chip key={id} tone="ban" on onClick={() => set('restrictions', { ...m.restrictions, products: m.restrictions.products.filter((x) => x !== id) })}>
                  {catalog.products[id]?.name ?? id}
                </Chip>
              ))}
            </div>
          )}
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Люблю (такие блюда будут чаще)</span>
          <ProductPicker
            label="Добавить любимый продукт"
            value={null}
            exclude={m.preferences.liked_products ?? []}
            onChange={(p) => set('preferences', { ...m.preferences, liked_products: [...(m.preferences.liked_products ?? []), p.id], disliked_products: m.preferences.disliked_products.filter((x) => x !== p.id) })}
          />
          <div className="chips">
            {(m.preferences.liked_products ?? []).map((id) => (
              <Chip key={id} on onClick={() => set('preferences', { ...m.preferences, liked_products: (m.preferences.liked_products ?? []).filter((x) => x !== id) })}>
                {catalog.products[id]?.name ?? id}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Не люблю (влияет только на выбор)</span>
          <ProductPicker
            label="Добавить продукт"
            value={null}
            exclude={m.preferences.disliked_products}
            onChange={(p) => set('preferences', { ...m.preferences, disliked_products: [...m.preferences.disliked_products, p.id] })}
          />
          <div className="chips">
            {m.preferences.disliked_products.map((id) => (
              <Chip key={id} on onClick={() => set('preferences', { ...m.preferences, disliked_products: m.preferences.disliked_products.filter((x) => x !== id) })}>
                {catalog.products[id]?.name ?? id}
              </Chip>
            ))}
          </div>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <Field label="Вода в день, мл" error={errors.water_goal_ml ?? undefined}>
              <NumberInput style={{ width: 140 }} value={m.water_goal_ml ?? null} invalid={!!errors.water_goal_ml} onChange={(v) => set('water_goal_ml', v)} />
            </Field>
            <Field label="Часовой пояс">
              <select className="input" value={m.timezone ?? 'Europe/Moscow'} onChange={(e) => set('timezone', e.target.value)}>
                {[...new Set([m.timezone ?? 'Europe/Moscow', ...TIMEZONES.map(([tz]) => tz)])].map((tz) => (
                  <option key={tz} value={tz}>
                    {timeZoneName(tz)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="chips" role="group" aria-label="Быстрый выбор нормы воды">
            {WATER_GOAL_PRESETS.map((ml) => (
              <button
                type="button"
                key={ml}
                className="chip small"
                aria-pressed={m.water_goal_ml === ml}
                onClick={() => set('water_goal_ml', ml)}
              >
                {num(ml)} мл
              </button>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
