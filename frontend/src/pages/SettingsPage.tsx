import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import type { PlanSettings } from '../engine';
import type { HouseholdSettings, OwnPrice } from '../data/types';
import { loadChains } from '../data/geo';
import { parsePriceImport } from '../data/priceImport';
import { CityChooser } from '../ui/CityChooser';
import { useApp, useLoad } from '../state/app';
import { Icon } from '../ui/icons';
import { Banner, Chip, Field, Loading, NumberInput, PageHead, Segmented, Sheet, Switch } from '../ui/kit';
import { PriceSheet } from '../ui/PriceSheet';
import { dayMonth, deviceTimeZone, localDate } from '../lib/dates';
import { num, plural, rub } from '../lib/format';
import { budgetError, macroToleranceError } from '../lib/numbers';
import { normalizeSearch } from '../lib/shopping';
import { SLOT_NAMES } from '../lib/recipes';
import { fetchPriceSourcesStatus } from '../data/prices';
import type { PriceSourceStatus } from '../data/prices';
import { NATIVE_BUILD } from '../lib/config';
import {
  LOOK_CHANGE_EVENT,
  applyPalette,
  applyReducedMotion,
  applyTextScale,
  applyTheme,
  storedPalette,
  storedReducedMotion,
  storedTextScale,
  storedTheme,
} from '../lib/theme';
import type { PaletteChoice, TextScaleChoice, ThemeChoice } from '../lib/theme';

const PRICE_UNITS: Record<string, string> = { g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.' };
/** «за 900 г», «за 1 кг» */
const pricePer = (size: number, unit: string) => `за ${num(size, 3)} ${PRICE_UNITS[unit] ?? unit}`;
const BUDGET_PRESETS = [3000, 5000, 7000, 10000, 15000] as const;

// Android app only (not part of the web builds).
const AppUpdatesSection = NATIVE_BUILD ? lazy(() => import('../native/AppUpdatesSection')) : null;

const SLOT_ORDER = Object.keys(SLOT_NAMES);

const EQUIPMENT = [
  ['stove', 'Плита'],
  ['oven', 'Духовка'],
  ['microwave', 'Микроволновка'],
  ['multicooker', 'Мультиварка'],
  ['blender', 'Блендер'],
  ['airfryer', 'Аэрогриль'],
] as const;
const WEEK = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const KIND_NAMES: Record<string, string> = { manual: 'вручную', receipt: 'чек', community: 'пользователи Foodo', scraped: 'сайт сети', rosstat: 'Росстат, средняя цена (оценка)' };

/** The short settings screens reached from the profile; each one shows a single topic. */
export const SETTINGS_SECTIONS = ['menu', 'kitchen', 'food', 'shopping', 'look', 'app'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const SECTION_TITLES: Record<SettingsSection, { title: string; subtitle: string }> = {
  menu: { title: 'Меню', subtitle: 'Сколько раз в день едите, на сколько дней составлять меню и можно ли повторять блюда.' },
  kitchen: { title: 'Готовка', subtitle: 'Насколько сложные блюда предлагать, что есть на кухне и сколько времени готовить.' },
  food: { title: 'Питание', subtitle: 'Какие блюда чаще попадают в меню. Запреты и аллергены задаются у каждого человека в семье.' },
  shopping: { title: 'Покупки и цены', subtitle: 'Город и магазин для цен, бюджет на покупки и свои цены.' },
  look: { title: 'Оформление', subtitle: 'Тема, цветовая палитра, крупный текст и плавность интерфейса.' },
  app: { title: 'Обновления приложения', subtitle: 'Новые версии приложения для Android.' },
};

const SECTION_TABS: { id: SettingsSection; label: string }[] = [
  { id: 'menu', label: 'Меню' },
  { id: 'kitchen', label: 'Готовка' },
  { id: 'food', label: 'Питание' },
  { id: 'shopping', label: 'Покупки и цены' },
  { id: 'look', label: 'Оформление' },
  ...(AppUpdatesSection ? [{ id: 'app' as const, label: 'Приложение' }] : []),
];

// Older links (#store, #budget, #prices, #app-updates) lead to the screen that now holds them.
const HASH_SECTIONS: Record<string, SettingsSection> = { store: 'shopping', budget: 'shopping', prices: 'shopping', 'app-updates': 'app' };

const THEME_CARDS: { value: ThemeChoice; title: string; subtitle: string; preview: 'system' | 'light' | 'dark' }[] = [
  { value: 'system', title: 'Как в системе', subtitle: 'Подстраивается под устройство', preview: 'system' },
  { value: 'light', title: 'Светлая', subtitle: 'Архивный пергамент, шалфей и шафран', preview: 'light' },
  { value: 'dark', title: 'Тёмная', subtitle: 'Дымчатый антрацит, травяной зелёный и шафран', preview: 'dark' },
];

const PALETTE_CARDS: { value: PaletteChoice; title: string; subtitle: string }[] = [
  { value: 'sage', title: 'Шалфей и очаг', subtitle: 'Пергамент, глубокий зелёный и шафран' },
  { value: 'berry', title: 'Инжир и мёд', subtitle: 'Винно-сливовый инжир и тёплый янтарь' },
  { value: 'terracotta', title: 'Тоскана и олива', subtitle: 'Печёная терракота и олива' },
];

export default function SettingsPage() {
  const { section } = useParams();
  const location = useLocation();
  if (!section || !(SETTINGS_SECTIONS as readonly string[]).includes(section) || (section === 'app' && !AppUpdatesSection)) {
    const target = HASH_SECTIONS[location.hash.slice(1)];
    return <Navigate to={target ? `/settings/${target}${location.search}${location.hash}` : '/profile'} replace />;
  }
  return <SettingsScreen section={section as SettingsSection} />;
}

function SettingsScreen({ section }: { section: SettingsSection }) {
  const { household, canWrite, gateway, catalog, refreshHousehold, reportError, toast } = useApp();
  const location = useLocation();
  const [settings, setSettings] = useState<HouseholdSettings | null>(household?.settings ?? null);
  const [macroTol, setMacroTol] = useState<number | null>(household?.settings?.plan?.tolerances?.macro_pct ?? 20);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme());
  const [palette, setPalette] = useState<PaletteChoice>(storedPalette());
  const [textScale, setTextScale] = useState<TextScaleChoice>(storedTextScale());
  const [reducedMotion, setReducedMotion] = useState<boolean>(storedReducedMotion());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<HouseholdSettings | null>(null);
  const pendingBudgetRef = useRef<(() => number | null | undefined) | null>(null);
  const unmountedRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const gatewayRef = useRef(gateway);
  gatewayRef.current = gateway;
  const canWriteRef = useRef(canWrite);
  canWriteRef.current = canWrite;
  const refreshRef = useRef(refreshHousehold);
  refreshRef.current = refreshHousehold;
  const reportRef = useRef(reportError);
  reportRef.current = reportError;

  useEffect(() => {
    const syncLook = () => {
      setTheme(storedTheme());
      setPalette(storedPalette());
      setTextScale(storedTextScale());
      setReducedMotion(storedReducedMotion());
    };
    window.addEventListener(LOOK_CHANGE_EVENT, syncLook);
    return () => window.removeEventListener(LOOK_CHANGE_EVENT, syncLook);
  }, []);

  useEffect(() => {
    if (household && !settings) {
      setSettings(household.settings);
      setMacroTol(household.settings.plan.tolerances?.macro_pct ?? 20);
    }
  }, [household, settings]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (!canWriteRef.current) {
        pendingRef.current = null;
        pendingBudgetRef.current = null;
        return;
      }
      let payload = pendingRef.current;
      const draftLimit = pendingBudgetRef.current?.();
      pendingBudgetRef.current = null;
      if (draftLimit !== undefined) {
        const base = payload ?? settingsRef.current;
        if (base && draftLimit !== base.plan.budget.limit_kop) {
          payload = { ...base, plan: { ...base.plan, budget: { ...base.plan.budget, limit_kop: draftLimit } } };
        }
      }
      pendingRef.current = null;
      if (payload) {
        void gatewayRef.current.updateHousehold({ settings: payload }).then(() => refreshRef.current()).catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (!location.hash) return;
    setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }, [location.hash]);

  if (!household || !settings) return <Loading />;
  const plan = settings.plan;

  // Autosave: changes are sent shortly after the last edit; «Сохранено» appears only after success.
  const update = (next: HouseholdSettings) => {
    if (!canWrite) return;
    setSettings(next);
    pendingRef.current = next;
    setStatus('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const payload = pendingRef.current;
      timer.current = null;
      pendingRef.current = null;
      if (!payload) return;
      try {
        await gatewayRef.current.updateHousehold({ settings: payload });
        await refreshRef.current();
        if (!unmountedRef.current) setStatus('saved');
      } catch (e) {
        if (!unmountedRef.current) {
          setStatus('error');
          reportRef.current(e);
        }
      }
    }, 600);
  };
  const setPlan = (p: Partial<PlanSettings>) => update({ ...settings, plan: { ...plan, ...p } });
  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const sortSlots = (list: string[]) => [...list].sort((a, b) => SLOT_ORDER.indexOf(a) - SLOT_ORDER.indexOf(b));
  const head = SECTION_TITLES[section];
  const autosaves = section === 'menu' || section === 'kitchen' || section === 'food' || section === 'shopping';
  const macroTolErr = macroToleranceError(macroTol);
  const lookCustomized = theme !== 'system' || palette !== 'sage' || textScale !== 'normal' || reducedMotion;

  const toggleSlotMember = (slot: string, memberId: string) => {
    const allIds = household.members.map((m) => m.id);
    const current = settings.slot_members?.[slot] ?? allIds;
    const nextList = current.includes(memberId) ? current.filter((x) => x !== memberId) : allIds.filter((id) => current.includes(id) || id === memberId);
    if (nextList.length === 0) {
      toast('В приёме пищи должен остаться хотя бы один участник');
      return;
    }
    const nextMap: Record<string, string[]> = { ...(settings.slot_members ?? {}) };
    if (nextList.length === allIds.length) delete nextMap[slot];
    else nextMap[slot] = nextList;
    update({ ...settings, slot_members: Object.keys(nextMap).length > 0 ? nextMap : null });
  };

  return (
    <div className="stack narrow" style={{ ['--gap' as string]: '16px' }}>
      <Link to="/profile" className="btn ghost small" style={{ alignSelf: 'flex-start' }}>
        <Icon name="back" size={16} /> Профиль
      </Link>
      <nav className="settings-tabs" aria-label="Разделы настроек">
        {SECTION_TABS.map((tab) => (
          <Link key={tab.id} to={`/settings/${tab.id}`} className="settings-tab" aria-current={section === tab.id ? 'page' : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      <PageHead
        eyebrow="Настройки"
        title={head.title}
        subtitle={head.subtitle}
        actions={
          autosaves ? (
            !canWrite ? (
              <span className="badge" role="status">
                Только просмотр
              </span>
            ) : (
              <span className={`badge ${status === 'saved' ? 'green' : status === 'error' ? 'orange' : ''}`} role="status">
                {status === 'saving' ? 'Сохраняем…' : status === 'saved' ? 'Сохранено' : status === 'error' ? 'Не сохранено' : 'Сохраняется само'}
              </span>
            )
          ) : undefined
        }
      />
      {!canWrite && autosaves && (
        <Banner icon="info">
          Доступ «только просмотр»: менять настройки семьи могут редактор и владелец.
        </Banner>
      )}

      {section === 'menu' && (
        <fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="visually-hidden">{head.title}</legend>
          <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <section className="card stack">
            <h2 className="h3">Когда вы едите</h2>
            <div className="chips">
              {Object.entries(SLOT_NAMES).map(([id, name]) => (
                <Chip key={id} on={settings.slots.includes(id)} onClick={() =>
                    settings.slots.length > 1 || !settings.slots.includes(id)
                      ? update({ ...settings, slots: sortSlots(toggleIn(settings.slots, id)) })
                      : toast('Нужен хотя бы один приём пищи')
                  }>
                  {name}
                </Chip>
              ))}
            </div>
          </section>
          {household.members.length > 1 && (
            <section className="card stack">
              <h2 className="h3">Кто какие приёмы пищи ест</h2>
              <p className="muted small">По умолчанию в каждом приёме участвуют все. Снимите отметку, если кто-то не завтракает или не обедает дома.</p>
              <div className="stack" style={{ ['--gap' as string]: '12px' }}>
                {settings.slots.map((slot) => {
                  const activeIds = settings.slot_members?.[slot] ?? household.members.map((m) => m.id);
                  return (
                    <div key={slot} className="stack" style={{ ['--gap' as string]: '6px' }}>
                      <span className="label">{SLOT_NAMES[slot]}</span>
                      <div className="chips">
                        {household.members.map((m) => (
                          <Chip key={m.id} on={activeIds.includes(m.id)} onClick={() => toggleSlotMember(slot, m.id)}>
                            {m.name}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          <section className="card stack">
            <h2 className="h3">На сколько дней составлять меню</h2>
            <div className="chips">
              {[3, 7, 14, 28].map((d) => (
                <Chip key={d} on={settings.days === d} onClick={() => update({ ...settings, days: d })}>
                  {d === 7 ? 'неделя' : d === 14 ? '2 недели' : d === 28 ? '4 недели' : `${d} дня`}
                </Chip>
              ))}
            </div>
            <p className="muted small">Это значение для кнопки «Новое меню»; при составлении его можно поменять.</p>
          </section>
          <section className="card stack">
            <h2 className="h3">Повторять ли блюда</h2>
            <Segmented
              label="Повторы блюд"
              value={plan.repeat.mode}
              onChange={(v) => setPlan({ repeat: { ...plan.repeat, mode: v } })}
              options={[
                { value: 'unique', label: 'Каждый день новое' },
                { value: 'allow', label: 'Можно повторять' },
                { value: 'batch', label: 'Готовлю на 2–3 дня' },
              ]}
            />
            <p className="muted small">
              {plan.repeat.mode === 'unique'
                ? 'Одно и то же блюдо не встретится дважды за всё меню. Если рецептов не хватит, мы скажем об этом, а не добавим повторы сами.'
                : plan.repeat.mode === 'allow'
                  ? 'Понравившиеся блюда могут вернуться, но не чаще заданного.'
                  : 'Вы готовите сразу большую кастрюлю, и она идёт на несколько обедов или ужинов. Продукты покупаются один раз на всю партию.'}
            </p>
            {plan.repeat.mode !== 'unique' && (
              <div className="form-grid">
                <Field label="Одно блюдо — не больше, раз за меню">
                  <select className="input" value={plan.repeat.max_uses} onChange={(e) => setPlan({ repeat: { ...plan.repeat, max_uses: Number(e.target.value) } })}>
                    {[1, 2, 3, 4, 5, 7].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Между повторами, дней">
                  <select className="input" value={plan.repeat.min_gap_days} onChange={(e) => setPlan({ repeat: { ...plan.repeat, min_gap_days: Number(e.target.value) } })}>
                    {[0, 1, 2, 3, 5, 7].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            {plan.repeat.mode === 'batch' && (
              <div className="stack" style={{ ['--gap' as string]: '8px' }}>
                <span className="label">В какие дни готовите</span>
                <div className="chips">
                  {WEEK.map((d, i) => (
                    <Chip key={d} on={plan.repeat.cook_days.includes(i + 1)} onClick={() => setPlan({ repeat: { ...plan.repeat, cook_days: toggleIn(plan.repeat.cook_days, i + 1) } })}>
                      {d}
                    </Chip>
                  ))}
                </div>
                <Field label="Одну кастрюлю едим не дольше, дней">
                  <select className="input" value={plan.repeat.batch_days} onChange={(e) => setPlan({ repeat: { ...plan.repeat, batch_days: Number(e.target.value) } })}>
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="muted small">Сроки хранения у рецептов не проверены — ориентируйтесь на свои правила хранения.</p>
              </div>
            )}
          </section>
          {settings.slots.includes('lunch') && (
            <section className="card stack">
              <h2 className="h3">Обед с собой</h2>
              <p className="muted small">В отмеченные дни на обед подберём блюда, которые удобно взять в контейнере: без супов и того, что плохо переносит дорогу.</p>
              <div className="chips">
                {WEEK.map((d, i) => (
                  <Chip key={d} on={plan.container_days.includes(i + 1)} onClick={() => setPlan({ container_days: toggleIn(plan.container_days, i + 1) })}>
                    {d}
                  </Chip>
                ))}
              </div>
            </section>
          )}
          </div>
        </fieldset>
      )}

      {section === 'kitchen' && (
        <fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="visually-hidden">{head.title}</legend>
          <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <section className="card stack">
            <h2 className="h3">Как хорошо вы готовите</h2>
            <Segmented label="Уровень готовки" value={plan.skill} onChange={(v) => setPlan({ skill: v })} options={[{ value: 'beginner', label: 'Начинаю' }, { value: 'confident', label: 'Уверенно' }, { value: 'any', label: 'Умею всё' }]} />
            <p className="muted small">
              {plan.skill === 'beginner' ? 'Только простое: сварить, потушить, запечь, нарезать. Блюда, сложность которых мы не проверили, не предлагаются.' : plan.skill === 'confident' ? 'Обычные домашние блюда: ещё оладьи, котлеты, соусы.' : 'Все рецепты, включая дрожжевое тесто и блюда, сложность которых не проверена.'}
            </p>
          </section>
          <section className="card stack">
            <h2 className="h3">Что есть на кухне</h2>
            <div className="chips">
              {EQUIPMENT.map(([id, name]) => (
                <Chip key={id} on={plan.equipment.includes(id)} onClick={() => setPlan({ equipment: toggleIn(plan.equipment, id) })}>
                  {name}
                </Chip>
              ))}
            </div>
            <p className="muted small">Блюда без нагрева доступны всегда. Если рецепт можно приготовить на вашей технике другим способом (например, в аэрогриле вместо духовки), покажем шаги и время для неё.</p>
          </section>
          <section className="card stack">
            <h2 className="h3">Сколько времени готовить</h2>
            <span className="label">В будни</span>
            <div className="chips">
              {[null, 20, 30, 45, 60, 90].map((t) => (
                <Chip
                  key={String(t)}
                  on={plan.max_total_min === t}
                  onClick={() => {
                    const sameWeekend = plan.max_total_min_weekend === undefined || plan.max_total_min_weekend === plan.max_total_min;
                    setPlan(sameWeekend ? { max_total_min: t, max_total_min_weekend: t } : { max_total_min: t });
                  }}
                >
                  {t === null ? 'Сколько нужно' : `до ${t} мин`}
                </Chip>
              ))}
            </div>
            <span className="label">В субботу и воскресенье</span>
            <div className="chips">
              <Chip on={plan.max_total_min_weekend === undefined || plan.max_total_min_weekend === plan.max_total_min} onClick={() => setPlan({ max_total_min_weekend: plan.max_total_min })}>
                Как в будни
              </Chip>
              {[null, 30, 45, 60, 90, 120].map((t) => (
                <Chip key={String(t)} on={plan.max_total_min_weekend !== undefined && plan.max_total_min_weekend !== plan.max_total_min && plan.max_total_min_weekend === t} onClick={() => setPlan({ max_total_min_weekend: t })}>
                  {t === null ? 'Сколько нужно' : `до ${t} мин`}
                </Chip>
              ))}
            </div>
            <p className="muted small">Считается всё время блюда, вместе с тушением и запеканием.</p>
          </section>
          </div>
        </fieldset>
      )}

      {section === 'food' && (
        <fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="visually-hidden">{head.title}</legend>
          <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <section className="card stack">
            <h2 className="h3">Как вы питаетесь</h2>
            <Segmented
              label="Режим питания"
              value={plan.diet_mode}
              onChange={(v) => setPlan({ diet_mode: v })}
              options={[
                { value: 'regular', label: 'Обычно' },
                { value: 'balanced', label: 'ПП' },
                { value: 'high_protein', label: 'Больше белка' },
              ]}
            />
            <p className="muted small">
              {plan.diet_mode === 'balanced'
                ? 'Правильное питание: чаще крупы, овощи, рыба, бобовые и нежирное мясо; реже жареное, сладкое и белая мука. Это предпочтение, а не диета.'
                : plan.diet_mode === 'high_protein'
                  ? 'Чаще нежирное мясо, птица, рыба, творог и бобовые; реже сладкое и белая мука. Порции те же — меняется только выбор блюд.'
                  : 'Без особых правил: учитываются запреты, вкусы, разнообразие и время.'}
            </p>
          </section>
          <section className="card stack">
            <h2 className="h3">Любимые кухни</h2>
            <p className="muted small">Блюда этих кухонь будут попадаться чаще. Не выбрано — любые.</p>
            <div className="chips">
              {(catalog.reference.cuisines ?? []).map((c) => (
                <Chip key={c.id} on={(plan.cuisines ?? []).includes(c.id)} onClick={() => setPlan({ cuisines: toggleIn(plan.cuisines ?? [], c.id) })}>
                  {c.name}
                </Chip>
              ))}
            </div>
          </section>
          <section className="card stack">
            <h2 className="h3">Витамины</h2>
            <Switch
              checked={plan.vitamins.enabled}
              onChange={(v) => setPlan({ vitamins: { ...plan.vitamins, enabled: v, target_set: plan.vitamins.target_set ?? 'mr-2.3.1.0253-21-adults' } })}
              label="Учитывать витамины"
              hint="Чаще блюда, которые добирают недостающие витамины A, C, D, E, B6, B12 и фолаты за всё меню"
            />
            {plan.vitamins.enabled && (
              <Field label="Нормы">
                <select
                  className="input"
                  value={plan.vitamins.demo ? 'demo-2026-10' : (plan.vitamins.target_set ?? '')}
                  onChange={(e) => setPlan({ vitamins: { enabled: true, target_set: e.target.value, demo: e.target.value === 'demo-2026-10' } })}
                >
                  <option value="mr-2.3.1.0253-21-adults">Взрослые, по МР 2.3.1.0253-21</option>
                  <option value="demo-2026-10">Демонстрация (условные значения, не нормы)</option>
                </select>
              </Field>
            )}
            {plan.vitamins.enabled && (
              <p className="muted small">Свои цели можно задать каждому человеку в семье. Если форма витамина в норме и в данных о продукте разная, мы не пересчитываем её и показываем это в отчёте.</p>
            )}
          </section>
          <section className="card stack">
            <h2 className="h3">Точность подбора по БЖУ</h2>
            <Field
              label="Допуск отклонения от целей по БЖУ, %"
              hint="От 1 до 80%, по умолчанию 20%. Работает для участников, у которых в профиле включён режим «По цели калорий» и заданы цели по белкам, жирам или углеводам."
              error={macroTolErr}
            >
              <NumberInput
                style={{ width: 120 }}
                value={macroTol}
                invalid={Boolean(macroTolErr)}
                onChange={(v) => {
                  setMacroTol(v);
                  if (v !== null && !macroToleranceError(v)) {
                    setPlan({ tolerances: { ...plan.tolerances, macro_pct: Math.round(v) } });
                  }
                }}
              />
            </Field>
          </section>
          </div>
        </fieldset>
      )}

      {section === 'shopping' && (
        <>
          <fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <legend className="visually-hidden">{head.title}</legend>
            <div className="stack" style={{ ['--gap' as string]: '16px' }}>
              <StoreSection />
              <BudgetSection
                plan={plan}
                setPlan={setPlan}
                registerDraftBudget={(fn) => {
                  pendingBudgetRef.current = fn;
                }}
                isParentUnmounted={() => unmountedRef.current}
              />
            </div>
          </fieldset>
          <PricesSection canWrite={canWrite} />
        </>
      )}

      {section === 'look' && (
        <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <section className="card stack">
            <h2 className="h3">Тема</h2>
            <div className="theme-preview-grid" role="group" aria-label="Выбор темы">
              {THEME_CARDS.map((card) => {
                const activeTheme = theme === card.value;
                return (
                  <button
                    key={card.value}
                    type="button"
                    className={`option-card theme-choice-card${activeTheme ? ' on' : ''}`}
                    aria-pressed={activeTheme}
                    onClick={() => {
                      setTheme(card.value);
                      applyTheme(card.value);
                    }}
                  >
                    <span className={`theme-swatch swatch-${card.preview}`} aria-hidden="true">
                      <span className="swatch-bar" />
                      <span className="swatch-pill" />
                    </span>
                    <span className="grow">
                      <span className="option-title">{card.title}</span>
                      <span className="option-text">{card.subtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="muted small">Настройки оформления сохраняются на этом устройстве.</p>
          </section>
          <section className="card stack">
            <h2 className="h3">Цветовая палитра</h2>
            <div className="palette-preview-grid" role="group" aria-label="Выбор палитры">
              {PALETTE_CARDS.map((card) => {
                const activePalette = palette === card.value;
                return (
                  <button
                    key={card.value}
                    type="button"
                    className={`option-card theme-choice-card${activePalette ? ' on' : ''}`}
                    aria-pressed={activePalette}
                    onClick={() => {
                      setPalette(card.value);
                      applyPalette(card.value);
                    }}
                  >
                    <span className={`palette-swatch swatch-palette-${card.value}`} aria-hidden="true">
                      <span className="palette-label-pill" />
                      <span className="palette-dot" />
                    </span>
                    <span className="grow">
                      <span className="option-title">{card.title}</span>
                      <span className="option-text">{card.subtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="muted small">Палитра задаёт акценты, графики и карточки — настройки сохраняются на этом устройстве.</p>
          </section>
          <section className="card stack">
            <h2 className="h3">Удобство чтения</h2>
            <Switch
              checked={textScale === 'large'}
              onChange={(on) => {
                const next: TextScaleChoice = on ? 'large' : 'normal';
                setTextScale(next);
                applyTextScale(next);
              }}
              label="Крупный текст"
              hint="Увеличивает шрифт на всех экранах — удобно на кухне и на небольшом экране"
            />
            <Switch
              checked={reducedMotion}
              onChange={(on) => {
                setReducedMotion(on);
                applyReducedMotion(on);
              }}
              label="Уменьшить анимацию"
              hint="Отключает плавные переходы и появление карточек"
            />
            {lookCustomized && (
              <div>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => {
                    setTheme('system');
                    applyTheme('system');
                    setPalette('sage');
                    applyPalette('sage');
                    setTextScale('normal');
                    applyTextScale('normal');
                    setReducedMotion(false);
                    applyReducedMotion(false);
                    toast('Настройки оформления сброшены');
                  }}
                >
                  Сбросить оформление
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {section === 'app' && AppUpdatesSection && (
        <Suspense fallback={<Loading />}>
          <AppUpdatesSection />
        </Suspense>
      )}
    </div>
  );
}

function StoreSection() {
  const { household, gateway, refreshHousehold, reportError, toast, user } = useApp();
  const save = async (patch: Parameters<typeof gateway.updateHousehold>[0], message: string) => {
    try {
      await gateway.updateHousehold(patch);
      await refreshHousehold();
      toast(message, { tone: 'success' });
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <section className="card stack" id="store">
      <h2 className="h3">Город и магазин</h2>
      <CityChooser
        cityId={household?.city?.id ?? null}
        chainId={household?.store_chain_id ?? null}
        onCity={(c) => save({ city_id: c.id }, `Город: ${c.name}`)}
        onChain={(ch) => save({ store_chain_id: ch?.id ?? null }, ch ? `Магазин: ${ch.name}` : 'Любой магазин')}
        onClear={() => save({ city_id: null, store_chain_id: null }, 'Город сброшен')}
      />
      <PriceSources />
      {user && (
        <Switch
          checked={household?.share_prices ?? false}
          onChange={(v) => void save({ share_prices: v }, v ? 'Ваши цены будут анонимно помогать другим' : 'Цены больше не передаются')}
          label="Делиться введёнными ценами анонимно"
          hint="Цена, сеть, город и дата без данных о вас — так другие видят медиану цен в своём городе"
        />
      )}
    </section>
  );
}

const CHAIN_LABELS: Record<string, string> = {
  rosstat: 'Росстат',
  magnit: 'Магнит',
  pyaterochka: 'Пятёрочка',
  perekrestok: 'Перекрёсток',
  lenta: 'Лента',
  auchan: 'Ашан',
  okey: 'О’КЕЙ',
  metro: 'METRO',
  dixy: 'Дикси',
  vkusvill: 'ВкусВилл',
  monetka: 'Монетка',
  globus: 'Глобус',
  spar: 'SPAR',
  maria_ra: 'Мария-Ра',
};

/** Where public prices come from and why a chain has none — read from the published status. */
function PriceSources() {
  const [sources, setSources] = useState<Record<string, PriceSourceStatus> | null>(null);
  useEffect(() => {
    void fetchPriceSourcesStatus().then(setSources);
  }, []);
  if (!sources) return null;
  const line = (s: PriceSourceStatus) => {
    if (s.collected === false) return s.reason ?? 'Цены не собираются.';
    if (s.ok) {
      const inCities = (s.cities ?? []).filter((c) => (c.products ?? 0) > 0).map((c) => c.city);
      const parts = [
        s.period ? `период ${s.period}` : null,
        s.regions && s.city_count ? `${s.regions} ${plural(s.regions, 'регион', 'региона', 'регионов')} и ${s.city_count} ${plural(s.city_count, 'город', 'города', 'городов')}` : null,
        s.city ? `магазин в городе ${s.city}` : null,
        inCities.length > 6 ? `магазины в ${inCities.length} городах` : inCities.length > 0 ? `магазины в городах: ${inCities.join(', ')}` : null,
        s.updated_at ? `обновлено ${dayMonth(s.updated_at.slice(0, 10))}` : null];
      return parts.filter(Boolean).join(', ');
    }
    return `Последний сбор не удался: ${s.error ?? 'причина неизвестна'}`;
  };
  return (
    <details className="disclosure">
      <summary>Откуда цены</summary>
      <ul className="stack small" style={{ ['--gap' as string]: '6px', paddingLeft: 18 }}>
        {Object.entries(sources).map(([id, s]) => (
          <li key={id}>
            <strong>{CHAIN_LABELS[id] ?? s.name ?? id}</strong>: {line(s)}
          </li>
        ))}
      </ul>
      <p className="muted tiny">Средние цены Росстата — оценка для региона или города, а не цена конкретного магазина. Свои цены всегда важнее.</p>
    </details>
  );
}

function BudgetSection({
  plan,
  setPlan,
  registerDraftBudget,
  isParentUnmounted,
}: {
  plan: PlanSettings;
  setPlan: (p: Partial<PlanSettings>) => void;
  registerDraftBudget: (fn: (() => number | null | undefined) | null) => void;
  isParentUnmounted: () => boolean;
}) {
  const { household } = useApp();
  const [value, setValue] = useState<number | null>(plan.budget.limit_kop !== null ? plan.budget.limit_kop / 100 : null);
  const error = budgetError(value);
  const valueRef = useRef(value);
  valueRef.current = value;
  const limitKopRef = useRef(plan.budget.limit_kop);
  limitKopRef.current = plan.budget.limit_kop;

  const commit = () => {
    if (error) return;
    // 0 ₽ means «no limit», the same as an empty field.
    const limit = value === null || value === 0 ? null : Math.round(value * 100);
    if (value === 0) setValue(null); // the field shows «Без лимита», not a puzzling «0»
    if (limit !== plan.budget.limit_kop) setPlan({ budget: { ...plan.budget, limit_kop: limit } });
  };
  const applyPreset = (presetRub: number | null) => {
    setValue(presetRub);
    const limit = presetRub === null || presetRub <= 0 ? null : Math.round(presetRub * 100);
    if (limit !== plan.budget.limit_kop) setPlan({ budget: { ...plan.budget, limit_kop: limit } });
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    registerDraftBudget(() => {
      const v = valueRef.current;
      if (budgetError(v)) return undefined;
      const limit = v === null || v === 0 ? null : Math.round(v * 100);
      return limit !== limitKopRef.current ? limit : undefined;
    });
    return () => {
      registerDraftBudget(null);
      if (!isParentUnmounted()) commitRef.current();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const memberCount = household?.members.length ?? 0;
  const daysCount = household?.settings.days ?? 0;
  const perPersonPerDay =
    value !== null && value > 0 && !error && memberCount > 0 && daysCount > 0
      ? Math.round(value / (memberCount * daysCount))
      : null;

  return (
    <section className="card stack" id="budget">
      <h2 className="h3">Бюджет</h2>
      <Field label="Сколько готовы потратить на всё меню, ₽" hint="На всю семью и все дни меню. Сравниваем с суммой на кассе (целые упаковки, с учётом того, что есть дома). Пусто — без лимита." error={error}>
        <NumberInput
          decimal
          placeholder="Без лимита"
          value={value}
          onChange={setValue}
          invalid={Boolean(error)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
              commit();
            }
          }}
        />
      </Field>
      <div className="chips" role="group" aria-label="Быстрый выбор бюджета">
        <Chip on={value === null} onClick={() => applyPreset(null)}>
          Без лимита
        </Chip>
        {BUDGET_PRESETS.map((p) => (
          <Chip key={p} on={value === p} onClick={() => applyPreset(p)}>
            {num(p)} ₽
          </Chip>
        ))}
      </div>
      {perPersonPerDay !== null && (
        <p className="muted tiny" style={{ margin: 0 }}>
          Ориентир: ≈ {num(perPersonPerDay)} ₽ на человека в день (на {daysCount} {plural(daysCount, 'день', 'дня', 'дней')}).
        </p>
      )}
      <p className="muted small">Если известны не все цены, напишем «Бюджет не подтверждён», а не «укладывается».</p>
    </section>
  );
}

function PricesSection({ canWrite }: { canWrite: boolean }) {
  const { gateway, catalog, reportError, toast, household } = useApp();
  const location = useLocation();
  const prefill = new URLSearchParams(location.search).get('price');
  const { data, reload } = useLoad(() => gateway.listPrices(), [gateway, household?.store_chain_id, household?.city?.id]);
  const [open, setOpen] = useState(Boolean(prefill) && canWrite);
  const [editingPrice, setEditingPrice] = useState<OwnPrice | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [priceQuery, setPriceQuery] = useState('');
  const chainsLoad = useLoad(() => loadChains(), []);
  const chainNames = useMemo(() => new Map((chainsLoad.data ?? []).map((c) => [c.id, c.name])), [chainsLoad.data]);
  const own = data?.own ?? [];
  const publicEntries = (data?.profile.entries ?? []).filter((e) => e.kind && !['manual', 'receipt'].includes(e.kind));
  const pq = normalizeSearch(priceQuery);
  const productName = (id: string) => catalog.products[id]?.name ?? id;
  const filteredOwn = pq ? own.filter((p) => normalizeSearch(productName(p.product_id)).includes(pq)) : own;
  const filteredPublic = pq ? publicEntries.filter((p) => normalizeSearch(productName(p.product_id)).includes(pq)) : publicEntries;
  const showSearch = own.length + publicEntries.length > 4;

  return (
    <section className="card stack" id="prices">
      <div className="row between wrap">
        <div className="row" style={{ ['--gap' as string]: '8px', alignItems: 'center' }}>
          <h2 className="h3">Свои цены</h2>
          {own.length > 0 && <span className="badge">{own.length}</span>}
        </div>
        {canWrite && (
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => setImportOpen(true)}>
              <Icon name="upload" size={16} /> Импорт CSV/JSON
            </button>
            <button
              className="btn small primary"
              onClick={() => {
                setEditingPrice(null);
                setOpen(true);
              }}
            >
              <Icon name="plus" size={16} /> Цена
            </button>
          </div>
        )}
      </div>
      <p className="muted small">
        Если знаете цену — введите её или загрузите из CSV/JSON, она всегда важнее. Без своей цены берём цену выбранного магазина в вашем городе, а если её нет — среднюю цену Росстата (она помечается как оценка).
      </p>
      {own.length === 0 && publicEntries.length === 0 && <Banner icon="info">Пока цен нет — итог покупок будет неполным. Добавьте цены самых частых продуктов.</Banner>}
      {showSearch && (
        <div className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            className="input"
            placeholder="Найти продукт в ценах…"
            value={priceQuery}
            onChange={(e) => setPriceQuery(e.target.value)}
            aria-label="Поиск по ценам"
          />
          {priceQuery && (
            <button type="button" className="icon-btn small search-clear" onClick={() => setPriceQuery('')} aria-label="Очистить поиск цен">
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      )}
      {own.length > 0 && (
        filteredOwn.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Продукт</th>
                  <th>Цена</th>
                  <th>Дата</th>
                  {canWrite && <th />}
                </tr>
              </thead>
              <tbody>
                {filteredOwn.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {productName(p.product_id)}
                      {p.available === false && <span className="muted tiny" style={{ display: 'block' }}>нет в наличии</span>}
                    </td>
                    <td className="num">
                      {rub(p.price_kop)} {pricePer(p.package_size, p.package_unit)}
                    </td>
                    <td className="small">
                      {dayMonth(p.date)}
                      <span className="muted" style={{ display: 'block' }}>
                        {p.chain_id ? (chainNames.get(p.chain_id) ?? p.chain_id) : 'любой магазин'}
                        {p.source && p.source !== 'вручную' ? ` · ${p.source}` : ''}
                      </span>
                    </td>
                    {canWrite && (
                      <td>
                        <div className="row" style={{ ['--gap' as string]: '4px', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="icon-btn small"
                            aria-label={`Изменить цену: ${productName(p.product_id)}`}
                            onClick={() => {
                              setEditingPrice(p);
                              setOpen(true);
                            }}
                          >
                            <Icon name="edit" size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn small"
                            aria-label={`Удалить цену: ${productName(p.product_id)}`}
                            onClick={async () => {
                              try {
                                await gateway.deletePrice(p.id);
                                reload();
                              } catch (e) {
                                reportError(e);
                              }
                            }}
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">В ваших ценах по запросу «{priceQuery.trim()}» ничего не нашлось.</p>
        )
      )}
      {publicEntries.length > 0 && (
        <details open={Boolean(pq) || undefined}>
          <summary style={{ cursor: 'pointer', fontWeight: 650 }}>
            Цены из открытых источников: {pq ? `${filteredPublic.length} из ${publicEntries.length}` : publicEntries.length}
          </summary>
          {filteredPublic.length > 0 ? (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {filteredPublic.map((p) => (
                    <tr key={p.product_id}>
                      <td>{productName(p.product_id)}</td>
                      <td className="num">
                        {rub(p.price_kop)} {pricePer(p.package_size, p.package_unit)}
                      </td>
                      <td className="small muted">
                        {KIND_NAMES[p.kind ?? ''] ?? p.source}, {dayMonth(p.date)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted small" style={{ marginTop: 8 }}>По запросу «{priceQuery.trim()}» открытых цен не нашлось.</p>
          )}
        </details>
      )}
      {open && canWrite && (
        <PriceSheet
          key={editingPrice?.id ?? prefill ?? 'new'}
          productId={editingPrice ? editingPrice.product_id : prefill}
          initialPrice={editingPrice}
          chainName={household?.store_chain_id ? (chainNames.get(household.store_chain_id) ?? null) : null}
          onClose={() => {
            setOpen(false);
            setEditingPrice(null);
          }}
          onSaved={(shared) => {
            const wasEdit = Boolean(editingPrice);
            setOpen(false);
            setEditingPrice(null);
            reload();
            toast(
              wasEdit
                ? shared
                  ? 'Цена обновлена и анонимно передана в общую статистику'
                  : 'Цена обновлена'
                : shared
                  ? 'Цена сохранена и анонимно передана в общую статистику'
                  : 'Цена сохранена',
              { tone: 'success' },
            );
          }}
        />
      )}
      {importOpen && canWrite && (
        <PriceImportSheet
          own={own}
          chainName={household?.store_chain_id ? (chainNames.get(household.store_chain_id) ?? null) : null}
          onClose={() => setImportOpen(false)}
          onImported={(count, shared) => {
            setImportOpen(false);
            reload();
            toast(
              shared > 0
                ? `Импортировано цен: ${count} (в общую статистику передано: ${shared})`
                : `Импортировано цен: ${count}`,
              { tone: 'success' },
            );
          }}
        />
      )}
    </section>
  );
}

function PriceImportSheet({
  own,
  chainName,
  onClose,
  onImported,
}: {
  own: OwnPrice[];
  chainName: string | null;
  onClose: () => void;
  onImported: (count: number, shared: number) => void;
}) {
  const { gateway, catalog, reportError, household } = useApp();
  const fileId = useId();
  const formId = useId();
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const [rawText, setRawText] = useState('');
  const [source, setSource] = useState('импорт');
  const [date, setDate] = useState(today);
  const [scope, setScope] = useState<'chain' | 'any'>(household?.store_chain_id ? 'chain' : 'any');
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(
    () =>
      rawText.trim()
        ? parsePriceImport(rawText, catalog, {
            today,
            defaultSource: source,
            defaultDate: date,
            defaultChainId: scope === 'chain' ? (household?.store_chain_id ?? null) : null,
            existing: own,
          })
        : null,
    [rawText, catalog, today, source, date, scope, household?.store_chain_id, own],
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      reportError(new Error('Файл слишком большой (максимум 2 МБ).'));
      return;
    }
    setRawText(await file.text());
  };

  const submit = async () => {
    if (!parsed || parsed.entries.length === 0 || busy) return;
    setBusy(true);
    try {
      const r = await gateway.addPrices(parsed.entries);
      onImported(parsed.entries.length, r.shared);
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
      title="Импорт цен (CSV / JSON)"
      footer={
        <button className="btn primary" type="submit" form={formId} disabled={busy || !parsed || parsed.entries.length === 0}>
          {busy && <span className="spinner" />}
          Импортировать{parsed && parsed.entries.length > 0 ? ` (${parsed.entries.length})` : ''}
        </button>
      }
    >
      <form
        id={formId}
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="field">
          <label htmlFor={fileId}>Файл CSV или JSON</label>
          <input
            id={fileId}
            className="input"
            type="file"
            accept=".csv,.json,text/csv,application/json"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>
        <Field label="Или вставьте текст CSV / JSON">
          <textarea
            className="input"
            rows={5}
            placeholder={'product_id;price_rub;package_size;package_unit;source;date;available\npotato;65,50;1;kg;Рынок;2026-10-20;true'}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
          />
        </Field>
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="Источник по умолчанию">
            <input className="input" value={source} maxLength={120} onChange={(e) => setSource(e.target.value)} />
          </Field>
          <Field label="Дата по умолчанию">
            <input className="input" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {household?.store_chain_id && (
          <Segmented
            label="Для какого магазина"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'chain', label: `Только «${chainName ?? 'выбранная сеть'}»` },
              { value: 'any', label: 'Любой магазин' },
            ]}
          />
        )}
        {parsed && (
          <div className="stack" style={{ ['--gap' as string]: '8px' }} aria-live="polite">
            <p className="small">
              Готово к импорту: <strong>{parsed.entries.length}</strong>
              {parsed.skippedDuplicates > 0 ? ` · пропущено дублей: ${parsed.skippedDuplicates}` : ''}
              {parsed.errors.length > 0 ? ` · ошибок: ${parsed.errors.length}` : ''}
            </p>
            {parsed.errors.length > 0 && (
              <Banner tone="warn" icon="warn">
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {parsed.errors.slice(0, 8).map((err, i) => (
                    <li key={i} className="small">
                      {err}
                    </li>
                  ))}
                  {parsed.errors.length > 8 && <li className="small">И ещё {parsed.errors.length - 8}…</li>}
                </ul>
              </Banner>
            )}
          </div>
        )}
        <details className="disclosure">
          <summary>Формат CSV и JSON</summary>
          <p className="muted tiny" style={{ marginTop: 8 }}>
            CSV с запятой или точкой с запятой: заголовки <code>product_id</code> (или название продукта), <code>price_rub</code> (или <code>price_kop</code>), <code>package_size</code>, <code>package_unit</code> (<code>g</code>, <code>kg</code>, <code>ml</code>, <code>l</code>, <code>pcs</code>), необязательные <code>source</code>, <code>date</code>, <code>loose</code>, <code>available</code>. Повторный импорт тех же записей пропускается.
          </p>
        </details>
      </form>
    </Sheet>
  );
}
